# Keyforge Market

A game-key marketplace built for the Eneba Software Engineer Intern assignment. Demo project: no real payments, not affiliated with Eneba.

Stack: React + TypeScript (Vite) frontend, Go REST API, PostgreSQL.

> Work in progress. Architecture, decisions and deployment notes are added stage by stage.

**Demo data.** Game titles and developers are real. Release dates were entered from memory and not checked against a source. List prices are approximate. Region assignments, sales figures, sellers, offers, prices and key codes are invented. No game artwork is used; covers are generated with CSS.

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

## API (so far)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/products` | Store listing. `q`, `platform` (repeatable), `region` (repeatable), `price_min`/`price_max` (cents), `in_stock=true`, `sort` (`relevance`, `popular`, `price_asc`, `price_desc`, `discount`, `newest`), `page`, `page_size` (max 48) |
| GET | `/api/products/{slug}` | Product details, offers (cheapest in-stock first), other editions |
| GET | `/api/search/suggest?q=` | Up to 6 matches for the header search |
| GET | `/api/catalog/filters` | Platforms, regions, price range and sorts for the store page |
| GET | `/api/home` | Homepage layout: enabled sections in order |
| GET | `/api/home/sections/{id}` | One section's content |

Errors use `{"error": {"code", "message", "fields"}}`. Design decisions are in [docs/decisions.md](docs/decisions.md).

## AI conversation record

`docs/ai-conversation.md` is generated from the Claude Code session logs, never written by hand:

```bash
node tools/export-transcript.mjs     # export, self-verify, scan for secrets (writes nothing on failure)
python3 tools/check-transcript.py    # independent completeness check
```

Only sessions listed in `docs/transcript-sessions.txt` are exported.
