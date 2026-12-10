#!/usr/bin/env bash
# =============================================================================
# Deploy / Update Recorda on AWS EC2 using docker-compose.aws.yml
# Usage:
#   bash deploy/aws/deploy.sh
#   bash deploy/aws/deploy.sh --profile local-db
# =============================================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

if [ ! -f ".env.aws" ]; then
    echo "ERROR: .env.aws not found."
    echo "Run: cp .env.aws.example .env.aws && nano .env.aws"
    exit 1
fi

set -a
# shellcheck disable=SC1091
source .env.aws
set +a

missing=0
for var in DATABASE_URL JWT_SECRET ADMIN_EMAIL ADMIN_PASSWORD; do
    if [ -z "${!var:-}" ]; then
        echo "ERROR: $var is empty in .env.aws"
        missing=1
    fi
done
if [ "$missing" -eq 1 ]; then
    exit 1
fi

echo "[recorda] Building and starting containers..."
docker compose -f docker-compose.aws.yml "$@" up -d --build --remove-orphans

echo "[recorda] Waiting for API health check..."
for i in $(seq 1 30); do
    if docker exec recorda-api curl -fsS http://127.0.0.1:8000/health >/dev/null 2>&1; then
        echo "[recorda] API is healthy!"
        break
    fi
    if [ "$i" -eq 30 ]; then
        echo "[recorda] WARNING: API did not report healthy within 60s. Check logs:"
        echo "  docker compose -f docker-compose.aws.yml logs --tail=50 api"
        exit 1
    fi
    sleep 2
done

echo ""
echo "[recorda] Deployment status:"
docker compose -f docker-compose.aws.yml ps
