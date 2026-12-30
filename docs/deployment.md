# Going live

The API and database run on one AWS Lightsail server, the frontend on AWS Amplify, and photos in Cloudflare R2.
Replace `example.com` with your domain everywhere. The two addresses must share that domain, or sign-in fails.

| Part | Address |
|---|---|
| Frontend | `attendance.example.com` |
| API | `api.example.com` |

Keep every key and password in a password manager, never in GitHub or a chat.

## 1. Put the code on GitHub

On your Mac, in the project folder, after creating an empty **private** repository:

```bash
git init -b main && git add . && git status
```

`git status` must not list `server/.env` or `frontend/.env.local`. Then:

```bash
git commit -m "Attendance platform" && git remote add origin git@github.com:YOUR_NAME/YOUR_REPO.git && git push -u origin main
```

## 2. Cloudflare R2

**Photo bucket.** In its CORS policy, add the live address next to the local one:

```json
[
  {
    "AllowedOrigins": ["https://attendance.example.com", "http://localhost:3000"],
    "AllowedMethods": ["PUT", "GET"],
    "AllowedHeaders": ["content-type"],
    "MaxAgeSeconds": 3600
  }
]
```

Remove the localhost line when local testing against this bucket ends. Add a lifecycle rule deleting `staging/` after 1 day. After testing, add a bucket lock on `photos/` of at most 12 months: locked photos cannot be deleted.

**Backup bucket.** Create a second private bucket, with its own API token limited to it (Object Read & Write). Lifecycle rules: delete `recent/` after 7 days, `weekly/` after 35, `monthly/` after 365. A bucket lock of 7 days on the whole bucket protects backups even if the server is broken into.

**Backup key.** Backups are encrypted so that only you can open them. On your Mac:

```bash
brew install age && age-keygen -o ~/attendance-backup-key.txt
```

Save that file in your password manager and one other safe place. **Without it, no backup can be opened.** It never goes on the server. The line starting `age1` is the public key, used below.

## 3. Lightsail server

1. Create an instance in Mumbai: Linux, OS only, the newest Ubuntu LTS offered, 2 GB for about 25 staff or 4 GB for about 100.
2. Attach a static IP.
3. Networking: allow HTTP 80 and HTTPS 443 from anywhere, SSH 22 from your own IP only. Do the same on the IPv6 firewall, or turn IPv6 off.
4. Turn on automatic snapshots.
5. DNS: an `A` record for `api` pointing to the static IP. In Cloudflare DNS choose "DNS only".

Connect with SSH and run the rest of this section **on the server**.

Updates, tools and 2 GB of swap:

```sh
sudo apt-get update && sudo apt-get -y upgrade
sudo apt-get -y install ca-certificates curl git age rclone unattended-upgrades
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Docker, from Docker's own repository:

```sh
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt-get update && sudo apt-get -y install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

A read-only key so the server can fetch the code. Add the printed line in GitHub under the repository's **Settings > Deploy keys**, without write access:

```sh
ssh-keygen -t ed25519 -N '' -f ~/.ssh/id_ed25519 && cat ~/.ssh/id_ed25519.pub
```

The code and its settings:

```sh
sudo install -d -o "$USER" /opt/attendance
git clone git@github.com:YOUR_NAME/YOUR_REPO.git /opt/attendance
cd /opt/attendance
sudo install -m 600 .env.production.example .env
sudo nano .env
```

Fill in every value. Run `openssl rand -hex 32` twice, for `POSTGRES_PASSWORD` and `JWT_SECRET`. Use new values, not the local ones.

Go live:

```sh
sudo infrastructure/scripts/deploy.sh
```

It checks photo storage first and stops with the reason if something is wrong. When it says `Live.`, open `https://api.example.com/api/v1/health/ready`. It should show `{"status":"ok"}`. The first certificate can take a minute.

Create the company and its only admin. The password is shown once:

```sh
sudo docker compose exec api node dist/create-admin.js --company "Company name" --id ADMIN01 --name "Full Name"
```

Turn on backups every 6 hours and the daily deletion of photos older than 12 months, then make the first backup:

```sh
sudo cp infrastructure/systemd/* /etc/systemd/system/ && sudo systemctl daemon-reload
sudo systemctl enable --now attendance-backup.timer attendance-photos.timer
sudo infrastructure/scripts/backup.sh
```

## 4. Amplify

Use the **new** AWS Amplify, not the older Amplify Hosting: AWS lists only Next.js 12 to 15 for the older one, and this app uses 16. The Basic plan pauses when its allowance runs out, so use Pro for real staff.

1. Create an app from the GitHub repository, branch `main`.
2. Set **Root directory** to `frontend`. Keep the detected Next.js install and build commands.
3. Add these environment variables before the first build:

| Name | Value |
|---|---|
| `NEXT_PUBLIC_API_BASE_URL` | `https://api.example.com/api/v1` |
| `STORAGE_ORIGIN` | the same address as `S3_ENDPOINT`, `https://ACCOUNT_ID.r2.cloudflarestorage.com` |

4. Connect the domain `attendance.example.com` and add the DNS records it shows.

Sign-in works only on your own domain, not on the address Amplify gives you. After changing a variable, build again.

## 5. Before staff use it

- [ ] Sign in as the admin and replace the default password
- [ ] Add a test employee; check in with a photo on an iPhone and an Android phone
- [ ] See that photo as the admin, and under `photos/` in the bucket
- [ ] `curl -sI https://attendance.example.com/login` lists `content-security-policy`
- [ ] Practise a restore (below)
- [ ] Set up an uptime check on `https://api.example.com/api/v1/health/ready`, and `BACKUP_PING_URL` so a missed backup alerts you

## Updating

Push to GitHub. Amplify rebuilds the frontend by itself. For the API, on the server:

```sh
cd /opt/attendance && git pull --ff-only && sudo infrastructure/scripts/deploy.sh
```

It backs up, migrates and replaces the API. If the new version is not healthy it puts the previous one back. When a change needs both parts, update the API first.

## Backups

**Practise a restore**, now and monthly. Download a file from `recent/` in the backup bucket, then on your Mac with Docker running:

```bash
age -d -i ~/attendance-backup-key.txt -o attendance.dump DOWNLOADED_FILE.dump.age && infrastructure/scripts/restore-test.sh attendance.dump
```

**Really restore.** Decrypt on your Mac as above, copy `attendance.dump` to the server with `scp`, then on the server:

```sh
sudo infrastructure/scripts/restore.sh attendance.dump
```

It saves the current database first. Anything recorded after the backup is lost, up to 6 hours. Delete the `.dump` files afterwards: they are not encrypted.

## When something is wrong

Run these on the server in `/opt/attendance`.

| Need | Command |
|---|---|
| What is running | `sudo docker compose ps` |
| API messages | `sudo docker compose logs --tail 100 api` |
| Certificate problems | `sudo docker compose logs --tail 100 caddy` |
| Check photo storage | `sudo docker compose exec api node dist/check-storage.js` |
| Backup history | `sudo journalctl -u attendance-backup --since "2 days ago"` |
| Admin forgot the password | `sudo docker compose exec api node dist/reset-admin.js --id ADMIN01` |
