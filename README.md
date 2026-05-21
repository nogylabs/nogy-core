### NoGira Core (Backend)

Backend API built with Express + TypeScript.

#### Prerequisites
- Node.js 18+

#### Setup
```bash
npm install
cp .env.example .env
```

#### Scripts
- `npm run dev`: Start in watch mode (ts-node-dev) on port 4001
- `npm run build`: TypeScript compile to `dist/`
- `npm start`: Run compiled server

#### Environment
See `.env.example` for required variables.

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
