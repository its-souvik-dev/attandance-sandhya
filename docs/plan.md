# Attendance & Workforce Platform: Plan for Approval

Status: **proposal, no application code written**. Researched 30 December 2026.
Sections 1–16 follow the order you asked for. Section 17 lists the decisions I need from you; each has a default, so a plain "approved" is enough to start.

## 0. Where this plan differs from the brief

These are the places where I think there is a safer or simpler approach than the brief describes.

| # | Brief | Proposed | Why |
|---|---|---|---|
| 1 | Verify the upload with `HeadObject` | Server reads the staged bytes, checks them, and writes **those same bytes** to the final key | `HEAD` only sees claimed metadata. Between check and copy, the still-valid upload URL could replace the file. Reading once and writing what was read closes that gap. The cost is about 50 KB through the API per event. |
| 2 | Prefer WebP | WebP where the browser can encode it, **JPEG on Safari** | MDN's compatibility data lists Safari and iOS Safari as not supporting canvas WebP encoding. They silently return PNG. iPhones will always use the JPEG path, so it is a main path and is tested as one. |
| 3 | Deployment in phases 12–13 | A minimal end-to-end deployment in phase 2 | Cookies across subdomains, R2 CORS, phone cameras and Amplify builds only fail in real hosting. It is cheaper to learn that in week one. |
| 4 | Security and testing in phase 11 | Tests ship with every phase; phase 11 is an audit and load test | Attendance and costing rules are hard to test retrospectively. |
| 5 | Latest dependency versions | Four deliberate holds, see section 8.4 | TypeScript 7, PostgreSQL 19, Drizzle 1.0 and Node 26 each have a specific compatibility or maturity problem today. |
| 6 | Optional worker container | Scheduled jobs run inside the API process under a PostgreSQL advisory lock | No Redis, no extra container. Can be split out later from the same image. |

---

## 1. Understanding of the project

The product answers four questions, each depending on the one before:

1. **Was this person at work, and when?** Four events a day, each with a server time and a fresh photograph.
2. **Do we accept that record?** Review, clarification, correction, approval. Originals are never altered.
3. **What was the time spent on?** Daily work reports allocated to projects.
4. **What did it cost?** Approved minutes × the rate in force on that date, by person, department and project.

Therefore **approved minutes are the only input to cost**. Anything before approval is labelled an estimate.

Three kinds of user, three different needs:

| Panel | Typical device | Main job | Design priority |
|---|---|---|---|
| Employee | Phone, 4 times a day, often under a minute | Record the next event | One obvious action |
| Manager | Laptop and phone | See who needs attention now | Live team state, exceptions |
| Admin | Desktop, long sessions | Clear the review queue; understand cost | Speed, density, keyboard control |

Managers are also employees: they get the employee experience plus their team view.

---

## 2. Missing requirements and edge cases

### 2.1 Gaps in the brief, with proposed defaults

| Gap | Proposed default |
|---|---|
| **Half-day leave.** Four events make no sense in a half shift. | The shift occurrence stores its required events: 4 for a normal day, 2 (in, out) for an approved half day. |
| **Leaving early**, for example ill before lunch | Employee records Lunch Check-Out, then files "Left early". The day stays incomplete until an admin closes it by correction. No event is faked. |
| **Who approves an admin's attendance?** | Admins are not scheduled by default. If one is, a different approver is required. With only one admin, their day stays pending; there is no self-approval bypass. |
| **Password reset needs email** and no provider is specified | Admin-issued one-time reset link from day one. Self-service email reset goes behind an SMTP setting, enabled once you choose a provider. |
| **Alerts** for failed backups need a channel too | A dead-man's-switch ping (healthchecks.io style): silence raises the alarm, so it works even when the server is down. |
| **One company or many?** | One company at launch. Every table is organization-scoped from the start, but there is no public sign-up or billing. |
| **Check-in window** | Opens 2 h before shift start, closes 6 h after shift end. Both configurable. |
| **Grace periods** | 10 min late arrival, 10 min early departure, 60 min planned lunch. Configurable per shift. |
| **Paid leave and holidays in cost** | Not part of work cost. Shown as a separate line, never mixed into project cost. |
| **Overtime rate** | 1.0× by default (time is tracked, no premium). Configurable multiplier. |
| **Working on a holiday or day off** | Admin or manager creates an ad-hoc shift occurrence first. |

### 2.2 Edge cases the design must handle

**Attendance**
- Double tap, two tabs, or phone and laptop at once: only one event is recorded.
- The response is lost after success: the retry returns the original result.
- Photo uploaded but finalization never called: the employee can resume, otherwise it expires and is cleaned up.
- Overnight shift: 22:00–06:00 belongs to the date it *started*. Lunch after midnight stays on that day.
- Forgotten check-out: the day closes as Incomplete at the cut-off and never blocks tomorrow.
- Shift edited after work began: the day keeps the shift it started with.
- Leave approved after the employee has already checked in: flagged as a conflict, not auto-resolved.

**People**
- Deactivated mid-day: sessions end at once, history stays.
- Team change mid-month: managers see records for the dates the person was on their team.
- Joiners and leavers mid-month: no absences outside the employment dates.

**Approval and cost**
- Two admins act on the same record: the second sees "changed since you opened it".
- Correction after approval: creates a new approval revision and a new cost revision; the old ones remain.
- Rate change dated in the past: affects unapproved days only. Approved days need an explicit, audited recalculation.
- Reported hours exceed approved hours: project allocation is held until fixed. It is never silently scaled.
- Rounding: project costs always add up exactly to the day's cost.

**Honest limits**
- A browser cannot prove a photo is live. A virtual camera, or a direct API call with a prepared image, can defeat it. The system blocks casual misuse (no gallery, single-use sessions, reused images rejected) and gives a human reviewer good evidence. The interface will never call this identity verification.

---

## 3. Architecture

```mermaid
flowchart LR
  subgraph Client
    B[Browser: phone or desktop]
  end
  subgraph Amplify[AWS Amplify Hosting, Mumbai]
    N[Next.js app shell<br/>no personal data]
  end
  subgraph LS[AWS Lightsail instance, Ubuntu LTS, Mumbai]
    C[Caddy<br/>ports 80 and 443]
    F[Fastify API<br/>modular monolith and jobs]
    P[(PostgreSQL<br/>private network only)]
    K[Backup timer on host]
  end
  subgraph R2[Cloudflare R2]
    M[(Media bucket<br/>private)]
    D[(Backup bucket<br/>separate credentials)]
  end
  B -->|page and assets| N
  B -->|JSON and cookies| C
  C --> F
  F --> P
  B -->|presigned PUT and GET| M
  F -->|verify and store final| M
  K -->|pg_dump| P
  K -->|encrypted dump| D
```

