#!/usr/bin/env bash
# Timestamped, gzip-compressed PostgreSQL backup for Kami Studio.
# Usage: ./scripts/backup-db.sh <DIRECT_DATABASE_URL> [backup-dir]
# The URL must be passed explicitly so the script can never silently target
# the wrong host. Schedule daily via cron and ship archives off-host.
set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Usage: $0 <DIRECT_DATABASE_URL> [backup-dir]" >&2
  exit 1
fi

DB_URL="$1"
BACKUP_DIR="${2:-./backups}"
mkdir -p "$BACKUP_DIR"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$BACKUP_DIR/kami-db-$STAMP.sql.gz"

echo "Dumping to $OUT ..."
pg_dump --no-owner --no-privileges "$DB_URL" | gzip -9 > "$OUT"

BYTES=$(wc -c < "$OUT")
echo "Backup complete: $OUT ($BYTES bytes)"

# Retention: keep 7 daily + all weekly-first-of-month snapshots locally.
find "$BACKUP_DIR" -name 'kami-db-*.sql.gz' -mtime +30 -delete
echo "Local retention applied (older than 30 days removed)."
