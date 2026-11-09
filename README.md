### NoGira Core (Backend)

Backend API built with Express + TypeScript.

#### Prerequisites
- Node.js 18+

#### Setup
```bash
npm install
```

Local Docker and env vars: **`nogira-handbook/.env.example`** + `./scripts/cicd-pipeline-local.sh --deploy`.

#### Scripts
- `npm run dev`: Start in watch mode (ts-node-dev) on port 4001
- `npm run build`: TypeScript compile to `dist/`
- `npm start`: Run compiled server
- `npm run audit:prisma`: NG-508 — fail if `new PrismaClient()` appears outside allow-list

#### Database / Prisma (NG-508)

- **One** `PrismaClient` per process via `src/platform/persistence/prisma.ts` (lazy singleton).
- Hosted pool caps: Ansible composes `DATABASE_URL` with `connection_limit`, `pool_timeout`, `application_name` per role (core **15**, worker **2**, `pool_timeout` **10**).
- Local handbook stack: `NOGIRA_DATABASE_URL` + `NOGIRA_DATABASE_URL_ARGS_CORE` / `_WORKER` in `nogira-handbook/.env.example` (compose builds `DATABASE_URL` like hosted Ansible).
- **Query logging:** off by default. Enable with `PRISMA_LOG_QUERY=1` or local CI/CD `./scripts/cicd-pipeline-local.sh --log`.
- Pool URL helper: `src/platform/persistence/database-url.ts` (`appendPrismaPoolParams`).
- Ops: `nogira-handbook/docs/performance-poc-runbook.md`.

#### Notification worker (`dist/notification-worker.js`)
Long-running process for domain-event materialization and `EMAIL_DELIVERY` jobs (see handbook `nogira-notification-worker` service). Built and deployed as a **separate Docker image** (`Dockerfile.notifications-worker`) — no HTTP API, no migrate entrypoint; health is `pgrep` on the worker process, not `curl` on port 4000.

Import graph: entrypoint must not load Express or HTTP routes (worker-only modules under `src/domains/notifications/` and platform email/persistence).

| Variable | Default | Purpose |
|----------|---------|---------|
| `NOTIFICATION_WORKER_POLL_MS` | `60000` | Idle interval between poll ticks (NG-507) |
| `NOTIFICATION_WORKER_SETUP_POLL_MS` | `30000` | Poll while instance setup is not `INITIALIZED` |
| `NOTIFICATION_WORKER_BATCH` | `10` | Max domain events / jobs per tick |
| `NOTIFICATION_WORKER_SKIP_SMTP_VERIFY` | — | Skip SMTP readiness checks when set |

Ticks are non-overlapping: a slow tick does not start a second concurrent run.

#### Local Run
```bash
npm run dev
```

#### Quick Start (Docker)
```bash
docker compose up -d
```