| Decision | Choice | Trade-off |
|---|---|---|
| Shape | Modular monolith, one API container | Deploys cause a few seconds of interruption. Idempotent retries hide most of it. Not claimed as zero-downtime. |
| Business logic | Fastify only | Next.js has no API routes or Server Actions. |
| Rendering of private data | In the browser, via TanStack Query | See section 7.3. Private data never passes through Amplify or its caches. |
| Live status | Poll one small summary every 30 s, paused on hidden tabs | Up to 30 s stale. Server-Sent Events only if that proves insufficient. |
| Region | Mumbai for Lightsail and Amplify | Lowest latency for India. Lightsail's Mumbai transfer allowance is half the headline figure. |
| Database location | Same machine as the API | Cheap and fast, but one failure takes both. Section 12.4 covers this. |

---

## 4. Database

### 4.1 Core entity relationships

Every table also has `organization_id`. It is left out of the diagrams for readability.

**People, access and scheduling**

```mermaid
erDiagram
  organizations ||--o{ users : has
  users ||--o| employee_profiles : "is employed as"
  users ||--o{ authentication_sessions : opens
  users ||--o{ user_roles : holds
  roles ||--o{ user_roles : "assigned by"
  roles ||--o{ role_permissions : grants
  permissions ||--o{ role_permissions : "granted by"
  departments ||--o{ employee_profiles : contains
  departments ||--o{ teams : contains
  teams ||--o{ team_memberships : has
  employee_profiles ||--o{ team_memberships : "member or lead"
  shifts ||--o{ shift_assignments : "assigned through"
  employee_profiles ||--o{ shift_assignments : follows
  employee_profiles ||--o{ shift_occurrences : "is scheduled for"
  shifts ||--o{ shift_occurrences : produces
  employee_profiles ||--o{ leave_requests : files
  organizations ||--o{ holidays : observes
  user_roles {
    uuid user_id FK
    uuid role_id FK
    text scope "self, team, department, organization"
    uuid scope_id "team or department"
  }
  team_memberships {
    uuid team_id FK
    uuid employee_id FK
    text kind "member, manager"
    daterange valid "no overlaps"
  }
  shift_occurrences {
    uuid id PK
    uuid employee_id FK
    date work_date "date the shift starts"
    timestamptz starts_at
    timestamptz ends_at
    jsonb policy_snapshot "grace, lunch, windows"
    smallint required_events "4 or 2"
    text status "scheduled, leave, holiday, cancelled"
  }
```

**Attendance**

```mermaid
erDiagram
  shift_occurrences ||--o| attendance_days : "worked as"
  attendance_days ||--o{ attendance_upload_sessions : attempts
  attendance_days ||--o{ attendance_events : records
  attendance_upload_sessions ||--o| attendance_media : "verified into"
  attendance_media ||--|| attendance_events : evidences
  attendance_days ||--o{ attendance_corrections : "corrected by"
  attendance_days ||--o{ attendance_approvals : "decided by"
  attendance_corrections |o--o{ attendance_approvals : "applied in"
  attendance_days {
    uuid id PK
    uuid shift_occurrence_id FK "unique"
    text progress_state
    text approval_state
    text report_state
    int version "stale-edit check"
  }
  attendance_events {
    uuid id PK
    uuid attendance_day_id FK
    text event_type "unique per day"
    timestamptz occurred_at "server time, immutable"
    timestamptz finalized_at
    uuid upload_session_id FK "unique"
    uuid media_id FK "unique"
    text request_id
    text user_agent
    inet ip
  }
  attendance_upload_sessions {
    uuid id PK
    text event_type
    text idempotency_key "unique per employee"
    timestamptz issued_at "becomes occurred_at"
    timestamptz expires_at
    bytea declared_sha256
    int declared_bytes
    text content_type
    text staging_key
    text status
  }
  attendance_media {
    uuid id PK
    text object_key "unique"
    bytea sha256 "unique per organization"
    int bytes
    smallint width
    smallint height
    timestamptz retain_until
    timestamptz purged_at
  }
  attendance_corrections {
    uuid id PK
    uuid requested_by FK
    text reason "required"
    jsonb original_values
    jsonb proposed_values
    text status
    uuid decided_by FK
  }
  attendance_approvals {
    uuid id PK
    int revision "unique per day"
    text decision
    uuid actor_id FK "never the employee"
    jsonb effective_times
    int approved_minutes
    text remarks
    timestamptz decided_at
  }
```

**Work reports and cost**

```mermaid
erDiagram
  attendance_days ||--o| work_reports : "described by"
  work_reports ||--o{ work_report_items : lists
  projects ||--o{ work_report_items : "worked on"
  projects ||--o{ project_assignments : has
  employee_profiles ||--o{ project_assignments : "assigned to"
  employee_profiles ||--o{ employee_cost_rates : costs
  attendance_approvals ||--o| daily_costs : "priced as"
  employee_cost_rates ||--o{ daily_costs : "rate used"
  daily_costs ||--o{ project_cost_allocations : "split into"
  projects |o--o{ project_cost_allocations : "charged to"
  employee_cost_rates {
    uuid id PK
    text model "monthly, annual, daily, hourly"
    numeric amount
    numeric working_days
    numeric daily_hours
    numeric overhead_percent
    daterange effective "no overlaps per employee"
  }
  daily_costs {
    uuid id PK
    uuid approval_id FK "unique"
    int approved_minutes
    numeric hourly_rate_snapshot
    numeric amount "paise-exact"
    uuid superseded_by FK
  }
  project_cost_allocations {
    uuid daily_cost_id FK
    uuid project_id FK "null means unallocated"
    int minutes
    numeric amount
  }
  work_report_items {
    uuid project_id FK
    text task_title
    text description
    int minutes
    text status
    text blockers
    text links
  }
```

Also present: `notifications`, `audit_logs`, `idempotency_keys`, `password_reset_tokens`, `mfa_credentials`.

### 4.2 Rules the database enforces itself

| Rule | Mechanism |
|---|---|
| One event of each type per day | `UNIQUE (attendance_day_id, event_type)` |
| A session or photo is used once | `UNIQUE` on `upload_session_id` and `media_id` |
| The same image file is not reused | `UNIQUE (organization_id, sha256)`. Catches identical files, not similar photos. |
| No cross-organization links | Composite foreign keys `(organization_id, id)` |
| No overlapping rates, shifts or team periods | `EXCLUDE USING gist` on date ranges |
| Events, approvals and audit rows are append-only | The API's database role has no `UPDATE` or `DELETE` on them, plus a trigger as a second barrier |
| Approver is not the subject | Service check plus trigger |
| Schema changes are deliberate | Separate migration role; the API role cannot alter tables |

`shift_occurrences` is an addition to your table list. It is generated 14 days ahead by a nightly job. With it, "absent" and "missing" become simple queries, and past days keep the shift rules they were worked under.

Keys are UUIDv7 (time-ordered, so indexes stay compact). Main indexes: `(organization_id, work_date, approval_state)`, `(employee_id, work_date desc)`, `(project_id, work_date)`, and a partial index on pending approvals.

---

## 5. Attendance state machine

Three independent states live on each day, so a late report never blocks a check-out and an approval never rewrites progress.

