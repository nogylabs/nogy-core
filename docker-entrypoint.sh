#!/bin/sh
set -e

CONFIG_DIR="${NOGY_CONFIG_DIR:-${NOGIRA_CONFIG_DIR:-/data/config}}"
CONFIG_ENV="${CONFIG_DIR}/runtime.env"
if [ -z "${DATABASE_URL}" ] && [ -f "$CONFIG_ENV" ]; then
  echo "[entrypoint] Loading DATABASE_URL from ${CONFIG_ENV}"
  set -a
  # shellcheck disable=SC1090
  . "$CONFIG_ENV"
  set +a
fi

if [ -n "${DATABASE_URL}" ]; then
  echo "[entrypoint] Applying Prisma migrations..."
  attempt=1
  while [ "$attempt" -le 10 ]; do
    if npx prisma migrate deploy && npx prisma generate; then
      echo "[entrypoint] Migrations applied"
      break
    fi
    if [ "$attempt" -eq 10 ]; then
      echo "[entrypoint] migrate deploy failed after 10 attempts" >&2
      exit 1
    fi
    echo "[entrypoint] migrate attempt ${attempt} failed, retrying in 2s..."
    sleep 2
    attempt=$((attempt + 1))
  done
fi

WORKER_DB_PASSWORD="${NOGY_WORKER_DB_PASSWORD:-${NOGIRA_WORKER_DB_PASSWORD:-}}"
if [ -n "${WORKER_DB_PASSWORD}" ]; then
  echo "[entrypoint] Setting nogira_worker login"
  node --input-type=module <<'EOF'
import { PrismaClient } from '@prisma/client';
const prisma = new PrismaClient();
const password = process.env.NOGY_WORKER_DB_PASSWORD ?? process.env.NOGIRA_WORKER_DB_PASSWORD ?? '';
if (!/^[A-Za-z0-9]+$/.test(password)) {
  console.error('[entrypoint] nogira_worker password must be alphanumeric');
  process.exit(1);
}
await prisma.$executeRawUnsafe(`ALTER ROLE nogira_worker WITH LOGIN PASSWORD '${password}'`);
await prisma.$disconnect();
console.log('[entrypoint] nogira_worker login is ready');
EOF
fi

if [ -n "${DATABASE_URL}" ]; then
  echo "[entrypoint] Running reference catalogue seeds..."
  node --input-type=module -e "import('./dist/platform/setup/bootstrap-runner.js').then(m => m.runReferenceSeeds()).then(() => console.log('[entrypoint] Reference seeds done')).catch((err) => { console.error('[entrypoint] Reference seeds failed:', err); process.exit(1); });"
fi

exec node dist/server.js
