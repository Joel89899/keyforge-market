#!/usr/bin/env bash
# The full backend suite, integration tests included. Fails at once when TEST_DATABASE_URL is
# missing, and KEYFORGE_REQUIRE_TEST_DB=1 makes any database test fail rather than skip, so a
# green run always means the database tests ran.
#
#   TEST_DATABASE_URL='postgres://keyforge:keyforge_dev_only@127.0.0.1:55432/keyforge?sslmode=disable' scripts/test-backend.sh
set -euo pipefail

if [[ -z "${TEST_DATABASE_URL:-}" ]]; then
  echo "TEST_DATABASE_URL is not set. The full backend suite needs Postgres, for example:" >&2
  echo "  docker compose up -d --wait" >&2
  echo "  TEST_DATABASE_URL='postgres://keyforge:keyforge_dev_only@127.0.0.1:55432/keyforge?sslmode=disable' scripts/test-backend.sh" >&2
  exit 1
fi

cd "$(dirname "$0")/../backend"
go vet ./...
KEYFORGE_REQUIRE_TEST_DB=1 go test -count=1 "$@" ./...
