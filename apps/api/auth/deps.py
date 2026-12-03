"""FastAPI dependencies for current-user resolution and role enforcement."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Callable, Optional

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from apps.api.auth.roles import (
    ALL_AUTH_ROLES,
    AuthRole,
    ensure_document_access,
)
from apps.api.auth.security import TokenError, decode_token
from apps.api.cache import get_cache, invalidate_key, set_cache
from apps.api.database import get_db
from apps.api.models import Document, User

_bearer_scheme = HTTPBearer(auto_error=False)

_USER_CACHE_PREFIX = "user:profile:"
_USER_CACHE_TTL = 120

_CREDENTIALS_ERROR = HTTPException(
    status_code=status.HTTP_401_UNAUTHORIZED,
    detail="Not authenticated.",
    headers={"WWW-Authenticate": "Bearer"},
)
_FORBIDDEN_ERROR = HTTPException(
    status_code=status.HTTP_403_FORBIDDEN,
    detail="You do not have permission to perform this action.",
)


def user_cache_key(user_id: uuid.UUID | str) -> str:
    return f"{_USER_CACHE_PREFIX}{user_id}"


def _parse_datetime(value: object) -> Optional[datetime]:
    if not value:
        return None
    if isinstance(value, datetime):
        return value
    try:
        return datetime.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None


def _serialize_user(user: User) -> dict:
    return {
        "id": str(user.id),
        "email": user.email,
        "full_name": user.full_name,
        "role": user.role,
        "is_active": bool(user.is_active),
        "created_at": user.created_at.isoformat() if user.created_at else None,
        "updated_at": user.updated_at.isoformat() if user.updated_at else None,
        "last_login_at": (
            user.last_login_at.isoformat() if user.last_login_at else None
        ),
    }


def _user_from_cache(data: dict) -> Optional[User]:
    try:
        created_at = _parse_datetime(data.get("created_at"))
        updated_at = _parse_datetime(data.get("updated_at"))
        if created_at is None or updated_at is None:
            return None
        return User(
            id=uuid.UUID(str(data["id"])),
            email=str(data["email"]),
            full_name=str(data["full_name"]),
            role=str(data["role"]),
            is_active=bool(data["is_active"]),
            created_at=created_at,
            updated_at=updated_at,
            last_login_at=_parse_datetime(data.get("last_login_at")),
        )
    except (KeyError, TypeError, ValueError):
        return None


def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(_bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    """Resolve the authenticated user from a Bearer access token.

    The role always comes from the database record, never from the token
    payload or the client.
    """
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise _CREDENTIALS_ERROR

    try:
        payload = decode_token(credentials.credentials, expected_type="access")
    except TokenError:
        raise _CREDENTIALS_ERROR

    user_id = payload["sub"]
    cache_key = user_cache_key(user_id)

    cached = get_cache(cache_key)
    if cached is not None:
        user = _user_from_cache(cached)
        if user is not None:
            if not user.is_active:
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="This account has been deactivated.",
                )
            return user
        invalidate_key(cache_key)

    user = db.query(User).filter(User.id == user_id).first()
    if user is None:
        raise _CREDENTIALS_ERROR
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This account has been deactivated.",
        )

    set_cache(cache_key, _serialize_user(user), ttl=_USER_CACHE_TTL)
    return user


def get_current_user_optional(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer_scheme),
    db: Session = Depends(get_db),
) -> Optional[User]:
    """Resolve current user if Authorization bearer header is present and valid, else None."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        return None
    try:
        payload = decode_token(credentials.credentials, expected_type="access")
        user_id = payload["sub"]
        return db.query(User).filter(User.id == user_id, User.is_active == True).first()
    except Exception:
        return None


def require_roles(*allowed: AuthRole) -> Callable[[User], User]:
    """Dependency factory: allow only the given roles (ADMIN always passes)."""

    def dependency(user: User = Depends(get_current_user)) -> User:
        if user.role != AuthRole.ADMIN.value and user.role not in {
            role.value for role in allowed
        }:
            raise _FORBIDDEN_ERROR
        return user

    return dependency


def require_admin(user: User = Depends(get_current_user)) -> User:
    """Allow only ADMIN users."""
    if user.role != AuthRole.ADMIN.value:
        raise _FORBIDDEN_ERROR
    return user


def require_authenticated(user: User = Depends(get_current_user)) -> User:
    """Any active role may pass - used for read-only visibility endpoints."""
    return user


def require_procurement_access(
    document_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> str:
    """Allow any active procurement role to review this document.

    The batch upload flow has a single person ingest and approve all four
    documents of a case, so per-type ownership does not apply at review time.
    Returns the authenticated user id for audit.
    """
    doc = db.query(Document).filter(Document.id == document_id).first()
    if doc is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Document '{document_id}' not found",
        )
    try:
        role = AuthRole(user.role)
    except ValueError:
        raise _FORBIDDEN_ERROR
    if role not in ALL_AUTH_ROLES:
        raise _FORBIDDEN_ERROR
    return str(user.id)


def require_document_access(
    document_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> str:
    """Allow the user's role to act on this document type.

    Returns the authenticated user's id (as string) so routes can record it
    as the actor for audit purposes, ignoring any client-supplied identity.
    """
    doc = db.query(Document).filter(Document.id == document_id).first()
    if doc is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Document '{document_id}' not found",
        )
    ensure_document_access(user, doc.document_type)
    return str(user.id)
