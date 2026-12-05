#!/usr/bin/env bash
# Starts an isolated API for the end-to-end tests: its own database (keyforge_e2e, reset and
# seeded on every run), port 8091, and a throwaway key-encryption key. Your dev data is untouched.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root"
export PATH="$HOME/.local/go/bin:$PATH"

exists=$(docker compose exec -T db psql -U keyforge -d keyforge -tAc "SELECT 1 FROM pg_database WHERE datname = 'keyforge_e2e'")
if [ "$exists" != "1" ]; then
  docker compose exec -T db psql -U keyforge -d keyforge -qc "CREATE DATABASE keyforge_e2e"
fi

export DATABASE_URL='postgres://keyforge:keyforge_dev_only@127.0.0.1:55432/keyforge_e2e?sslmode=disable'
export KEY_ENCRYPTION_KEY="$(openssl rand -base64 32)"
export PORT=8091
# Loopback only: this server trusts X-Forwarded-For (below), so nothing else on the network may
# reach it.
export HOST=127.0.0.1
export APP_ORIGIN='http://localhost:5174'
# Each e2e browser context sends its own X-Forwarded-For (see e2e/helpers.ts), so the per-IP
# sign-up limit of 10 an hour applies per simulated visitor, not to the whole suite. Only for this
# throwaway test server: anywhere else it would let callers choose their own IP.
export TRUST_PROXY=true

cd backend
mkdir -p bin
go build -o bin/e2e-seed ./cmd/seed
go build -o bin/e2e-server ./cmd/server
./bin/e2e-seed -reset >/dev/null
exec ./bin/e2e-server
