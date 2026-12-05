# Keyforge Market

A game-key marketplace built for the Eneba Software Engineer Intern assignment. Demo project: no real payments, not affiliated with Eneba.

Stack: React + TypeScript (Vite) frontend, Go REST API, PostgreSQL.

> Work in progress. Architecture, decisions and deployment notes are added stage by stage.

Catalog data: game titles, developers and release dates are real; list prices are approximate and for demonstration only; sellers and key codes are fictional. No game artwork is used.

## Run locally

Requirements: Go 1.27+, Node 22+, Docker.

```bash
docker compose up -d --wait                      # Postgres on 127.0.0.1:55432
cp .env.example .env                             # then set KEY_ENCRYPTION_KEY=$(openssl rand -base64 32)
cd backend && set -a && . ../.env && set +a
go run ./cmd/seed                                # migrate + demo catalog (-reset wipes ALL data first)
go run ./cmd/server                              # API on :8081 (also applies pending migrations at startup)
cd ../frontend && npm install && npm run dev     # app on http://localhost:5173 (proxies /api to :8081)
```

Backend tests (each database test gets its own throwaway database):

```bash
cd backend && TEST_DATABASE_URL='postgres://keyforge:keyforge_dev_only@127.0.0.1:55432/keyforge?sslmode=disable' go test ./...
```

Health check: `curl localhost:8081/api/health`

## AI conversation record

`docs/ai-conversation.md` is generated from the Claude Code session logs, never written by hand:

```bash
node tools/export-transcript.mjs     # export, self-verify, scan for secrets (writes nothing on failure)
python3 tools/check-transcript.py    # independent completeness check
```

Only sessions listed in `docs/transcript-sessions.txt` are exported.
