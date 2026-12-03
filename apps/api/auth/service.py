"""User account and refresh-token session management."""

from __future__ import annotations

import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

from sqlalchemy.orm import Session

from apps.api.auth.deps import user_cache_key
from apps.api.auth.roles import ALL_AUTH_ROLES, AuthRole
from apps.api.auth.security import (
    TokenError,
    create_refresh_token,
    decode_token,
    hash_password,
    verify_password,
)
from apps.api.cache import invalidate_key
from apps.api.config import load_settings
from apps.api.models import RefreshToken, User


class AuthError(Exception):
    """Authentication failure with a user-safe message."""

    def __init__(self, message: str, status_code: int = 401):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


class AuthService:
    """Manages user accounts and refresh-token sessions."""

    def __init__(self, db: Session):
        self.db = db

    # ------------------------------------------------------------------
    # Users
    # ------------------------------------------------------------------

    def create_user(
        self,
        email: str,
        full_name: str,
        role: str,
        password: str,
    ) -> User:
        email = (email or "").strip().lower()
        if not email or "@" not in email:
            raise AuthError("A valid email address is required.", 400)
        try:
            AuthRole(role)
        except ValueError:
            valid = ", ".join(sorted(r.value for r in ALL_AUTH_ROLES))
            raise AuthError(f"Role must be one of: {valid}.", 400)
        if not (full_name or "").strip():
            raise AuthError("Full name is required.", 400)

        existing = self.db.query(User).filter(User.email == email).first()
        if existing:
            raise AuthError(f"A user with email '{email}' already exists.", 409)

        try:
            password_hash = hash_password(password)
        except ValueError as exc:
            raise AuthError(str(exc), 400)

        user = User(
            email=email,
            full_name=full_name.strip(),
            role=AuthRole(role).value,
            password_hash=password_hash,
            is_active=True,
        )
        self.db.add(user)
        self.db.commit()
        self.db.refresh(user)
        return user

    def update_user(
        self,
        user_id: uuid.UUID,
        role: Optional[str] = None,
        is_active: Optional[bool] = None,
        full_name: Optional[str] = None,
        password: Optional[str] = None,
    ) -> User:
        user = self.db.query(User).filter(User.id == user_id).first()
        if user is None:
            raise AuthError("User not found.", 404)

        if role is not None:
            try:
                AuthRole(role)
            except ValueError:
                valid = ", ".join(sorted(r.value for r in ALL_AUTH_ROLES))
                raise AuthError(f"Role must be one of: {valid}.", 400)
            user.role = AuthRole(role).value

        if is_active is not None:
            user.is_active = bool(is_active)
            if not user.is_active:
                self.revoke_all_tokens(user.id)

        if full_name is not None and full_name.strip():
            user.full_name = full_name.strip()

        if password is not None:
            try:
                user.password_hash = hash_password(password)
            except ValueError as exc:
                raise AuthError(str(exc), 400)
            # Invalidate existing sessions after a password reset.
            self.revoke_all_tokens(user.id)

        self.db.commit()
        self.db.refresh(user)
        invalidate_key(user_cache_key(user.id))
        return user

    def list_users(self) -> list[User]:
        return self.db.query(User).order_by(User.created_at).all()

    # ------------------------------------------------------------------
    # Login
    # ------------------------------------------------------------------

    def authenticate(self, email: str, password: str) -> User:
        email = (email or "").strip().lower()
        user = self.db.query(User).filter(User.email == email).first()
        # Same generic message for unknown email and wrong password.
        if user is None or not verify_password(password or "", user.password_hash):
            raise AuthError("Invalid email or password.")
        if not user.is_active:
            raise AuthError(
                "This account has been deactivated. Contact an administrator.",
                403,
            )
        user.last_login_at = datetime.now(timezone.utc)
        self.db.commit()
        invalidate_key(user_cache_key(user.id))
        return user

    # ------------------------------------------------------------------
    # Refresh tokens
    # ------------------------------------------------------------------

    def issue_refresh_token(self, user: User) -> tuple[str, RefreshToken]:
        """Create and persist a refresh token row, returning the signed JWT."""
        settings = load_settings()
        now = datetime.now(timezone.utc)
        record = RefreshToken(
            id=uuid.uuid4(),
            user_id=user.id,
            expires_at=now + timedelta(days=settings.jwt_refresh_token_expire_days),
        )
        self.db.add(record)
        self.db.commit()
        token, _ = create_refresh_token(str(user.id), str(record.id))
        return token, record

    def rotate_refresh_token(self, token: str) -> tuple[User, str]:
        """Validate a refresh token, revoke it and issue a new one.

        Returns (user, new_signed_token). Raises AuthError on any problem.
        Presenting an already-revoked token triggers revocation of every
        active session for that user (reuse detection).
        """
        try:
            payload = decode_token(token, expected_type="refresh")
        except TokenError as exc:
            raise AuthError(f"Refresh token invalid: {exc}")

        jti = uuid.UUID(payload["jti"])
        record = (
            self.db.query(RefreshToken).filter(RefreshToken.id == jti).first()
        )
        if record is None:
            raise AuthError("Refresh token is not recognised.")

        now = datetime.now(timezone.utc)
        if record.revoked_at is not None:
            # Token reuse: assume the token was stolen - kill the whole family.
            self.revoke_all_tokens(record.user_id)
            raise AuthError(
                "Refresh token reuse detected. All sessions were revoked.",
                401,
            )
        if record.expires_at <= now:
            raise AuthError("Refresh token has expired.")

        user = self.db.query(User).filter(User.id == record.user_id).first()
        if user is None:
            raise AuthError("User no longer exists.")
        if not user.is_active:
            raise AuthError(
                "This account has been deactivated. Contact an administrator.",
                403,
            )

        new_record = RefreshToken(
            id=uuid.uuid4(),
            user_id=user.id,
            expires_at=record.expires_at,
        )
        self.db.add(new_record)
        record.revoked_at = now
        record.replaced_by_id = new_record.id
        self.db.commit()

        new_token, _ = create_refresh_token(str(user.id), str(new_record.id))
        return user, new_token

    def revoke_refresh_token(self, token: str) -> None:
        """Revoke a single refresh token (logout). Invalid tokens are ignored."""
        try:
            payload = decode_token(token, expected_type="refresh")
        except TokenError:
            return
        try:
            jti = uuid.UUID(payload["jti"])
        except ValueError:
            return
        record = self.db.query(RefreshToken).filter(RefreshToken.id == jti).first()
        if record is not None and record.revoked_at is None:
            record.revoked_at = datetime.now(timezone.utc)
            self.db.commit()

    def revoke_all_tokens(self, user_id: uuid.UUID) -> int:
        """Revoke every active refresh token for a user. Returns the count."""
        now = datetime.now(timezone.utc)
        rows = (
            self.db.query(RefreshToken)
            .filter(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None))
            .all()
        )
        for row in rows:
            row.revoked_at = now
        if rows:
            self.db.commit()
        return len(rows)


def bootstrap_admin(db: Session) -> tuple[Optional[User], bool]:
    """Create the initial ADMIN account from ADMIN_EMAIL/ADMIN_PASSWORD env.

    Idempotent on the configured admin email: if a user with that email
    already exists it is returned unchanged, so the bootstrap keeps working
    even when other accounts exist. Never logs the password.

    Returns (user, created); (None, False) when not configured.
    """
    settings = load_settings()
    if not settings.admin_email or not settings.admin_password:
        return None, False
    email = settings.admin_email.strip().lower()
    existing = db.query(User).filter(User.email == email).first()
    if existing is not None:
        return existing, False
    try:
        user = AuthService(db).create_user(
            email=settings.admin_email,
            full_name=settings.admin_name,
            role=AuthRole.ADMIN.value,
            password=settings.admin_password,
        )
    except AuthError:
        return None, False
    return user, True
