"""Standalone Redis worker for Recorda document processing tasks."""

from __future__ import annotations

import argparse
import logging
import signal
import threading
import time
import uuid
from typing import Any, Dict, Optional

from apps.api.queue import (
    clear_worker_heartbeat,
    dequeue_task,
    record_worker_heartbeat,
)
from apps.api.services.document_processing_service import process_document

logger = logging.getLogger(__name__)

PROCESS_DOCUMENT_TASK = "process_document"


def handle_task(task: Dict[str, Any]) -> bool:
    task_type = task.get("type")
    payload = task.get("payload") or {}
    if task_type != PROCESS_DOCUMENT_TASK:
        logger.error("Unknown task type: %s", task_type)
        return False

    try:
        document_id = uuid.UUID(str(payload["document_id"]))
    except (KeyError, TypeError, ValueError):
        logger.error("Task is missing a valid document_id: %s", payload)
        return False

    logger.info("Processing document %s", document_id)
    return process_document(document_id)


def run_worker(poll_interval: float = 1.0, once: bool = False) -> None:
    stop_event = threading.Event()
    heartbeat_stop = threading.Event()

    def heartbeat_loop() -> None:
        record_worker_heartbeat()
        while not heartbeat_stop.wait(10):
            record_worker_heartbeat()

    def stop_handler(signum, frame) -> None:
        logger.info("Worker stopping (signal %s)", signum)
        stop_event.set()

    signal.signal(signal.SIGINT, stop_handler)
    signal.signal(signal.SIGTERM, stop_handler)

    heartbeat_thread: Optional[threading.Thread] = None
    if not once:
        heartbeat_thread = threading.Thread(
            target=heartbeat_loop, name="recorda-worker-heartbeat", daemon=True
        )
        heartbeat_thread.start()
    else:
        record_worker_heartbeat()

    logger.info("Worker started (queue=recorda:tasks, poll=%.1fs)", poll_interval)
    try:
        while not stop_event.is_set():
            task = dequeue_task()
            if task is None:
                if once:
                    break
                time.sleep(poll_interval)
                continue
            handle_task(task)
    finally:
        heartbeat_stop.set()
        if heartbeat_thread is not None:
            heartbeat_thread.join(timeout=2)
        clear_worker_heartbeat()
        logger.info("Worker stopped")


def main() -> None:
    parser = argparse.ArgumentParser(description="Recorda document processing worker")
    parser.add_argument(
        "--once",
        action="store_true",
        help="Process at most one queued task, then exit.",
    )
    parser.add_argument(
        "--poll-interval",
        type=float,
        default=1.0,
        help="Seconds to sleep when the queue is empty (default: 1.0).",
    )
    parser.add_argument(
        "--log-level",
        default="INFO",
        choices=["DEBUG", "INFO", "WARNING", "ERROR"],
    )
    args = parser.parse_args()
    logging.basicConfig(
        level=getattr(logging, args.log_level),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    run_worker(poll_interval=args.poll_interval, once=args.once)


if __name__ == "__main__":
    main()