```mermaid
stateDiagram-v2
  [*] --> NOT_STARTED
  NOT_STARTED --> WORKING_MORNING : MORNING_CHECK_IN
  WORKING_MORNING --> ON_LUNCH : LUNCH_CHECK_OUT
  ON_LUNCH --> WORKING_AFTERNOON : AFTER_LUNCH_CHECK_IN
  WORKING_AFTERNOON --> COMPLETED : FINAL_CHECK_OUT
  WORKING_MORNING --> COMPLETED : FINAL_CHECK_OUT on approved half day only
  NOT_STARTED --> ABSENT : cut-off passed
  WORKING_MORNING --> INCOMPLETE : cut-off passed
  ON_LUNCH --> INCOMPLETE : cut-off passed
  WORKING_AFTERNOON --> INCOMPLETE : cut-off passed
  COMPLETED --> [*]
```

```mermaid
stateDiagram-v2
  [*] --> NOT_READY
  NOT_READY --> PENDING : day completed or closed
  PENDING --> APPROVED : approve
  PENDING --> REJECTED : reject
  PENDING --> CLARIFICATION : ask the employee
  CLARIFICATION --> PENDING : employee replies
  REJECTED --> PENDING : correction submitted
  APPROVED --> APPROVED : correction adds a revision
```

Report state: `NOT_STARTED → DRAFT → SUBMITTED`, with `OVERDUE` raised after the deadline. It is still submittable when overdue.

### Calculation

All durations are whole minutes, from the *effective* times (original, or corrected if approved).

| Output | Rule |
|---|---|
| Morning | Lunch out − morning in |
| Afternoon | Final out − lunch in |
| Worked | Morning + afternoon |
| Late | Morning in − shift start, if above grace |
| Early departure | Shift end − final out, if above grace |
| Extended lunch | Lunch − planned lunch, if above zero |
| Overtime | Worked − standard, if above a threshold |

Your example (10:00, 13:30, 14:00, 18:30) gives 210 + 270 = 480 minutes, or 8 h 00 m, and will be the first unit test.

---

## 6. Live camera and R2 workflow

```mermaid
sequenceDiagram
  autonumber
  participant U as Browser
  participant A as Fastify
  participant P as PostgreSQL
  participant R as R2
  U->>U: Capture, preview, compress, SHA-256
  U->>A: Upload session (event, hash, size, type, idempotency key)
  A->>P: Lock day, check event is next, insert session
  Note over A,P: Server time is fixed here
  A-->>U: Session id, presigned PUT to staging key
  U->>R: PUT image
  U->>A: Finalize (session id)
  A->>P: Claim session (short transaction)
  A->>R: GET staged bytes, at most 200 KB
  A->>A: Match hash, decode, check format and dimensions
  A->>R: PUT the same bytes to final key, only if absent
  A->>P: Lock day, insert media and event, advance state
  A-->>U: Confirmed attendance
  U->>U: Stop camera, advance timeline
```

### 6.1 When is the timestamp taken?

**When the server issues the upload session, after the employee accepts the photo.** Not at finalization.

- Slow internet therefore never makes someone late.
- The session carries the photo's SHA-256, so the photo must already exist at that moment. Nobody can reserve 10:00 and take the picture at 10:08.
- A session lives 10 minutes. The upload URL lives 3 minutes and can be renewed inside the session without changing the time.
- If the session expires, a new attempt gets a **new** time. Nothing is backdated. The failed attempt is kept and shown to the reviewer, so "I tried at 10:01" can be checked and corrected with evidence.
- `finalized_at` is stored too, so long gaps are visible.

### 6.2 Failure handling between R2 and PostgreSQL

| Failure | Result |
|---|---|
| Upload fails | Retry the same session; the photo stays in memory |
| Page refreshed mid-upload | The photo is lost by design (never written to disk). The app shows the attempt and offers a retake. |
| Crash after final PUT, before the database commit | Retry finds the object, confirms the hash and commits. If nobody retries, a sweeper removes it. |
| Finalize called twice | The second call returns the first result |
| Staging object replaced after verification | No effect: evidence was written from bytes already checked, to a key the browser never had access to |
| R2 unavailable | Nothing recorded, clear message, retry. Never shown as successful. |

No database lock is held during network calls to R2.

### 6.3 Image handling

- Longest side 640 px, aspect ratio preserved, no metadata (canvas output has none; files containing EXIF are rejected).
- Quality steps down until the photo is under 200 KB (200,000 bytes); the best quality that fits is sent. The server refuses anything larger and stores every photo as WebP, converting the JPEG that iPhones send because Safari cannot encode WebP.
- Encoder check: ask for WebP, inspect the *returned* type, otherwise use JPEG.
- Pixel-count limit when decoding, to stop decompression attacks.
- Bucket rules: private; CORS allows `PUT` and `GET` from the frontend origin only; staging objects expire after 1 day; a **bucket lock** on the final prefix stops overwrite or deletion even with leaked API credentials.
- The AWS SDK's newer default checksums have caused problems with R2, so the client will set `requestChecksumCalculation: "WHEN_REQUIRED"` and an integration test will cover it.

### 6.4 Camera states

Each has its own screen with a specific next step: asking permission, denied (with per-browser instructions), no camera, in use by another app, unsupported browser, interrupted (call or screen lock), captured, uploading, confirmed, failed. Every exit path stops the camera tracks. After repeated failure the screen offers **Request a correction**.

---

## 7. Authentication and authorization

### 7.1 Tokens and cookies

| | Access token | Refresh token |
|---|---|---|
| Form | JWT, 10 min, carries only user, organization and session ids | Random 256-bit, stored hashed |
| Cookie | `__Host-at`; HttpOnly, Secure, SameSite=Strict, Path=/ | `__Secure-rt`; same flags, Path=/api/v1/auth |
| Lifetime | 10 min | 14 days sliding, 30 days maximum, replaced on each use |

- **Reuse detection:** presenting an already-replaced refresh token ends the whole session family. A 20-second allowance covers two tabs refreshing together.
- **Immediate revocation:** each request also checks the session row by primary key. It costs one indexed read, and deactivating someone takes effect at once rather than 10 minutes later.
- **Passwords:** Argon2id (19 MiB, 2 passes, tuned on the real server), at most 2 hashes at a time so a login rush cannot starve attendance requests.
- **Brute force:** limits per account and per IP. Office staff share one IP, so the per-IP limit is generous and the per-account limit is strict.
- **MFA:** authenticator app (TOTP) with recovery codes; optional per organization, recommended for admins and anyone with costing access.

### 7.2 CSRF and CORS

One exact allowed origin with credentials. State-changing requests must carry the right `Origin`, a JSON content type and a custom header. `SameSite=Strict` still works because `attendance.example.com` and `api.example.com` share a registrable domain.

### 7.3 Next.js and API cookies

Cookies belong to `api.example.com`. The browser never sends them to `attendance.example.com`, so **Next.js server components cannot know who is signed in**. Widening the cookie to `.example.com` would fix that but expose tokens to every subdomain and to Amplify.

