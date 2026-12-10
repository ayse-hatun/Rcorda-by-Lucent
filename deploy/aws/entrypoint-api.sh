#!/usr/bin/env sh
set -eu

if [ "${RUN_MIGRATIONS_ON_STARTUP:-true}" = "true" ]; then
    echo "[recorda-api] Running Alembic database migrations..."
    alembic upgrade head
fi

exec "$@"
