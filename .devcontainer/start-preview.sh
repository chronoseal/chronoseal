#!/usr/bin/env bash
# Starts the website with sample data. Runs every time the codespace starts.
# The site and its sample data share one address: /v1 is passed to the sample server.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ -n "${CODESPACE_NAME:-}" && -n "${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-}" ]]; then
  SITE="https://${CODESPACE_NAME}-3000.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
else
  SITE="http://localhost:3000"
fi
export NEXT_PUBLIC_API_URL="${SITE}/v1"
export NEXT_PUBLIC_APP_URL="${SITE}"
export SAMPLE_API="http://127.0.0.1:4000"
# Server-side rendering reads the sample data directly, not through the forwarded address.
export API_INTERNAL_URL="http://127.0.0.1:4000/v1"

LOGS=/tmp/chronoseal-preview
mkdir -p "$LOGS"
pkill -f "apps/web/preview/sample-api.mjs" 2>/dev/null || true
pkill -f "next start" 2>/dev/null || true

nohup node apps/web/preview/sample-api.mjs >"$LOGS/sample-api.log" 2>&1 &
(
  cd apps/web
  pnpm build >"$LOGS/build.log" 2>&1 && pnpm start -p 3000 >"$LOGS/web.log" 2>&1
) &
disown -a
echo "Building the website with sample data. It opens on port 3000 in about two minutes."
echo "Progress: tail -f $LOGS/build.log"