Instead, Next.js serves a public shell, the browser calls `/auth/me`, and data loads from the API. The cost is a brief skeleton on first load. The benefit is that no private data can be cached in a CDN. Frontend route guards are for convenience only; the API enforces everything.

Consequence: Amplify's default `*.amplifyapp.com` preview addresses are a different site, so sign-in will not work there. Previews need a subdomain such as `staging.attendance.example.com`, pointing at a **staging API with seeded data**.

### 7.4 Authorization

A permission says *what*; a scope says *for whom* (self, team, department, organization).

| | Employee | Manager | HR | Accountant | Admin |
|---|:-:|:-:|:-:|:-:|:-:|
| Record own attendance | ✓ | ✓ | ✓ | ✓ | if scheduled |
| View attendance | self | team | all | – | all |
| View photographs | self | team | all | – | all |
| Recommend correction | self | team | all | – | all |
| Approve or correct | – | if delegated | – | – | all, except self |
| View cost | – | – | – | ✓ | ✓ |
| Change cost rates | – | – | – | – | ✓ |
| Roles and audit log | – | – | – | – | ✓ |

Supervisor, Team Leader and custom roles are combinations of the same permissions. Rules enforced everywhere:

- Every query goes through a repository that requires the caller's organization and scope. There is no unscoped variant to call by mistake.
- Records outside scope return 404, not 403, so ids cannot be probed.
- No one can grant a permission they do not hold. The last admin cannot be removed.
- **Salary inference:** a project with one contributor reveals their hourly cost. Project cost therefore sits behind `costing.read` too, not `projects.manage`.

---

## 8. API architecture

### 8.1 Conventions

- Base path `/api/v1`. Zod schemas validate input, serialize output and generate OpenAPI from one definition.
- The frontend client is generated from that OpenAPI file; CI fails if it is out of date.
- Errors: `{ "error": { "code": "EVENT_OUT_OF_SEQUENCE", "message": "…", "requestId": "…", "details": {} } }`. The interface maps `code` to its own wording.
- Lists use cursor pagination (default 25, maximum 100) with allow-listed filters and sorting.
- `Idempotency-Key` required on attendance and approval writes; same key with a different body returns 422.
- Edits send the `version` they were based on; a stale one returns 409.
- Swagger UI is off in production.

### 8.2 Endpoints

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/login`, `/auth/mfa/verify`, `/auth/refresh`, `/auth/logout`, `/auth/password/change`, `/auth/password/reset`; `GET /auth/me`; `GET, DELETE /auth/sessions` |
| My attendance | `GET /attendance/today`, `/attendance/history`, `/attendance/calendar`; `POST /attendance/upload-session`, `/attendance/upload-session/:id/renew`, `/attendance/events/finalize`, `/attendance/correction-request` |
| Media | `GET /attendance/media/:id/view-url` (3-minute link, access logged) |
| Review | `GET /admin/attendance/pending`, `/admin/attendance/:id`; `POST …/:id/approve`, `/reject`, `/clarify`, `/correct`; `POST /admin/attendance/bulk-approve` |
| Team | `GET /manager/team/live`, `/manager/team/attendance`, `/manager/team/reports`; `POST /manager/attendance/:id/recommend-correction` |
| Work reports | `GET, POST /work-reports`; `PATCH /work-reports/:id`; `POST /work-reports/:id/submit` |
| Costing | `GET /costing/daily`, `/monthly`, `/projects`, `/departments`; `GET, POST /costing/rates`; `POST /costing/recalculate` |
| Organization | CRUD for employees, departments, teams, roles, shifts, assignments, projects, holidays, leave |
| Other | `GET /dashboard/admin`, `/dashboard/manager`; `GET /reports/monthly`, `/reports/export`; `GET /notifications`; `GET /audit-logs`; `GET /health/live`, `/health/ready` |

`GET /attendance/today` returns the allowed next action, the event times and `serverNow`. The timer is `serverNow` plus elapsed time on the browser's monotonic clock, so changing the device clock or refreshing has no effect.

### 8.3 Costing method

`NUMERIC` in PostgreSQL and `decimal.js` in Node; money crosses the API as strings. Full precision is kept until one final rounding to the paisa (half-up).

For ₹40,000 a month, 26 days, 8 hours:

| Step | Value |
|---|---|
| Daily | ₹1,538.46 |
| Hourly | ₹192.31 (shown rounded, not used rounded) |
| 480 approved minutes | ₹1,538.46 |
| Split 180 / 180 / 120 min | ₹576.92 / ₹576.92 / ₹384.62 = ₹1,538.46 |

Leftover paise go to the largest remainder, so splits always sum exactly. Using the already-rounded hourly rate would give ₹1,538.48, which is why only the final figure is rounded.

Working days default to a fixed 26. In a month with 27 worked days, work cost will exceed the monthly amount. That is correct for operational costing but will not match payroll, and the interface will say so.

### 8.4 Versions

| Package | Use | Newest | Reason for holding |
|---|---|---|---|
| TypeScript | 6.0.x | 7.1.2 | `typescript-eslint` and Next.js's ESLint config require `<6.1.0` |
| PostgreSQL | 18.7 | 19.0 | 19.0 was released six weeks ago; I want a few minor releases first for irreplaceable records |
| Drizzle ORM | 0.45.x | 1.0 release candidate | 1.0 is not final, and it changes the migration folder format |
| Node.js | 24 LTS | 26 LTS | Amplify's supported runtimes stop at 24. Using 24 on both sides avoids drift. Supported to April 2028. |

Others at current stable: Next.js 16.5, React 19.3, Fastify 5.12, Tailwind 4.3, Zod 4.6, TanStack Query 5, TanStack Table 9, Recharts 3, Motion 15, Vitest 5, Playwright 1.66. All exact versions are pinned by lockfile.

---

## 9. Folder structure

Your structure, with additions marked `+`.

```text
attendance-platform/
├── frontend/
│   ├── src/
│   │   ├── app/
│   │   │   ├── (auth)/              sign in, reset, MFA
│   │   │   ├── (employee)/          today, history, reports, leave
│   │   │   ├── (manager)/team/      live, attendance, reports
│   │   │   └── (admin)/admin/       overview, review, people, costing, settings
│   │   ├── components/ui/           restyled Radix/Shadcn primitives
│   │   ├── components/day-band/     + the signature component (section 10)
│   │   ├── features/                attendance, camera, review, reports, costing, …
│   │   ├── services/api/            + generated client
│   │   ├── hooks/  providers/  stores/  schemas/  lib/  types/  utils/
│   ├── tests/e2e/                   + Playwright, fake camera device
│   └── package.json  next.config.ts  .env.example
├── server/
│   ├── src/
│   │   ├── config/                  validated environment; refuses to start if invalid
│   │   ├── database/                schema/, migrations/, seed/, client.ts
│   │   ├── modules/<feature>/       routes, schemas, service, repository, tests
│   │   ├── plugins/                 auth, errors, rate limits, OpenAPI
│   │   ├── services/                storage (R2), clock, mailer
│   │   ├── jobs/                    occurrences, close days, sweep, retention
│   │   ├── shared/                  money, time and state-machine: pure functions
│   │   ├── app.ts                   builds the app (used by tests)
│   │   ├── server.ts                listens, shuts down gracefully
│   │   └── migrate.ts               + separate entry point, never run on start
│   ├── tests/                       integration, concurrency, isolation
│   └── Dockerfile  drizzle.config.ts  package.json  .env.example
├── infrastructure/
│   ├── caddy/Caddyfile
│   ├── postgres/                    + tuning, roles
│   ├── scripts/                     deploy, rollback, migrate, backup, restore, restore-test
│   ├── systemd/                     + backup and monitoring timers
│   └── load/                        + load-test scenarios
├── .github/workflows/               ci.yml, deploy-server.yml
├── docs/
├── docker-compose.yml               production
├── docker-compose.dev.yml           PostgreSQL and a local S3-compatible store
└── amplify.yml
```

`middleware/` is dropped: in Fastify that role belongs to plugins and hooks. No shared package between frontend and server; the generated client is the contract, which keeps the two independently deployable.

---

## 10. UI/UX research and design direction

### 10.1 What I looked at

I viewed the public pages of Jibble, Connecteam, Rippling, Toggl, Attio, Ramp, Linear and Raycast. These are marketing pages, not signed-in products, so I took visual direction from them and not detailed interaction claims. I have not yet reviewed Deel, Mobbin, Dribbble, Behance or Awwwards; I will go through those for specific patterns (camera capture, review queues) in phase 1.

| Reference | Observation | Use here |
|---|---|---|
| Ramp | Near-monochrome page, one lime action | Lime marks **only** "what to do now" |
| Attio, Linear | Neutral, tight, type-led | Hierarchy by weight and space, not boxes |
| Rippling | Time card shown as a table of dates and in/out columns | The convention to improve on: a table of times hides the shape of a day |
| Toggl | Distinct, friendly palette in a dull category | The category does not have to look corporate |
| Jibble, Connecteam | Bright brand colour and generic sans or slab headlines | What to avoid |

### 10.2 The idea: the day band

Attendance data has a natural shape: a day with a gap in it. So the product has one signature element, a horizontal band drawn to scale against the shift.

```text
        10        11        12        13        14        15        16        17        18
 shift  ┊─────────────────────────────────────────────────────────────────────────────────┊
        ██████████████████████████████████░░░░░████████████████████████████████████████████
        10:00                         13:30  14:00                                    18:30
