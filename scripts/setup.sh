#!/usr/bin/env bash
# ChosView installer for macOS / Linux. Idempotent.
set -euo pipefail
cd "$(dirname "$0")/.."

need() { command -v "$1" >/dev/null 2>&1 || { echo "✗ Missing $1. $2"; exit 1; }; }
need node "Install Node.js 22.12+ (https://nodejs.org)."
need pnpm "Install with: npm install -g pnpm@12"
need uv "Install with: curl -LsSf https://astral.sh/uv/install.sh | sh"
need docker "Install Docker (or provide your own PostgreSQL 15+ and edit DATABASE_URL)."

node -e 'const [a,b]=process.versions.node.split(".").map(Number); if(a<22||(a===22&&b<12)){console.error("Node 22.12+ required");process.exit(1)}'

if [ ! -f .env ]; then
  cp .env.example .env
  pw=$(openssl rand -hex 16)
  salt=$(openssl rand -hex 32)
  admin=$(openssl rand -base64 18 | tr -d '/+=')
  engine=$(openssl rand -hex 24)
  sed -i.bak -e "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$pw/" \
    -e "s#^DATABASE_URL=.*#DATABASE_URL=postgres://chosview:$pw@localhost:5432/chosview#" \
    -e "s/^CHOSVIEW_HASH_SALT=.*/CHOSVIEW_HASH_SALT=$salt/" \
    -e "s/^CHOSVIEW_ADMIN_PASSWORD=.*/CHOSVIEW_ADMIN_PASSWORD=$admin/" \
    -e "s/^FORENSIC_ENGINE_TOKEN=.*/FORENSIC_ENGINE_TOKEN=$engine/" .env && rm -f .env.bak
  chmod 600 .env
  echo "✓ Created .env with random secrets. Operator password: $admin (change it in .env if you prefer)."
fi

pnpm install --frozen-lockfile
(cd services/forensic-engine && uv sync --frozen)
docker compose up -d postgres
echo "… waiting for PostgreSQL"
for i in $(seq 1 30); do docker compose exec -T postgres pg_isready -U chosview >/dev/null 2>&1 && break; sleep 1; done
set -a; . ./.env; set +a
pnpm db:migrate
echo
echo "✓ Ready. Add Twitch/Kick credentials to .env (see docs/credentials.md), then run: pnpm dev"
echo "  No credentials yet? Try the simulated demo: pnpm dev -- --sim"
