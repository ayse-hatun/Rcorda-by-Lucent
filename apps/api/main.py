import os
import sys
import logging
from contextlib import asynccontextmanager
from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware

logger = logging.getLogger(__name__)

# Ensure root packages are importable
current_dir = os.path.dirname(os.path.abspath(__file__))
root_dir = os.path.abspath(os.path.join(current_dir, "..", ".."))
if root_dir not in sys.path:
    sys.path.insert(0, root_dir)

from apps.api.auth.deps import get_current_user
from apps.api.config import load_settings

settings = load_settings()

from apps.api.routes import (
    ai_reports,
    case_claims,
    cases,
    dashboard,
    delivery_schedules,
    documents,
    exceptions,
    health,
    purchase_orders,
    suppliers,
    uploads,
    verifications,
    matching,
    reconciliation,
    reconciliation_exceptions,
    reporting,
    ai_processing,
    auth,
    users,
)

@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Log cache mode and bootstrap initial admin on startup."""
    if not settings.cache_enabled:
        logger.info("Cache: disabled via CACHE_ENABLED")
    else:
        from apps.api.cache import _get_redis

        r = _get_redis()
        if r is not None:
            logger.info("Cache: Redis connected - %s", settings.redis_url)
        else:
            logger.warning(
                "Cache: Redis not available (REDIS_URL=%s) - using in-process fallback cache",
                settings.redis_url or "not set",
            )
    logger.info("Background tasks: %s", settings.background_task_mode)
    _bootstrap_admin()
    yield


app = FastAPI(
    title="Recorda API",
    version="0.1.0",
    description="Three-way document reconciliation and exception management service for Procurement, Stores, and Finance.",
    lifespan=lifespan,
)

# CORS configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.cors_allowed_origins),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


_MUTATION_CACHE_PREFIXES = (
    (("/v1/documents", "/v1/uploads", "/v1/ai"), ("dashboard:", "documents:")),
    (("/v1/suppliers",), ("dashboard:", "suppliers:")),
    (("/v1/purchase-orders",), ("dashboard:", "purchase-orders:")),
    (
        (
            "/v1/cases",
            "/v1/delivery-schedules",
            "/v1/reconciliation-exceptions",
        ),
        ("dashboard:",),
    ),
)


def _cache_prefixes_for_path(path: str) -> tuple[str, ...]:
    for path_prefixes, cache_prefixes in _MUTATION_CACHE_PREFIXES:
        if path.startswith(path_prefixes):
            return cache_prefixes
    return ()


@app.middleware("http")
async def invalidate_mutation_caches(request, call_next):
    response = await call_next(request)
    if request.method in {"POST", "PUT", "PATCH", "DELETE"} and response.status_code < 400:
        from apps.api.cache import invalidate_prefix

        for prefix in _cache_prefixes_for_path(request.url.path):
            invalidate_prefix(prefix)
    return response

# Register route modules.
# Every /v1 router requires an authenticated, active user; finer-grained
# role checks are applied per endpoint inside the route modules.
_APP_AUTH = [Depends(get_current_user)]

app.include_router(health.router, prefix="/health", tags=["Health"])
app.include_router(auth.router, prefix="/v1/auth", tags=["Authentication"])
app.include_router(
    exceptions.router, prefix="/v1/exceptions", tags=["Exceptions"], dependencies=_APP_AUTH
)
app.include_router(
    dashboard.router, prefix="/v1/dashboard", tags=["Dashboard"], dependencies=_APP_AUTH
)
app.include_router(
    documents.router, prefix="/v1/documents", tags=["Documents"], dependencies=_APP_AUTH
)
app.include_router(
    uploads.router, prefix="/v1/uploads", tags=["Uploads"], dependencies=_APP_AUTH
)
app.include_router(
    suppliers.router, prefix="/v1/suppliers", tags=["Suppliers"], dependencies=_APP_AUTH
)
app.include_router(
    purchase_orders.router,
    prefix="/v1/purchase-orders",
    tags=["Purchase Orders"],
    dependencies=_APP_AUTH,
)
app.include_router(
    delivery_schedules.router,
    prefix="/v1/delivery-schedules",
    tags=["Delivery Schedules"],
    dependencies=_APP_AUTH,
)
app.include_router(
    verifications.router,
    prefix="/v1/documents",
    tags=["Human Verification"],
    dependencies=_APP_AUTH,
)
app.include_router(
    matching.router,
    prefix="/v1/documents",
    tags=["Document Matching"],
    dependencies=_APP_AUTH,
)
app.include_router(
    reconciliation.router,
    prefix="/v1/documents",
    tags=["Reconciliation"],
    dependencies=_APP_AUTH,
)
app.include_router(
    reconciliation_exceptions.router,
    prefix="/v1/reconciliation-exceptions",
    tags=["Reconciliation Exceptions"],
    dependencies=_APP_AUTH,
)
app.include_router(
    reporting.router,
    prefix="/v1/reports",
    tags=["Reporting"],
    dependencies=_APP_AUTH,
)
app.include_router(
    ai_reports.router,
    prefix="/v1/ai-reports",
    tags=["AI Reports"],
    dependencies=_APP_AUTH,
)
app.include_router(
    reporting.router,
    prefix="/v1/dashboard",
    tags=["Reporting"],
    dependencies=_APP_AUTH,
    include_in_schema=False,
)
app.include_router(
    ai_processing.router,
    prefix="/v1/ai",
    tags=["AI Processing"],
    dependencies=_APP_AUTH,
)
app.include_router(
    users.router,
    prefix="/v1/users",
    tags=["User Management"],
    dependencies=_APP_AUTH,
)
app.include_router(
    cases.router,
    prefix="/v1/cases",
    tags=["Cases"],
    dependencies=_APP_AUTH,
)
app.include_router(
    case_claims.router,
    prefix="/v1/review-claims",
    tags=["Case Review Claims"],
    dependencies=_APP_AUTH,
)


@app.get("/")
def root():
    return {
        "service": "Recorda API",
        "status": "operational",
        "docs_url": "/docs",
    }


def _bootstrap_admin() -> None:
    """Create the initial ADMIN account from ADMIN_EMAIL/ADMIN_PASSWORD if set."""
    if not settings.admin_email or not settings.admin_password:
        logger.warning(
            "Auth: ADMIN_EMAIL/ADMIN_PASSWORD not configured - no initial admin "
            "will be bootstrapped. Configure them before first use."
        )
        return
    from apps.api.auth.service import bootstrap_admin
    from apps.api.database import get_session_factory

    session = get_session_factory()()
    try:
        admin, created = bootstrap_admin(session)
        if admin is not None and created:
            logger.info("Auth: bootstrapped initial admin user %s", admin.email)
        elif admin is not None:
            logger.info("Auth: initial admin %s already present.", admin.email)
        else:
            logger.info("Auth: admin bootstrap skipped (creation failed).")
    except Exception as exc:
        logger.error("Auth: admin bootstrap failed: %s", exc)
    finally:
        session.close()