```

It is the same component everywhere, which makes the product coherent without making pages look alike:

| Where | What the band does |
|---|---|
| Employee today | Large; fills in real time; the four photos sit at their exact times |
| Manager live view | One thin row per person on a shared clock. Gaps, late starts and long lunches show without reading. |
| Admin review | Effective band over a ghost of the original, so a correction is visible |
| Calendar | A miniature per date |
| Work report | Filled with project colours as time is allocated; unallocated time stays hollow |
| Costing | The same project colours carry into cost |

### 10.3 Visual system

| Token | Value | Role |
|---|---|---|
| Canvas | `#F5F7F2` | Off-white with a slight green cast rather than cream |
| Surface | `#FFFFFF` | Only where something is editable or lifted |
| Ink | `#17211C` | Text |
| Muted | `#5A665F` | Secondary text |
| Forest | `#1E4D3A` | Worked time, primary buttons |
| Lime | `#CBEA7B` | The current action and the live edge. Never text on white; always carries an ink label or edge, since lime on canvas is only 1.25:1. |
| Amber | `#8A5A00` | Late, needs attention |
| Red | `#A8321F` | Missing, rejected |
| Line | `#DCE2D9` | Dividers |

- **Type:** Geist for everything, with tabular figures. Character comes from scale: the live timer is very large and light, data is small and firm. No capitalised micro-labels.
- **Corners and depth:** three radii by role (control, panel, sheet). Shadows only on things that truly float.
- **Status** is always colour + icon + word.
- **Dark theme:** after launch, except the camera, which is always dark.

### 10.4 Key screens

**Employee, phone**

```text
┌──────────────────────────────┐
│ Good morning, Asha           │
│ Wednesday 30 December        │
│                              │
│   3:12:40                    │
│   Working since 10:00        │
│                              │
│ ▓▓▓▓▓▓▓▓▓▓▓▓▓▌┈┈┈┈┈┈┈┈┈┈┈┈┈┈ │
│ 10:00       now        18:30 │
│                              │
│ [photo] Started work   10:00 │
│ (  )    Lunch           next │
│ (  )    Resume               │
│ (  )    Finish               │
│                              │
│ ┌──────────────────────────┐ │
│ │    Start lunch break     │ │  lime, within thumb reach
│ └──────────────────────────┘ │
└──────────────────────────────┘
```

**Manager, live team**

```text
Needs attention
  Ravi    no check-in, 24 min late              [Message]
  Meera   lunch 18 min over                     [View]

              10    11    12    13    14    15    16    17    18
Asha          ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▌                              Working
Meera         ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░░░░░▌                             Lunch
Ravi          ┈┈┈┈                                                Not started
```

**Admin, attendance review**

```text
┌ Queue 14 ──────┬ Asha Sen, Design ─────────────────────────┬──────────────────┐
│ ▸ Asha   8:00  │ [photo]     [photo]     [photo]    [photo] │ 8 h 00 m         │
│   Dev    7:42  │ 10:00       13:30       14:00      18:30   │ Lunch 30 m       │
│   Meera  late  │ ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓  │ Est. ₹1,538.46   │
│   Ravi   gap   │                                            │                  │
│                │ Work report: Project A 3 h, Project B 3 h, │ [Approve]        │
│                │ Internal 2 h                               │ Ask  Correct     │
│                │ History                                    │ Reject           │
└────────────────┴────────────────────────────────────────────┴──────────────────┘
 J/K next and previous, A approve
```

- **Admin overview** opens with a sentence ("42 of 48 at work. 3 late, 1 missing, 14 days to review.") where every number is a link, followed by the exceptions and then cost trends. No wall of metric tiles.
- **Bulk approve** covers only clean days: four events, no flags, report submitted, not one's own. Ineligible rows say why.
- **Work report** reads like a document: type a task, pick a project, set the time, and watch the band fill.
- **Costing** leads with one statement and a trend, then drills from project to person to day.

### 10.5 Motion and accessibility

One expressive moment: after capture, the photo shrinks into its place on the band and the next segment begins. Everything else is 120–200 ms feedback, and reduced-motion replaces movement with a fade. Target is WCAG 2.2 AA: keyboard access, visible focus, 44 px touch targets, screen-reader announcements for state changes and a text equivalent for every band. Employees who cannot use the camera have the correction route.

---

## 11. Docker architecture

