#!/usr/bin/env bash
# Installs dependencies and builds what the website needs. Runs once when the codespace is created.
set -euo pipefail
corepack enable
pnpm install --frozen-lockfile
pnpm turbo run build --filter="@chronoseal/web^..."
