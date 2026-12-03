"""User management endpoints - restricted to ADMIN role."""

import shutil
import uuid

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from apps.api.auth.deps import require_admin
from apps.api.auth.roles import ALL_AUTH_ROLES, AuthRole
from apps.api.auth.service import AuthError, AuthService
from apps.api.cache import invalidate_prefix
from apps.api.config import load_settings
from apps.api.database import Base, get_db
from apps.api.models import User
from apps.api.schemas import UserCreateRequest, UserResponse, UserUpdateRequest

router = APIRouter(dependencies=[Depends(require_admin)])


def _auth_error(exc: AuthError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail=exc.message)


@router.get(
    "",
    response_model=list[UserResponse],
    summary="List all user accounts (ADMIN only)",
)
def list_users(db: Session = Depends(get_db)):
    return AuthService(db).list_users()


@router.post(
    "",
    response_model=UserResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a user account (ADMIN only, no public registration)",
)
def create_user(payload: UserCreateRequest, db: Session = Depends(get_db)):
    try:
        user = AuthService(db).create_user(
            email=payload.email,
            full_name=payload.full_name,
            role=payload.role,
            password=payload.password,
        )
    except AuthError as exc:
        raise _auth_error(exc)
    return UserResponse.model_validate(user)


@router.get(
    "/roles",
    summary="List the available authorization roles",
)
def list_roles():
    return {"roles": sorted(r.value for r in ALL_AUTH_ROLES)}


@router.post(
    "/reset-workspace",
    summary="Clear all documents, cases, POs, exceptions, and suppliers while keeping user accounts (ADMIN only)",
)
def reset_workspace(db: Session = Depends(get_db)):
    preserved = {"users", "refresh_tokens", "alembic_version"}
    deleted: dict[str, int] = {}

    for table in reversed(Base.metadata.sorted_tables):
        if table.name in preserved:
            continue
        res = db.execute(table.delete())
        deleted[table.name] = int(res.rowcount or 0)

    db.commit()

    for prefix in ("dashboard:", "documents:", "suppliers:", "purchase-orders:", ""):
        invalidate_prefix(prefix)

    files_removed = 0
    settings = load_settings()
    if settings.storage_backend == "filesystem" and settings.storage_dir.exists():
        for entry in settings.storage_dir.iterdir():
            try:
                if entry.is_dir():
                    shutil.rmtree(entry)
                else:
                    entry.unlink()
                files_removed += 1
            except OSError:
                pass

    return {"deleted": deleted, "files_removed": files_removed}


@router.get(
    "/{user_id}",
    response_model=UserResponse,
    summary="Retrieve a user account (ADMIN only)",
)
def get_user(user_id: uuid.UUID, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.id == user_id).first()
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="User not found."
        )
    return UserResponse.model_validate(user)


@router.patch(
    "/{user_id}",
    response_model=UserResponse,
    summary="Update role, active state, name or password of a user (ADMIN only)",
)
def update_user(
    user_id: uuid.UUID,
    payload: UserUpdateRequest,
    db: Session = Depends(get_db),
):
    try:
        user = AuthService(db).update_user(
            user_id=user_id,
            role=payload.role,
            is_active=payload.is_active,
            full_name=payload.full_name,
            password=payload.password,
        )
    except AuthError as exc:
        raise _auth_error(exc)
    return UserResponse.model_validate(user)