| Service | Image | Network | Published | Memory limit (4 GB host) |
|---|---|---|---|---|
| caddy | `caddy:2.11.9` | edge | 80, 443 | 128 MB |
| api | `ghcr.io/<owner>/attendance-api@sha256:…` | edge, data | none | 768 MB |
| postgres | `postgres:18.7-bookworm` | data (internal) | none | 1.5 GB |

The remaining memory is for the OS, file cache and backups.

- **API image:** multi-stage, Node 24 slim, frozen lockfile, production dependencies only, non-root, read-only filesystem, `init: true` for signals. On SIGTERM it stops accepting, finishes requests, then closes the pool.
- **PostgreSQL 18 volume:** mounts at `/var/lib/postgresql`. The official image moved its data directory in version 18, and the old `/data` path breaks or risks losing data on recreation.
- **Startup order:** the API waits for a healthy database. Migrations are a separate one-off command, never part of start-up.
- **Pool:** 10 connections against `max_connections = 40`.
- **Logs:** size-limited Docker logs, 10 MB × 5 per service.
- **Safety:** volumes are declared `external`, so `docker compose down -v` cannot delete them.
- **Firewall note:** Docker's published ports bypass `ufw`. The Lightsail firewall is the real boundary, and only Caddy publishes anything.
- **Caddy:** automatic HTTPS, 1 MB body limit (photos do not pass through it), security headers. Fastify trusts forwarded headers only from the Docker edge subnet.

---

## 12. Lightsail deployment

### 12.1 Sizing

What matters is the busiest few minutes, not headcount. Lightsail CPUs are **burstable**: the 4 GB plan sustains only 20% of each of its 2 vCPUs, and more only while credit lasts.

Rough peak model: 60% of staff check in within 10 minutes, with a first-minute surge of 5× the average, about 5 API calls per check-in.

| Employees | Check-ins/s at surge | API requests/s | Start with | Plan price |
|---|---|---|---|---|
| 25 | 0.1 | under 1 | 2 GB | $12 |
| 100 | 0.5 | 3 | 4 GB | $24 |
| 500 | 2.5 | 13 | 4 GB; move to 8 GB if burst credit falls | $24–44 |
| 1,000 | 5 | 25 | 8 GB (30% baseline) | $44 |

These are estimates to be tested, not measured capacity. Password hashing is the heaviest CPU work, which is another reason sessions last 14 days: people do not all sign in at 10:00.

Disk is not a constraint: photos live in R2, and 1,000 employees produce roughly 1.2 million event rows a year, about 1 GB with indexes.

**Load test** (phase 11, on a same-size staging instance): replay the surge with real 50 KB images against a test bucket for 15 minutes, then 3× surge. Pass if finalize p95 is under 800 ms, errors are under 0.1%, there are no duplicate events and CPU burst credit is not exhausted.

### 12.2 Setup outline

Full commands will be in `docs/deployment.md`:

1. Ubuntu 26.04 LTS instance in Mumbai, static IP.
2. Firewall: 80 and 443 open; 22 from your IP only.
3. SSH keys only, `deploy` user, automatic security updates, 2 GB swap.
4. Docker Engine and Compose from Docker's own repository.
5. DNS `A` record for `api.`, then Caddy obtains the certificate.
6. Secrets in a root-owned `.env` with mode 600.
7. Create volumes, start the database, migrate, start the API, check health.
8. Enable backup and monitoring timers, then **perform one restore** before going live.

### 12.3 Backend CI/CD

Path-filtered: lint, types and tests against real PostgreSQL → image built and scanned → pushed to GHCR → deployed by digest → backup → migrate → replace API → health check → automatic return to the previous digest if unhealthy.

- **SSH from GitHub** conflicts with a restricted port 22, since runner addresses change. The workflow gets short-lived AWS credentials through OIDC, opens port 22 to its own address only, and always closes it afterwards. The AWS role can do nothing else, and the deploy key can run only `deploy.sh`.
- **Rollback:** migrations are additive first and destructive one release later, so the previous image always works with the current schema.
- **Interruption:** a few seconds. Caddy holds and retries connections during the swap.

### 12.4 Backup and recovery

| | |
|---|---|
| Method | `pg_dump` custom format, encrypted with `age`, sent to a separate R2 bucket |
| Frequency | Every 6 hours, a tightening of your daily requirement at negligible cost |
| Retention | 7 days of 6-hourly, 5 weekly, 12 monthly |
| Protection | Separate credentials and a bucket lock. The decryption key is **not** on the server; you keep it offline. |
| Overlap | `flock` prevents concurrent runs |
| Verification | Each dump is listed and checksummed; a monthly restore into a throwaway container compares row counts |
| Extra layer | Daily Lightsail snapshots |
| **RPO** | Up to 6 hours of data loss |
| **RTO** | Target 2 hours, to be confirmed by a drill |

**The risk you are accepting:** one server failure stops attendance for everyone until recovery, and up to 6 hours of events could need corrections. If that becomes unacceptable, the first upgrade is continuous WAL archiving to R2 (minutes of loss instead of hours), then a second server.

**Monitoring:** external uptime check on `/health/ready`; host timer for CPU, memory, disk and connections with alerts; counters for failed uploads and finalizations; dead-man's switch for backups.

---

## 13. AWS Amplify deployment

```yaml
version: 1
applications:
  - appRoot: frontend
    frontend:
      phases:
        preBuild:
          commands:
            - nvm use 24
            - npm install -g pnpm@12.3.4
            - pnpm install --frozen-lockfile
        build:
          commands:
            - pnpm run build
      artifacts:
        baseDirectory: .next
        files:
          - '**/*'
      cache:
        paths:
          - .next/cache/**/*
```

- Set `AMPLIFY_MONOREPO_APP_ROOT=frontend`. AWS documents a hoisted linker for pnpm *workspace* apps; ours is a standalone app, so whether it is needed is checked in the phase 2 deployment.
- `main` → production API. `staging` → staging API. The build fails if a non-production branch points to the production API.
- Security headers include a strict CSP allowing only the API and the R2 endpoint, and `Permissions-Policy: camera=(self)`.
- Not a static export, because routes and security headers use the server. Page output is still mostly static.

**Which Amplify?** In November 2026 AWS relaunched Amplify with flat plans (Basic $0, Pro $20, Pro Plus $45) that bundle a database and sign-in we do not need. The earlier pay-as-you-go *Amplify Hosting* still has its own documentation and pricing page. AWS says existing apps continue unchanged; I could not confirm which model a **new** account is offered.

- Prefer pay-as-you-go hosting if the console offers it.
- Otherwise use Pro. Basic *pauses* when its allowance runs out, which is unacceptable for attendance, and AWS describes it as being for prototypes and first apps.

---

## 14. Estimated monthly cost

USD list prices checked 30 December 2026, before tax. ₹ at 93.58 per dollar.

