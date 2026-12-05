# Keyforge Market

A game-key marketplace built for the Eneba Software Engineer Intern assignment. Demo project: no real payments, not affiliated with Eneba.

Stack: React + TypeScript (Vite) frontend, Go REST API, PostgreSQL.

> Work in progress. Architecture, decisions and deployment notes are added stage by stage.

## Run locally

Requirements: Go 1.27+, Node 22+, Docker.

```bash
docker compose up -d --wait                      # Postgres on 127.0.0.1:55432
cd backend && set -a && . ../.env.example && set +a && go run ./cmd/server   # API on :8081
cd frontend && npm install && npm run dev        # app on http://localhost:5173 (proxies /api to :8081)
```

Health check: `curl localhost:8081/api/health`

## AI conversation record

`docs/ai-conversation.md` is generated from the Claude Code session logs, never written by hand:

```bash
node tools/export-transcript.mjs     # export, self-verify, scan for secrets (writes nothing on failure)
python3 tools/check-transcript.py    # independent completeness check
```

Only sessions listed in `docs/transcript-sessions.txt` are exported.
