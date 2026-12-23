[![Nogy](https://raw.githubusercontent.com/nogylabs/nogy/main/docs/assets/nogy-banner.gif)](https://github.com/nogylabs/nogy)

# Nogy Core

[![Install with Docker Compose](https://img.shields.io/badge/install-Docker_Compose-1672C4?logo=docker&logoColor=white)](https://github.com/nogylabs/nogy#quick-start)
[![TypeScript](https://img.shields.io/badge/language-TypeScript-3178C6?logo=typescript&logoColor=white)](tsconfig.json)
[![nogy Community License](https://img.shields.io/badge/license-nogy_Community-7058A3)](LICENSE.md)
[![Last commit](https://img.shields.io/github/last-commit/nogylabs/nogy-core)](https://github.com/nogylabs/nogy-core/commits/main/)

Nogy Core is the API behind the web app and MCP server. It checks permissions, applies workflow rules and stores workspace data in PostgreSQL.

**[Install Nogy Community Edition with Docker Compose →](https://github.com/nogylabs/nogy#quick-start)**

The [Nogy installer](https://github.com/nogylabs/nogy) runs the prebuilt API, web UI, worker and MCP server with PostgreSQL. No local build is required.

## Build from source

Use Node.js 22 with npm. If you already have a checkout, start with `npm ci` in the repository root.

```bash
git clone https://github.com/nogylabs/nogy-core.git
cd nogy-core
npm ci
npx prisma generate
npm run build
```

This compiles the TypeScript API to `dist/`. Run `npm test` to build and run the unit tests.

### Run the API locally

Start PostgreSQL 15 with the included Compose file or use an existing development database.

```bash
docker compose -f docker-compose-postgresql.yml up -d nogy-postgres
```

Set `DATABASE_URL` in your shell or in a local `.env` file. Point it at the development database you want to migrate. Once PostgreSQL is ready, apply the migrations and start the API.

```bash
npx prisma migrate deploy
npm start
```

Check [API health](http://localhost:4000/api/health) on the default port.

### Configuration

| Variable | Purpose |
|----------|---------|
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET` | Session signing secret |
| `PORT` | HTTP port, default `4000` |
| `CORS_ORIGIN` | Allowed browser origin, e.g. `http://localhost:3001` for local UI development |

### Scripts

- `npm run dev` starts the API in watch mode.
- `npm run audit:prisma` checks for Prisma clients outside the allow-list.

### Database / Prisma

- **One** `PrismaClient` per process via `src/platform/persistence/prisma.ts` (lazy singleton).
- Hosted pool caps are applied via `DATABASE_URL` query params (`connection_limit`, `pool_timeout`, `application_name`) per role (core **15**, worker **2**, `pool_timeout` **10**).
- **Query logging:** off by default. Enable with `PRISMA_LOG_QUERY=1`.
- Pool URL helper: `src/platform/persistence/database-url.ts` (`appendPrismaPoolParams`).

### Notification worker (`dist/notification-worker.js`)

Long-running process for domain-event materialization and `EMAIL_DELIVERY` jobs. Built as a **separate Docker image** (`Dockerfile.notifications-worker`) — no HTTP API, no migrate entrypoint; health is `pgrep` on the worker process. Prefer the standalone `nogy-worker` image for new deployments.

| Variable | Default | Purpose |
|----------|---------|---------|
| `NOTIFICATION_WORKER_POLL_MS` | `60000` | Idle interval between poll ticks |
| `NOTIFICATION_WORKER_SETUP_POLL_MS` | `30000` | Poll while instance setup is not `INITIALIZED` |
| `NOTIFICATION_WORKER_BATCH` | `10` | Max domain events / jobs per tick |
| `NOTIFICATION_WORKER_SKIP_SMTP_VERIFY` | — | Skip SMTP readiness checks when set |

Ticks are non-overlapping: a slow tick does not start a second concurrent run.

## Build a local Docker image

```bash
docker build -t nogy-core:local .
```

## License

See the [nogy Community License](LICENSE.md). For commercial licensing enquiries, email NogyLabs Ltd at [licensing@nogylabs.com](mailto:licensing@nogylabs.com).