| Item | 25 staff | 100 staff | 500 staff | 1,000 staff |
|---|---|---|---|---|
| Lightsail instance | $12 | $24 | $44 | $44 |
| Snapshots, about 20–40 GB at $0.05 | $1 | $1 | $2 | $2 |
| R2 photos, 12 months kept | $0 (1.6 GB) | $0 (6 GB) | $0.32 (31 GB) | $0.79 (62 GB) |
| R2 operations | $0 | $0 | $0 | $0 |
| R2 backups | $0 | under $1 | under $1 | $1 |
| Amplify, pay-as-you-go | $3 | $4 | $6 | $9 |
| **Total** | **about $16 (₹1,500)** | **about $30 (₹2,800)** | **about $53 (₹5,000)** | **about $57 (₹5,300)** |
| Total with Amplify Pro instead | about $33 | about $46 | about $67 | about $68 |

- Photos: 4 a day × 50 KB × 26 days, about 5 MB per person per month. R2 includes 10 GB, 1 million writes and 10 million reads free, with no egress fee.
- 500 staff is priced on the 8 GB plan; it may run on 4 GB.
- Amplify assumes about 200 build minutes at $0.01 and light transfer at $0.15/GB. Snapshot and backup sizes are my assumptions.
- A staging server adds $7–12. Domain, email provider and GitHub plan are not included.

