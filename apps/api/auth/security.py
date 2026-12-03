"""Password hashing and JWT helpers for Recorda authentication."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional

import bcrypt
import jwt

from apps.api.config import load_settings


class TokenError(ValueError):
    """Raised when a JWT is invalid, expired or of the wrong type."""


def _secret() -> str:
    secret = load_settings().jwt_secret
    if not secret:
        raise RuntimeError(
            "JWT_SECRET is not configured. Set it in the repository .env file."
        )
    return secret


def hash_password(password: str) -> str:
    """Hash a password with bcrypt (salted, cost 12)."""
    if not password or len(password) < 8:
        raise ValueError("Password must be at least 8 characters long.")
    return bcrypt.hashpw(
        password.encode("utf-8"), bcrypt.gensalt(rounds=12)
    ).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    """Constant-time bcrypt password check."""
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except ValueError:
        return False


def _settings():
    return load_settings()


def create_access_token(user_id: str, role: str) -> tuple[str, str, datetime]:
    """Create a short-lived access token. Returns (token, jti, expires_at)."""
    settings = _settings()
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(minutes=settings.jwt_access_token_expire_minutes)
    jti = str(uuid.uuid4())
    payload = {
        "sub": user_id,
        "role": role,
        "type": "access",
        "iat": now,
        "exp": expires_at,
        "jti": jti,
    }
    token = jwt.encode(payload, _secret(), algorithm=settings.jwt_algorithm)
    return token, jti, expires_at


def create_refresh_token(user_id: str, jti: str) -> tuple[str, datetime]:
    """Wrap a stored refresh-token id in a signed JWT. Returns (token, expires_at)."""
    settings = _settings()
    now = datetime.now(timezone.utc)
    expires_at = now + timedelta(days=settings.jwt_refresh_token_expire_days)
    payload = {
        "sub": user_id,
        "type": "refresh",
        "iat": now,
        "exp": expires_at,
        "jti": jti,
    }
    token = jwt.encode(payload, _secret(), algorithm=settings.jwt_algorithm)
    return token, expires_at


def decode_token(token: str, expected_type: str) -> Dict[str, Any]:
    """Decode and validate a JWT, enforcing its `type` claim."""
    settings = _settings()
    try:
        payload = jwt.decode(
            token,
            _secret(),
            algorithms=[settings.jwt_algorithm],
            options={"require": ["exp", "sub", "type", "jti"]},
        )
    except jwt.ExpiredSignatureError as exc:
        raise TokenError("Token has expired.") from exc
    except jwt.InvalidTokenError as exc:
        raise TokenError("Token is invalid.") from exc

    if payload.get("type") != expected_type:
        raise TokenError(f"Expected a {expected_type} token.")
    return payload
