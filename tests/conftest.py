"""Shared pytest configuration.

Existing API tests were written before authentication existed. They run
against `apps.api.main.app` directly, so a global dependency override keeps
them working: every request is treated as an active ADMIN user unless a test
explicitly changes or clears the override.
"""

import sys
import os
import uuid
from types import SimpleNamespace

current_dir = os.path.dirname(os.path.abspath(__file__))
root_dir = os.path.abspath(os.path.join(current_dir, ".."))
if root_dir not in sys.path:
    sys.path.insert(0, root_dir)

import pytest
from fastapi import Depends

from apps.api.main import app
from apps.api.auth.deps import get_current_user


FAKE_ADMIN = SimpleNamespace(
    id=uuid.uuid4(),
    email="test-admin@recorda.local",
    full_name="Test Admin",
    role="ADMIN",
    is_active=True,
)


FAKE_USERS = {
    role: SimpleNamespace(
        id=uuid.uuid5(uuid.NAMESPACE_DNS, f"test-user-{role.lower()}"),
        email=f"test-{role.lower()}@recorda.local",
        full_name=f"Test {role}",
        role=role,
        is_active=True,
    )
    for role in ("ADMIN", "PO", "STORES", "FINANCE")
}


def _fake_user_of(role: str):
    # Stable identity per role so audit assertions across requests match.
    def _dependency():
        return FAKE_USERS[role]

    return _dependency


@pytest.fixture(autouse=True)
def _admin_override():
    """Default: all existing tests act as ADMIN (backwards compatible)."""
    app.dependency_overrides[get_current_user] = _fake_user_of("ADMIN")
    yield
    app.dependency_overrides.pop(get_current_user, None)


@pytest.fixture
def as_role():
    """Temporarily act as a different role for RBAC tests."""

    def _as(role: str):
        app.dependency_overrides[get_current_user] = _fake_user_of(role)
        return role

    yield _as
    app.dependency_overrides[get_current_user] = _fake_user_of("ADMIN")
