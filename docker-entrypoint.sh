#!/bin/sh
set -e

CONFIG_ENV="${NOGIRA_CONFIG_DIR:-/data/config}/runtime.env"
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

exec node dist/server.js
