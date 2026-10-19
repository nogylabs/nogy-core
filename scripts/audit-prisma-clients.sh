#!/usr/bin/env bash
# NG-508 — fail if new PrismaClient() appears outside allow-list.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

ALLOW=(
  'src/platform/persistence/prisma.ts'
  'src/platform/setup/prisma-for-url.ts'
  'src/platform/persistence/migrations/migrate-screen-field-scheme.js'
)

FAIL=0
while IFS= read -r f; do
  [[ -z "$f" ]] && continue
  ok=0
  for a in "${ALLOW[@]}"; do
    if [[ "$f" == "$a" ]]; then
      ok=1
      break
    fi
  done
  if [[ "$ok" -eq 0 ]]; then
    echo "NG-508 audit: disallowed new PrismaClient() in $f"
    FAIL=1
  fi
done < <(rg -l 'new PrismaClient\(' --glob '*.ts' --glob '*.js' src 2>/dev/null || true)

if [[ "$FAIL" -ne 0 ]]; then
  echo "Allow-list: ${ALLOW[*]}"
  exit 1
fi

echo "NG-508 audit: PrismaClient allow-list OK"
