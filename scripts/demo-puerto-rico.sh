#!/usr/bin/env bash
# CERNIQ — Puerto Rico cooperative demo launcher.
#
# Default (no args): print the pooled-billing quote for the PR federation.
#   Runs anywhere — no Docker, no database, no API. This is the instant demo.
#
#   bash scripts/demo-puerto-rico.sh
#
# Full (--full): bring the local stack up, seed keys, start the API, and run
#   the live verify + audit scenario end-to-end.
#
#   bash scripts/demo-puerto-rico.sh --full
#
# Env:
#   API_URL   default http://localhost:3000  (health target for --full)
#
# The quote reuses the TESTED economics in apps/api/src/modules/billing/coop.ts
# (ADR-0015). The scenario uses @cerniq/sdk against a running CERNIQ.
set -euo pipefail

cd "$(dirname "$0")/.."   # repo root
API_URL="${API_URL:-http://localhost:3000}"
COMPOSE="infra/dev/docker-compose.dev.yml"
ENVFILE="infra/dev/.env"

blue()  { printf '\033[36m%s\033[0m\n' "$1"; }
green() { printf '\033[32m%s\033[0m\n' "$1"; }
dim()   { printf '\033[2m%s\033[0m\n' "$1"; }
rule()  { printf '%s\n' "────────────────────────────────────────────────────────────────────"; }

run_quote() {
  blue "▸ Pooled-billing quote — Federación de Cooperativas de Puerto Rico"
  pnpm --filter @cerniq/api run --silent coop:quote -- --preset puerto-rico
}

next_steps() {
  rule
  green "The number above needs no infrastructure — that is the instant demo."
  cat <<'EOF'

  To run the LIVE verify + audit scenario against a real CERNIQ:

    bash scripts/demo-puerto-rico.sh --full

  Or step by step (see docs/demos/PUERTO_RICO.md):
    1. docker compose -f infra/dev/docker-compose.dev.yml --env-file infra/dev/.env up -d --build
    2. pnpm --filter @cerniq/api prisma:deploy
    3. pnpm --filter @cerniq/scripts seed:demo        # copy the printed cerniq_sk_… keys
    4. pnpm --filter @cerniq/api dev                  # API on :3000
    5. CERNIQ_API_KEY=cerniq_sk_… \
         pnpm exec tsx examples/coop-puerto-rico/src/scenario.ts

  Access + first verify:  docs/ACCESS.md
EOF
}

full_bringup() {
  command -v docker >/dev/null 2>&1 || { echo "docker is required for --full"; exit 2; }
  blue "▸ Bringing up Postgres + Redis"
  docker compose -f "$COMPOSE" --env-file "$ENVFILE" up -d --build

  blue "▸ Applying migrations"
  pnpm --filter @cerniq/api prisma:deploy

  blue "▸ Seeding demo principals + keys"
  pnpm --filter @cerniq/scripts run seed:demo

  blue "▸ Starting the API (background) — waiting for /v1/health/ready"
  pnpm --filter @cerniq/api dev >/tmp/cerniq-demo-api.log 2>&1 &
  local api_pid=$!
  trap 'kill "$api_pid" 2>/dev/null || true' EXIT
  for _ in $(seq 1 60); do
    if curl -fsS "${API_URL}/v1/health/ready" >/dev/null 2>&1; then break; fi
    sleep 1
  done
  curl -fsS "${API_URL}/v1/health/ready" >/dev/null 2>&1 || {
    echo "API did not become ready — see /tmp/cerniq-demo-api.log"; exit 1;
  }
  green "API ready."

  rule
  green "Now run the live scenario with a key printed by the seed step:"
  echo "  CERNIQ_API_KEY=cerniq_sk_… CERNIQ_API_BASE=${API_URL} \\"
  echo "    pnpm exec tsx examples/coop-puerto-rico/src/scenario.ts"
  echo
  dim "API is running (pid ${api_pid}); press Ctrl-C to stop it when done."
  wait "$api_pid"
}

echo
green "CERNIQ · Puerto Rico cooperative demo"
dim "cooperativas de ahorro y crédito · one shared CERNIQ · COSSEC-supervised"
echo

case "${1:-}" in
  --full) full_bringup ;;
  --quote-only|"") run_quote; next_steps ;;
  -h|--help) sed -n '2,20p' "$0" ;;
  *) echo "unknown arg: $1 (use --full, --quote-only, or no args)"; exit 2 ;;
esac
