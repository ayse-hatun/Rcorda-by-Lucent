"""Redis-backed application cache for Recorda.

Usage
-----
from apps.api.cache import cached, invalidate_prefix, get_cache

# Cache the return value of any function for `ttl` seconds.
@cached("dashboard:metrics", ttl=30)
def get_dashboard_metrics(db):
    ...

# Programmatically delete cache keys that start with a prefix
# (call this after mutations so stale counts don't linger).
invalidate_prefix("dashboard:")

Design
------
- If Redis is not configured or is unreachable the cache is silently bypassed
  and every call goes straight to the database.  The application stays fully
  functional without Redis.
- Keys are JSON-serialised; Decimal values are converted to strings first.
- TTL defaults come from settings.cache_ttl_seconds (default 30 s).
- A short in-process fallback dict is used when Redis is unavailable so that
  burst traffic doesn't hammer Supabase while Redis is restarting.
"""

from __future__ import annotations

import functools
import json
import logging
import time
from decimal import Decimal
from typing import Any, Callable, Optional

from apps.api.config import load_settings

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Redis client - module-level singleton, lazy-initialised
# ---------------------------------------------------------------------------

_redis_client: Any = None   # redis.Redis | None
_redis_ok: bool = False      # True once a successful PING is confirmed
_last_check: float = 0.0     # epoch seconds of last connectivity check
_CHECK_INTERVAL = 10         # re-try Redis every 10 s after a failure


def _cache_enabled() -> bool:
    return load_settings().cache_enabled


def _get_redis():
    """Return the Redis client, (re)connecting as needed.  Returns None if unavailable."""
    global _redis_client, _redis_ok, _last_check

    settings = load_settings()
    if not settings.redis_url:
        return None

    now = time.monotonic()
    if _redis_client is not None and _redis_ok:
        return _redis_client

    # Back-off: don't hammer a down Redis
    if not _redis_ok and (now - _last_check) < _CHECK_INTERVAL:
        return None

    _last_check = now
    try:
        import redis as _redis_lib

        # Redis 3.x (Windows port) doesn't support HELLO (RESP3).
        # Build the client directly instead of from_url so we can pin protocol=2.
        from urllib.parse import urlparse
        parsed = urlparse(settings.redis_url)
        client = _redis_lib.Redis(
            host=parsed.hostname or "localhost",
            port=parsed.port or 6379,
            db=int((parsed.path or "/0").lstrip("/") or 0),
            password=parsed.password or None,
            socket_connect_timeout=1,
            socket_timeout=1,
            decode_responses=True,
            protocol=2,   # Force RESP2 - avoids HELLO command unsupported on Redis 3.x
        )
        client.ping()
        _redis_client = client
        _redis_ok = True
        logger.info("Redis cache connected: %s", settings.redis_url)
        return _redis_client
    except Exception as exc:
        _redis_ok = False
        logger.warning("Redis unavailable - falling back to no-cache mode: %s", exc)
        return None


# ---------------------------------------------------------------------------
# In-process fallback cache (single process only, no TTL enforcement beyond
# a simple timestamp check)
# ---------------------------------------------------------------------------

_local_cache: dict[str, tuple[Any, float]] = {}  # key -> (value, expires_at)


def _local_get(key: str) -> Any:
    entry = _local_cache.get(key)
    if entry is None:
        return None
    value, expires_at = entry
    if time.monotonic() > expires_at:
        del _local_cache[key]
        return None
    return value


def _local_set(key: str, value: Any, ttl: int) -> None:
    # Keep the in-process cache bounded at 256 entries to avoid memory leaks
    if len(_local_cache) >= 256:
        oldest = min(_local_cache, key=lambda k: _local_cache[k][1])
        del _local_cache[oldest]
    _local_cache[key] = (value, time.monotonic() + ttl)


def _local_invalidate_prefix(prefix: str) -> None:
    keys = [k for k in _local_cache if k.startswith(prefix)]
    for k in keys:
        del _local_cache[k]


# ---------------------------------------------------------------------------
# JSON serialiser that handles Decimal
# ---------------------------------------------------------------------------

def _serialise(value: Any) -> str:
    def default(obj: Any) -> Any:
        if isinstance(obj, Decimal):
            return str(obj)
        raise TypeError(f"Object of type {type(obj)} is not JSON serialisable")

    return json.dumps(value, default=default)


def _deserialise(raw: str) -> Any:
    return json.loads(raw)


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def get_cache(key: str) -> Optional[Any]:
    """Return the cached value for *key*, or None on a miss."""
    if not _cache_enabled():
        return None
    r = _get_redis()
    if r is not None:
        try:
            raw = r.get(key)
            if raw is not None:
                return _deserialise(raw)
        except Exception as exc:
            logger.debug("Redis GET failed for %s: %s", key, exc)
    # Fallback to in-process
    return _local_get(key)


def set_cache(key: str, value: Any, ttl: Optional[int] = None) -> None:
    """Store *value* under *key* with an optional TTL (seconds)."""
    if not _cache_enabled():
        return
    settings = load_settings()
    effective_ttl = ttl if ttl is not None else settings.cache_ttl_seconds
    raw = _serialise(value)
    r = _get_redis()
    if r is not None:
        try:
            r.set(key, raw, ex=effective_ttl)
            return
        except Exception as exc:
            logger.debug("Redis SET failed for %s: %s", key, exc)
    # Fallback to in-process
    _local_set(key, value, effective_ttl)


def invalidate_prefix(prefix: str) -> None:
    """Delete all cache keys that begin with *prefix*.

    Use after mutations so stale dashboard counts are evicted.
    """
    if not _cache_enabled():
        _local_invalidate_prefix(prefix)
        return
    r = _get_redis()
    if r is not None:
        try:
            cursor = 0
            while True:
                cursor, keys = r.scan(cursor, match=f"{prefix}*", count=200)
                if keys:
                    r.delete(*keys)
                if cursor == 0:
                    break
        except Exception as exc:
            logger.debug("Redis SCAN/DEL failed for prefix %s: %s", prefix, exc)
    _local_invalidate_prefix(prefix)


def invalidate_key(key: str) -> None:
    """Delete a single cache key."""
    if not _cache_enabled():
        _local_cache.pop(key, None)
        return
    r = _get_redis()
    if r is not None:
        try:
            r.delete(key)
        except Exception as exc:
            logger.debug("Redis DEL failed for %s: %s", key, exc)
    _local_cache.pop(key, None)


def cached(key: str, ttl: Optional[int] = None) -> Callable:
    """Decorator: cache the return value of a function.

    The key may contain ``{arg_name}`` placeholders that are filled from the
    decorated function's keyword arguments.

        @cached("supplier:{supplier_id}", ttl=60)
        def get_supplier(supplier_id: str, db: Session): ...
    """
    def decorator(fn: Callable) -> Callable:
        @functools.wraps(fn)
        def wrapper(*args, **kwargs):
            # Build the actual cache key (fill in placeholders)
            try:
                resolved_key = key.format(**kwargs)
            except KeyError:
                resolved_key = key

            hit = get_cache(resolved_key)
            if hit is not None:
                return hit

            result = fn(*args, **kwargs)
            if result is not None:
                set_cache(resolved_key, result, ttl)
            return result

        return wrapper
    return decorator