Sources: [Lightsail plans](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-bundles.html), [Lightsail pricing](https://aws.amazon.com/lightsail/pricing/), [Lightsail CPU baselines](https://docs.aws.amazon.com/lightsail/latest/userguide/baseline-cpu-performance.html), [Amplify Hosting pricing](https://aws.amazon.com/amplify/amplifyhosting/), [Amplify plans](https://docs.aws.amazon.com/amplify/latest/userguide/pricing.html), [R2 pricing](https://developers.cloudflare.com/r2/pricing/).

---

## 15. Security and privacy

### 15.1 Main threats

| Threat | Control |
|---|---|
| Employee alters time | Server time only; client times are never accepted |
| Fake or reused photo | Single-use session, hash commitment, duplicate-file rejection, human review. **Residual risk: virtual cameras.** |
| Evidence tampering | Write-if-absent, bucket lock, append-only tables, stored hashes |
| Manager views another team | Scoped repositories; an isolation test for every endpoint |
| Salary leak | Separate permissions, output schemas that omit fields, no cost data in logs |
| Stolen session | Short tokens, rotation with reuse detection, session list and revoke |
| Self-approval | Service check and database trigger |
| Insider with admin rights | Audit log the application cannot edit; photo views logged |
| Server compromise | Non-root containers, private database, backups the server cannot decrypt |
| XSS | React escaping, strict CSP, no tokens readable by scripts, only `https` links accepted in reports |
| CSV formula injection in exports | Leading `= + - @` characters are neutralised |

Logs redact cookies, authorization headers, passwords, signed URLs and money fields.

### 15.2 Privacy (India, DPDP Act)

Photographs of employees are personal data. This is a summary of commentary, **not legal advice**:

- Most substantive obligations under the DPDP Rules 2025 are reported to take effect on **13 May 2027**, soon after a likely launch.
- Commentators generally read section 7(i) as allowing processing for employment purposes without separate consent, but its reach is debated. A clear notice is sensible either way.
- Rule 8(3) is reported to require certain data and logs to be kept for at least a year. Sources differ on scope.

What the product will do: show a notice before first camera use (what is captured, why, who sees it, how long it is kept) and record the acknowledgement; keep photos for a configurable period, default 12 months; delete the image afterwards but keep the attendance record and hash; let employees see their own photos; run no face recognition or location tracking.

**Please have the notice text and retention period reviewed by counsel before launch.**

References: [Fisher Phillips on the Rules](https://www.fisherphillips.com/en/news-insights/indias-new-data-privacy-rules-are-here), [Bar and Bench on section 7(i)](https://www.barandbench.com/law-firms/view-point/navigating-legitimate-use-exemption-employee-data-digital-personal-data-protection-act-2023), [Khaitan on the Rules](https://www.khaitanco.com/sites/default/files/2025-11/ERGO%20-%20Digital%20Personal%20%20Data%20Protection%20Rules%20-%2015%20November%202025.pdf).

---

## 16. Development roadmap

Each phase ends with something you can use, and with its tests passing. Phases are your 13, with deployment pulled forward.

| Phase | Delivers | Done when |
|---|---|---|
| 1 Design | Design tokens, day band, clickable versions of the four key screens | You approve the look on a phone and a laptop |
| 2 Foundation | Both apps, local Docker, schema, migrations, seed, CI, **minimal live deployment** | A phone opens the hosted app, uses its camera and writes to R2 |
| 3 Access | Sign-in, sessions, roles, scopes, three protected shells, employee management | Isolation tests pass for every role |
| 4 Attendance engine | Shifts, occurrences, state machine, calculations | 50 simultaneous requests create exactly one event; overnight tests pass |
| 5 Camera and evidence | Full capture flow, upload, verification, recovery | Works on real iPhone Safari and Android Chrome, including on a throttled network |
| 6 Review | Queue, four-photo review, corrections, approval revisions | Originals provably unchanged after correction |
| 7 Team and reports | Manager live view, work reports, project allocation | Over- and under-allocation flagged correctly |
| 8 Costing | Rates, daily costs, project splits, analytics, export | A salary change leaves past costs identical; splits sum exactly |
| 9 Leave and notices | Leave, holidays, notifications, monthly reports | Leave and half days change the required events |
| 10 Refinement | Motion, accessibility, responsive polish | WCAG 2.2 AA audit; keyboard-only review works |
| 11 Hardening | Security review, load test, performance budget | Section 12.1 targets met and published |
| 12 Production | Hardened server, backups, monitoring, runbooks | A full restore drill succeeds and is timed |
| 13 Launch | Production domains, deployment pipelines, rollback rehearsal | Bad release rolled back in rehearsal |

**Needed from you along the way.** Phase 2: a GitHub repository, a domain, and AWS and Cloudflare accounts (you create the accounts and keys; I provide the steps). Phase 5: an iPhone and an Android phone to test on. Phase 13: privacy notice approval. Phases 1, 3 and 4 can be built entirely on this machine.

---

## 17. Decisions to confirm

"Approved" accepts every default. Otherwise reply with the number and your choice.

| # | Decision | Default |
|---|---|---|
| 1 | When attendance time is fixed | When the server accepts the confirmed photo for upload (6.1) |
| 2 | Half-day leave | Two events instead of four |
| 3 | Admins recording attendance | Not required; if scheduled, someone else approves |
| 4 | Photo retention | 12 months, pending legal review |
| 5 | Overtime cost | 1.0×, no premium |
| 6 | Working days for cost | Fixed 26 a month, configurable |
| 7 | Password reset | Admin-issued links first; email once a provider is chosen |
| 8 | Amplify model | Pay-as-you-go if available, otherwise Pro at $20 |
| 9 | Visual direction | Forest and lime, built around the day band |
| 10 | Product name | None given; "Attendance" as a placeholder |

---

## 18. Decision log

| Date | Decision |
|---|---|
| 2026-12-30 | Plan approved with every default in section 17. |
| 2026-12-30 | Times are shown in 12-hour form (1:30 PM) as in the brief's examples; the 24-hour times in the section 10 sketches are superseded. |
| 2026-12-30 | Remaining references viewed. Dribbble and Behance attendance concepts mostly centre on a round punch button and metric cards; Mobbin and Awwwards listings needed sign-in or did not load usefully; Deel is a dark purple marketing page. None changed the direction. |
| 2026-12-30 | Admin, manager and employee are separate panels (`/admin`, `/manager`, `/employee`), each behind sign-in. Admins create accounts with an employee ID and default password; people sign in with that ID and must replace the default password first. |
| 2026-12-30 | This access work was built locally ahead of the phase 2 deployment, which waits for the owner's accounts and domain. |
| 2026-12-30 | Managers approve, reject and ask about their own teams' days. Changing recorded times stays with admins. Nobody reviews their own day; the API and a database trigger both refuse it. |
| 2026-12-30 | `shift_occurrences` is merged into `attendance_days`, which keeps a copy of the shift it started under. Unfinished days are closed when next read, so no nightly job is needed. |
| 2026-12-30 | `attendance_reviews` is one append-only table for approvals, rejections, questions, replies, correction requests and corrections, replacing separate tables. A version check on each step replaces idempotency keys there. |
| 2026-12-30 | Every company starts with a default shift, General, 10:00 AM to 6:30 PM, Monday to Saturday. Recording opens 2 hours before a shift and closes 6 hours after it. Admins are not scheduled. |
| 2026-12-30 | People accept a photo notice before their first photo. Photos are kept for 12 months. |
| 2026-12-30 | A day with an unanswered correction request or an unread reply is never bulk approved. |
| 2026-12-30 | Not built yet: half-day leave, holidays, work on days off, work reports, project costs, exports. The sample preview screens were removed once the real ones replaced them. |
| 2026-12-30 | Leave and holidays are built, ahead of phase 9 order and replacing that part of the row above. Every company starts with Casual leave (12 days), Sick leave (12 days) and Unpaid leave (no limit); admins can change them. Allowances run per calendar year, are the same for everyone, and neither carry over nor shrink for people who join mid-year. |
| 2026-12-30 | Managers decide their own teams' leave and admins decide everyone's. Nobody decides their own; the API and a database trigger both refuse it. Admins are not scheduled, so they do not request leave. |
| 2026-12-30 | Leave can be requested from 30 days back to the end of next year. Requests that overlap or exceed the balance are refused. People withdraw approved leave only before it starts; after that a reviewer withdraws the approval with a reason. |
| 2026-12-30 | A request stores the shift dates it covers. Holidays are left out when counting, so adding or removing one corrects balances by itself. |
| 2026-12-30 | A half day has two photos, check-in and check-out, and the shift splits at its middle (10:00 AM to 6:30 PM splits at 2:15 PM). Second-half leave approved after check-in shortens that day, unless lunch has started. |
| 2026-12-30 | Full-day leave and holidays close recording. Work already recorded on such a day is kept, flagged and never bulk approved. The live view says "On leave" without the type. |
| 2026-12-30 | Admins track everyone: employee and attendance tables, a page per person with details and month, four photos per day behind each row, edit and delete. Managers get the same for their own teams, but cannot change role, team, shift, food cost, joining date, sign-in or status, and cannot create or delete people. |
| 2026-12-30 | Food cost is an amount per approved day: one for the whole company (0 until set), with an optional own amount per person. Admins set it for one, several or everyone; "everyone" replaces own amounts unless told to keep them. The amount is copied to the day on approval, in full for a half day too, so later changes affect only days approved afterwards. Superseded below. |
| 2026-12-30 | Deleting a person is permanent: they are signed out, their contact details are erased, pending leave is cancelled and the employee ID stays reserved. Attendance, photos, food cost, leave and audit entries stay. Nobody deletes themselves or the last admin. |
| 2026-12-30 | The audit log is for admins. Work fields show before and after; personal details only show that they changed. Viewing a day's photos is logged once per viewer per day in any 10 minutes. |
| 2026-12-30 | Every API route refuses unknown fields and control characters, and checks dates and page cursors before the database sees them. |
| 2026-12-30 | The interface uses shadcn/ui components, copied into `frontend/src/components/ui`. Forest green stays the main colour and lime marks the employee's step button. Light theme only. |
| 2026-12-30 | Photos are made smaller on the phone when taken, to under 200 KB, and every stored photo is WebP. |
| 2026-12-30 | No food cost is added automatically, replacing the food row above; the company and per-person amounts are removed. A manager (own team) or admin adds an amount to a date for one person, several, or everyone with attendance that date. Approval is not needed first. Saving again replaces the amount and 0 removes it. Nobody sets their own. Every change is audited with before and after. |
| 2026-12-30 | Attendance exports are Excel files: everyone, employees only or managers only, with totals and days; or one person with name, employee ID, totals and every day. At most one year, never past today. Managers export only their own team, for the dates it was theirs. Contact details are left out and every export is audited. |
| 2026-12-30 | Employee IDs are drawn by the server and can no longer be typed: EMP or MGR by role, then five random digits. IDs never change, also when a role does, and existing IDs stay. |
| 2026-12-30 | Admins add managers with their own button and can hand them teams in the same step, taking over from the current manager. Managers add employees, only to teams they lead; role and shift stay with admins, as do deleting, deactivating and resetting passwords. This replaces "cannot create people" above. |
| 2026-12-30 | There is exactly one admin, everywhere and not only in production, so both behave the same. `admin:create` makes them once and then refuses; the API refuses adding, promoting to or reactivating another. `admin:reset`, run on the server, gives them a new default password. To hand over, change the name on the admin account and reset its password. |
| 2026-12-30 | Payout bills: an admin (anyone) or a manager (own team) creates one bill per approved day; nobody bills themselves. The creator types the work pay and an optional note; approved hours and the day's food cost are copied in. Bills are numbered per company, never edited or deleted (the database refuses it), only cancelled with a reason and made again. While a bill stands, that day's food cost and times are locked. The person paid sees their bills and downloads each as a PDF, which the browser makes. Bills don't record whether money was handed over. |
| 2027-01-02 | The site is branded for Sandhya Enterprise: its logo on sign-in, every panel, browser icons and payout PDFs, and a navy and blue theme taken from the logo in place of the green. On navy the logo is white with a lighter blue. Bills and reports take the company name from the database; `company:name` changes it. |
| 2026-12-30 | Not built yet: work on days off and holidays, notifications, work reports, project costs. |
| 2026-12-30 | First deployment: the API image is built on the server by `deploy.sh`, which backs up, migrates and returns to the previous image if unhealthy. GHCR and GitHub Actions (12.3) come later. |
| 2026-12-30 | The frontend uses the new Amplify, because AWS lists only Next.js 12 to 15 for the older Hosting. It is set up in the console, so section 13's `amplify.yml` is not used. |
