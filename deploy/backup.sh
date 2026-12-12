#!/bin/sh
# Writes a compressed copy of the database to /var/backups/chronoseal and keeps the last 14.
# deploy/setup.sh runs it every night. Copy the files off the server from time to time.
set -eu
cd "$(dirname "$0")"
dir=/var/backups/chronoseal
mkdir -p "$dir"
chmod 700 "$dir"
file="$dir/chronoseal-$(date -u +%Y%m%dT%H%M%SZ).sql.gz"
docker compose exec -T postgres pg_dump -U chronoseal -d chronoseal | gzip > "$file.part"
mv "$file.part" "$file"
ls -1t "$dir"/chronoseal-*.sql.gz | tail -n +15 | xargs -r rm --
