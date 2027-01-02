# Going live

The whole app runs on one AWS Lightsail server, with photos in Cloudflare R2. The frontend and the API share one address: `/api/*` goes to the API, everything else to the frontend.
Replace `attendance.example.com` with your address everywhere.

**No domain yet?** Use the server's static IP with dashes, such as `203-0-113-10.sslip.io`. It is a free outside service that needs no DNS record, and HTTPS works. The address changes if the IP does, so move to your own domain before relying on it: point an `A` record at the server, change `APP_DOMAIN` in `.env` and the R2 CORS policy, then deploy again.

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
5. DNS, if you have a domain: an `A` record for `attendance` pointing to the static IP. In Cloudflare DNS choose "DNS only".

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

It checks photo storage first and stops with the reason if something is wrong. When it says `Live.`, open `https://attendance.example.com/api/v1/health/ready`. It should show `{"status":"ok"}`. The first certificate can take a minute.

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

## 4. Before staff use it

- [ ] Sign in as the admin and replace the default password
- [ ] Add a test employee; check in with a photo on an iPhone and an Android phone
- [ ] See that photo as the admin, and under `photos/` in the bucket
- [ ] `curl -sI https://attendance.example.com/login` lists `content-security-policy`
- [ ] Practise a restore (below)
- [ ] Set up an uptime check on `https://attendance.example.com/api/v1/health/ready`, and `BACKUP_PING_URL` so a missed backup alerts you

## Updating

Push to GitHub, then on the server:

```sh
cd /opt/attendance && git pull --ff-only && sudo infrastructure/scripts/deploy.sh
```

It backs up, migrates and replaces the API and the frontend. If the new version is not healthy it puts the previous one back.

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
| Frontend messages | `sudo docker compose logs --tail 100 web` |
| API messages | `sudo docker compose logs --tail 100 api` |
| Certificate problems | `sudo docker compose logs --tail 100 caddy` |
| Check photo storage | `sudo docker compose exec api node dist/check-storage.js` |
| Backup history | `sudo journalctl -u attendance-backup --since "2 days ago"` |
| Change the company name on bills and reports | `sudo docker compose exec api node dist/rename-company.js --name "Sandhya Enterprise"` |
| Admin forgot the password | `sudo docker compose exec api node dist/reset-admin.js --id ADMIN01` |
