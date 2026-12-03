"""Redis-backed background task queue with an in-process fallback contract."""

from __future__ import annotations

import json
import logging
import time
from typing import Any, Dict, Optional

from apps.api.cache import _get_redis
from apps.api.config import load_settings

logger = logging.getLogger(__name__)

QUEUE_NAME = "recorda:tasks"
WORKER_HEARTBEAT_KEY = "recorda:worker:heartbeat"
WORKER_HEARTBEAT_TTL_SECONDS = 60


def worker_is_alive() -> bool:
    redis = _get_redis()
    if redis is None:
        return False
    try:
        return bool(redis.exists(WORKER_HEARTBEAT_KEY))
    except Exception:
        return False


def enqueue_task(task_type: str, payload: Dict[str, Any]) -> bool:
    """Enqueue a task when a worker is available.

    Returns False when the caller should process the task inline. This happens
    for explicit inline mode, when Redis is unavailable, or in auto mode when
    no worker heartbeat is present.
    """
    mode = load_settings().background_task_mode
    if mode == "inline":
        return False

    redis = _get_redis()
    if redis is None:
        logger.warning("Redis unavailable; running %s inline", task_type)
        return False

    if mode == "auto":
        try:
            if not redis.exists(WORKER_HEARTBEAT_KEY):
                logger.warning(
                    "No worker heartbeat; running %s inline", task_type
                )
                return False
        except Exception as exc:
            logger.warning("Worker heartbeat check failed: %s", exc)
            return False

    job = {"type": task_type, "payload": payload, "queued_at": time.time()}
    try:
        redis.rpush(QUEUE_NAME, json.dumps(job))
    except Exception as exc:
        logger.warning("Failed to enqueue %s: %s", task_type, exc)
        return False
    return True


def dequeue_task() -> Optional[Dict[str, Any]]:
    """Pop one queued task without blocking, or return None when empty."""
    redis = _get_redis()
    if redis is None:
        return None
    try:
        raw = redis.lpop(QUEUE_NAME)
    except Exception as exc:
        logger.warning("Failed to dequeue task: %s", exc)
        return None
    if raw is None:
        return None
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8")
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        logger.warning("Discarding malformed task payload")
        return None
    if not isinstance(data, dict):
        logger.warning("Discarding malformed task payload")
        return None
    return data


def record_worker_heartbeat(ttl: int = WORKER_HEARTBEAT_TTL_SECONDS) -> bool:
    redis = _get_redis()
    if redis is None:
        return False
    try:
        redis.set(WORKER_HEARTBEAT_KEY, str(int(time.time())), ex=ttl)
    except Exception as exc:
        logger.warning("Failed to record worker heartbeat: %s", exc)
        return False
    return True


def clear_worker_heartbeat() -> None:
    redis = _get_redis()
    if redis is None:
        return
    try:
        redis.delete(WORKER_HEARTBEAT_KEY)
    except Exception:
        pass
