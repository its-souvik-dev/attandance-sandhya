# Attendance platform

- `frontend/`: Next.js app with sign-in and the separate `/admin`, `/manager` and `/employee` panels
- `server/`: Fastify API and PostgreSQL schema
- `docs/plan.md`: approved plan and decision log
- `docs/deployment.md`: how to go live, update, back up and restore

## Run it locally

Needs Node 24, pnpm and Docker.

```bash
docker compose -f docker-compose.dev.yml up -d --wait
```

In `server/`, copy `.env.example` to `.env`, then:

```bash
pnpm install && pnpm db:migrate && pnpm storage:setup && pnpm db:seed && pnpm dev
```

In `frontend/`, copy `.env.example` to `.env.local`, then:

```bash
pnpm install && pnpm dev
```

Photos go to a local S3-compatible store that stands in for Cloudflare R2 (port 7070). `storage:setup` prepares its bucket.

Open http://localhost:3000. The sample employee IDs and their shared local password are in `server/src/database/seed.ts`.

## A real company

The seed refuses to run in production. Create the company and its only admin, from this folder or `server/`:

```bash
pnpm admin:create --company "Company name" --id ADMIN01 --name "Full Name"
```

The name is printed on payout bills and attendance reports. To change it later:

```bash
pnpm company:name --name "Company name"
```

If the admin forgets their password, set a new default one here. It also signs them out everywhere:

```bash
pnpm admin:reset --id ADMIN01
```

## Photo storage in production

Create a private R2 bucket and set the `S3_*` values from `server/.env.example`. The bucket needs:

- no public access
- CORS allowing `PUT` and `GET` from the frontend's address only
- a lifecycle rule deleting `staging/` after 1 day
- a bucket lock on `photos/`, no longer than the 12-month retention

To use a real R2 bucket from this machine, put its `S3_*` values in `server/.env` (ignored by git), run `pnpm storage:check`, then restart the API.

Run `pnpm photos:purge` daily. It deletes photos older than 12 months and keeps the recorded times.

## Checks

`pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build` in each app. Server tests need both containers running. They recreate their own `attendance_test` database and use their own bucket, never the development ones.

After changing an API route, run `pnpm openapi` in `server/`, then `pnpm api:types` in `frontend/`.
# attandance-sandhya
