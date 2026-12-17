#!/bin/sh
# Builds and (re)starts everything from the checked-out code. Run it after setup and after every
# update. Builds one image at a time so a small server has enough memory.
set -eu
cd "$(dirname "$0")"
[ -f .env ] || { echo "deploy/.env is missing: run deploy/init-env.sh first"; exit 1; }
if grep -q '^DOMAIN=$' .env; then echo "Set DOMAIN in deploy/.env first"; exit 1; fi
git -C .. pull --ff-only
docker compose build migrate
if docker compose config --services | grep -qx web; then docker compose build web; fi
docker compose up -d --remove-orphans
docker image prune -f >/dev/null
docker compose ps
