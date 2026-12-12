#!/bin/sh
# Creates deploy/.env from deploy/.env.example and fills every empty random key.
# Safe to run again: existing values are never changed.
set -eu
cd "$(dirname "$0")"
umask 077
[ -f .env ] || cp .env.example .env
for name in POSTGRES_PASSWORD SESSION_PEPPER IP_HASH_KEY WEBHOOK_SECRET_KEK; do
  if grep -q "^$name=$" .env; then
    sed -i "s/^$name=$/$name=$(openssl rand -hex 32)/" .env
  fi
done
chmod 600 .env
if grep -q '^DOMAIN=$' .env; then
  echo "deploy/.env is ready. Set DOMAIN in it (for example: nano deploy/.env), then run deploy/update.sh."
else
  echo "deploy/.env is ready."
fi
