# Keyforge Market: one image with the Go API and the built React app (decision 2).
#
#   docker build -t keyforge .
#   docker run --rm -p 8080:8080 -e DATABASE_URL=... -e KEY_ENCRYPTION_KEY=... \
#     -e APP_ORIGIN=http://localhost:8080 keyforge
#
# Settings come from the environment at run time (README, Deployment); none are baked in.

# 1. Frontend: type-check and build the static app into /src/frontend/dist.
FROM node:24-alpine AS frontend
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# 2. Backend: static binaries (no C toolchain needed at run time). Migrations are embedded.
FROM golang:1.27-alpine AS backend
# Optional, e.g. --build-arg GOFLAGS=-p=4 to limit build parallelism on a small machine.
ARG GOFLAGS=""
ENV CGO_ENABLED=0 GOFLAGS=${GOFLAGS}
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN go build -trimpath -ldflags="-s -w" -o /out/server ./cmd/server \
 && go build -trimpath -ldflags="-s -w" -o /out/seed ./cmd/seed

# 3. Runtime: no shell, no package manager, runs as an unprivileged user.
FROM gcr.io/distroless/static-debian12:nonroot
WORKDIR /app
COPY --from=backend /out/server /out/seed /app/
COPY --from=frontend /src/frontend/dist /app/dist
ENV STATIC_DIR=/app/dist PORT=8080
EXPOSE 8080
USER nonroot:nonroot
ENTRYPOINT ["/app/server"]
