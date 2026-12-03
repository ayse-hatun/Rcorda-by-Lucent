"""Complete System Reset Script

Truncates all PostgreSQL tables (preserving alembic_version),
re-bootstraps the admin user from environment variables,
purges all local document storage files,
and flushes Redis cache and queues.
"""
import sys
import shutil
from pathlib import Path

# Ensure repo root is on sys.path
REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT))

from sqlalchemy import text, inspect
from apps.api.database import get_engine, get_session_factory
from apps.api.auth.service import bootstrap_admin
from apps.api.cache import _get_redis
from apps.api.config import load_settings

def run_reset():
    print("1. Connecting to PostgreSQL and inspecting tables...")
    engine = get_engine()
    insp = inspect(engine)
    all_tables = insp.get_table_names()

    # Exclude alembic_version to keep schema migration tracking intact
    tables_to_truncate = [t for t in all_tables if t != 'alembic_version']

    print(f"   Found {len(tables_to_truncate)} tables to truncate.")
    with engine.begin() as conn:
        tables_str = ', '.join([f'"{t}"' for t in tables_to_truncate])
        conn.execute(text(f"TRUNCATE TABLE {tables_str} RESTART IDENTITY CASCADE;"))
    print("   All database tables cleared.")

    print("\n2. Re-bootstrapping clean Admin account...")
    session = get_session_factory()()
    try:
        admin, created = bootstrap_admin(session)
        if admin:
            print(f"   Admin recreated: {admin.email} (Role: {admin.role})")
    finally:
        session.close()

    print("\n3. Clearing local storage files...")
    settings = load_settings()
    storage_path = Path(settings.storage_dir)
    purged_count = 0
    if storage_path.exists():
        for item in storage_path.iterdir():
            if item.is_dir():
                shutil.rmtree(item)
                purged_count += 1
            else:
                item.unlink()
                purged_count += 1
        print(f"   Purged {purged_count} items from: {storage_path}")
    else:
        storage_path.mkdir(parents=True, exist_ok=True)
        print(f"   Storage path created: {storage_path}")

    # Ensure documents subdirectory exists
    (storage_path / "documents").mkdir(parents=True, exist_ok=True)

    print("\n4. Flushing Redis cache & task queues...")
    r = _get_redis()
    if r:
        try:
            r.flushall()
            print("   Redis flushed successfully.")
        except Exception as e:
            print(f"   Redis flush warning: {e}")
    else:
        print("   Redis was not running (skipped).")

    print("\n[SUCCESS] Database, documents, exceptions, and files wiped clean!")

if __name__ == "__main__":
    run_reset()
