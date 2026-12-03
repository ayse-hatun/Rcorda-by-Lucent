import os
import time
from typing import Generator, Optional

from sqlalchemy import create_engine
from sqlalchemy.engine import Engine
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from apps.api.config import load_settings


class Base(DeclarativeBase):
    """Base class for all SQLAlchemy ORM models."""
    pass


_engine: Optional[Engine] = None
_session_factory: Optional[sessionmaker[Session]] = None

_MAX_RETRIES = 5
_BACKOFF = 2.0  # seconds (multiplied by attempt number)


def _make_engine(url: str) -> Engine:
    """Create a SQLAlchemy engine for the given URL."""
    c_args = {"prepare_threshold": None} if ("psycopg" in url or url.startswith("postgresql://")) else {}
    pool_size = int(os.getenv("DB_POOL_SIZE", "10"))
    max_overflow = int(os.getenv("DB_MAX_OVERFLOW", "10"))
    return create_engine(
        url,
        pool_pre_ping=True,
        pool_recycle=300,
        pool_size=pool_size,
        max_overflow=max_overflow,
        pool_timeout=30,
        connect_args=c_args,
    )


def get_engine(database_url: Optional[str] = None) -> Engine:
    """
    Get or create the shared SQLAlchemy engine.

    If `database_url` is provided, creates and returns a new engine for that URL.
    Otherwise uses the DATABASE_URL from application configuration.

    Both paths retry up to _MAX_RETRIES times on OperationalError (e.g. DNS failures).
    """
    global _engine

    if database_url:
        # Explicit URL — create a fresh engine with retry
        for attempt in range(1, _MAX_RETRIES + 1):
            try:
                return _make_engine(database_url)
            except OperationalError as exc:
                if attempt == _MAX_RETRIES:
                    raise
                print(f"[DB] Engine creation failed (attempt {attempt}/{_MAX_RETRIES}): {exc}")
                time.sleep(_BACKOFF * attempt)

    # Default — use cached engine or create one with retry
    if _engine is None:
        url = load_settings().require_postgres_url()
        for attempt in range(1, _MAX_RETRIES + 1):
            try:
                _engine = _make_engine(url)
                break
            except OperationalError as exc:
                if attempt == _MAX_RETRIES:
                    raise
                print(f"[DB] Engine creation failed (attempt {attempt}/{_MAX_RETRIES}): {exc}")
                time.sleep(_BACKOFF * attempt)
    return _engine


def get_session_factory(engine: Optional[Engine] = None) -> sessionmaker[Session]:
    """Get or create the sessionmaker factory bound to the engine."""
    global _session_factory
    if engine is not None:
        return sessionmaker(autocommit=False, autoflush=False, bind=engine)

    if _session_factory is None:
        eng = get_engine()
        _session_factory = sessionmaker(autocommit=False, autoflush=False, bind=eng)
    return _session_factory


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency for yielding database sessions."""
    factory = get_session_factory()
    session = factory()
    try:
        yield session
    finally:
        session.close()


def reset_engine() -> None:
    """Dispose current engine and reset cached engine/session_factory (useful in tests)."""
    global _engine, _session_factory
    if _engine is not None:
        _engine.dispose()
    _engine = None
    _session_factory = None
