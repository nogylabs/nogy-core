#!/usr/bin/env bash
# NG-508: fail when a PrismaClient is constructed outside the shared persistence/setup entry points.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
allowed=(
  "src/platform/persistence/prisma.ts"
  "src/platform/setup/prisma-for-url.ts"
)

violations=()
while IFS= read -r file; do
  relative="${file#"$root"/}"
  allowed_file=0
  for candidate in "${allowed[@]}"; do
    if [[ "$relative" == "$candidate" ]]; then
      allowed_file=1
      break
    fi
  done
  if [[ "$allowed_file" -eq 0 ]]; then
    violations+=("$relative")
  fi
done < <(grep -RIl --include='*.ts' --exclude-dir=node_modules --exclude-dir=dist 'new PrismaClient(' "$root/src" || true)

if [[ "${#violations[@]}" -gt 0 ]]; then
  echo "Stray PrismaClient construction:"
  printf '  %s\n' "${violations[@]}"
  exit 1
fi

echo "PrismaClient audit passed"
