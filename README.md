### NoGy Core (Backend)

Backend API built with Express + TypeScript.

#### Prerequisites

- Node.js 22+
- PostgreSQL 15+ (or use `docker-compose-postgresql.yml` in this repo)

#### Build and run standalone

```bash
cp .env.example .env   # if present; otherwise set env vars below
npm ci
npx prisma generate
npm run build
npx prisma migrate deploy
npm start
```

Required:

| Variable | Purpose |
|----------|---------|
| `DATABASE_URL` | PostgreSQL connection string |

Optional:

| Variable | Purpose |
|----------|---------|
| `JWT_SECRET` | Signing secret (generated and persisted when unset in non-production) |
| `PORT` | HTTP port (default `4000`) |
| `CORS_ORIGIN` | Allowed browser origin |
| Storage / SMTP vars | See `.env.example` when present |

Local Postgres via Compose:

```bash
docker compose -f docker-compose-postgresql.yml up -d
```

Health check once the API is up: `GET /api/health`.

#### Scripts

- `npm run dev`: Start in watch mode (ts-node-dev) on port 4001
- `npm run build`: TypeScript compile to `dist/`
- `npm start`: Run compiled server
- `npm run audit:prisma`: Fail if `new PrismaClient()` appears outside the allow-list

#### Database / Prisma

- **One** `PrismaClient` per process via `src/platform/persistence/prisma.ts` (lazy singleton).
- Hosted pool caps are applied via `DATABASE_URL` query params (`connection_limit`, `pool_timeout`, `application_name`) per role (core **15**, worker **2**, `pool_timeout` **10**).
- **Query logging:** off by default. Enable with `PRISMA_LOG_QUERY=1`.
- Pool URL helper: `src/platform/persistence/database-url.ts` (`appendPrismaPoolParams`).

#### Notification worker (`dist/notification-worker.js`)

Long-running process for domain-event materialization and `EMAIL_DELIVERY` jobs. Built as a **separate Docker image** (`Dockerfile.notifications-worker`) — no HTTP API, no migrate entrypoint; health is `pgrep` on the worker process. Prefer the standalone `nogy-worker` image for new deployments.

| Variable | Default | Purpose |
|----------|---------|---------|
| `NOTIFICATION_WORKER_POLL_MS` | `60000` | Idle interval between poll ticks |
| `NOTIFICATION_WORKER_SETUP_POLL_MS` | `30000` | Poll while instance setup is not `INITIALIZED` |
| `NOTIFICATION_WORKER_BATCH` | `10` | Max domain events / jobs per tick |
| `NOTIFICATION_WORKER_SKIP_SMTP_VERIFY` | — | Skip SMTP readiness checks when set |

Ticks are non-overlapping: a slow tick does not start a second concurrent run.

#### Quick Start (Docker image)

```bash
docker build -t nogy-core:local .
```

## License

See the [nogy Community License](LICENSE.md). For commercial licensing enquiries, email NogyLabs Ltd at [licensing@nogylabs.com](mailto:licensing@nogylabs.com).
