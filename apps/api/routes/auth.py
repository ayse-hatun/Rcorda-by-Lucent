"""Authentication endpoints: login, refresh, logout, current user.

Refresh tokens are delivered via HttpOnly cookies (SameSite=Lax) and rotated
on every refresh. Access tokens are short-lived JWTs returned in the body.
"""

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from apps.api.auth.deps import get_current_user
from apps.api.auth.security import _secret  # noqa: F401  (secret check at import)
from apps.api.auth.service import AuthError, AuthService
from apps.api.database import get_db
from apps.api.models import User
from apps.api.schemas import (
    LoginRequest,
    TokenResponse,
    UserResponse,
)

from apps.api.config import load_settings

router = APIRouter()

REFRESH_COOKIE = "recorda_refresh_token"


def _auth_error(exc: AuthError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail=exc.message)


def _settings():
    return load_settings()


def _set_refresh_cookie(response: Response, token: str) -> None:
    settings = load_settings()
    days = settings.jwt_refresh_token_expire_days
    response.set_cookie(
        key=REFRESH_COOKIE,
        value=token,
        httponly=True,
        secure=settings.app_env.strip().lower() == "production",
        samesite="lax",
        # Site-wide path: the Next.js dashboard proxies /v1/auth/* through its
        # own origin, so the cookie must not be scoped to the API path prefix.
        path="/",
        max_age=days * 24 * 60 * 60,
    )


def _clear_refresh_cookie(response: Response) -> None:
    response.delete_cookie(
        key=REFRESH_COOKIE,
        path="/",
        httponly=True,
        samesite="lax",
    )


def _require_jwt_configured() -> None:
    try:
        _secret()
    except RuntimeError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=str(exc),
        )


@router.post(
    "/login",
    response_model=TokenResponse,
    summary="Log in and receive an access token (refresh token set as HttpOnly cookie)",
)
def login(
    payload: LoginRequest,
    response: Response,
    db: Session = Depends(get_db),
):
    _require_jwt_configured()
    service = AuthService(db)
    try:
        user = service.authenticate(payload.email, payload.password)
        refresh_token, _ = service.issue_refresh_token(user)
    except AuthError as exc:
        raise _auth_error(exc)

    _set_refresh_cookie(response, refresh_token)
    return TokenResponse(
        access_token=_access_token_for(db, user),
        user=UserResponse.model_validate(user),
    )


@router.post(
    "/refresh",
    response_model=TokenResponse,
    summary="Rotate the refresh token and issue a new access token",
)
def refresh(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    _require_jwt_configured()
    token = request.cookies.get(REFRESH_COOKIE)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="No refresh token presented.",
        )
    service = AuthService(db)
    try:
        user, new_token = service.rotate_refresh_token(token)
    except AuthError as exc:
        # Clear the (now useless) cookie on any refresh failure.
        _clear_refresh_cookie(response)
        raise _auth_error(exc)

    _set_refresh_cookie(response, new_token)
    return TokenResponse(
        access_token=_access_token_for(db, user),
        user=UserResponse.model_validate(user),
    )


@router.post(
    "/logout",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Revoke the refresh token and clear the cookie",
)
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    token = request.cookies.get(REFRESH_COOKIE)
    if token:
        AuthService(db).revoke_refresh_token(token)
    _clear_refresh_cookie(response)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/me",
    response_model=UserResponse,
    summary="Get the currently authenticated user",
)
def me(user: User = Depends(get_current_user)):
    return UserResponse.model_validate(user)


def _access_token_for(db: Session, user: User) -> str:
    from apps.api.auth.security import create_access_token

    token, _jti, _exp = create_access_token(str(user.id), user.role)
    return token
