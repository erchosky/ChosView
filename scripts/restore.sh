#!/usr/bin/env bash
# Restores a backup produced by scripts/backup.sh into the running PostgreSQL container.
# Stops web and collector during the restore. The evidence ledger is verified afterwards from the UI (Análisis forense).
set -euo pipefail
cd "$(dirname "$0")/.."
file="${1:?usage: scripts/restore.sh <backup.dump>}"
[ -f "$file.sha256" ] && (sha256sum -c "$file.sha256" 2>/dev/null || shasum -a 256 -c "$file.sha256")
read -r -p "This replaces the current database contents. Type 'restore' to continue: " ok
[ "$ok" = "restore" ] || { echo "aborted"; exit 1; }
docker compose stop web collector
docker compose exec -T postgres pg_restore -U chosview -d chosview --clean --if-exists --no-owner < "$file"
docker compose start web collector
echo "✓ restored $file"
