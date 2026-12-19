#!/usr/bin/env bash
# Consistent logical backup of the ChosView database (custom format, compressed).
# Usage: scripts/backup.sh [output-dir]      Restore: scripts/restore.sh <file>
set -euo pipefail
cd "$(dirname "$0")/.."
out="${1:-backups}"
mkdir -p "$out"
file="$out/chosview_$(date -u +%Y%m%dT%H%M%SZ).dump"
docker compose exec -T postgres pg_dump -U chosview -d chosview --format=custom --compress=9 > "$file"
sha256sum "$file" 2>/dev/null > "$file.sha256" || shasum -a 256 "$file" > "$file.sha256"
echo "✓ $file ($(du -h "$file" | cut -f1))"
# Keep the 14 most recent backups.
ls -1t "$out"/chosview_*.dump 2>/dev/null | tail -n +15 | while read -r f; do rm -f "$f" "$f.sha256"; done
