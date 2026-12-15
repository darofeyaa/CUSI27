#!/usr/bin/env bash
set -euo pipefail

BACKUP_DIR="./backups"
DB_FILE="./smartschool.db"
TIMESTAMP=$(date +"%Y-%m-%d_%H-%M-%S")

mkdir -p "$BACKUP_DIR"

if [ -f "$DB_FILE" ]; then
  sqlite3 "$DB_FILE" ".backup '$BACKUP_DIR/smartschool_$TIMESTAMP.db'" 2>/dev/null || cp "$DB_FILE" "$BACKUP_DIR/smartschool_$TIMESTAMP.db"
  find "$BACKUP_DIR" -name "smartschool_*.db" -mtime +30 -delete
  echo "Backup completed: $BACKUP_DIR/smartschool_$TIMESTAMP.db"
else
  echo "Database file not found: $DB_FILE"
  exit 1
fi
