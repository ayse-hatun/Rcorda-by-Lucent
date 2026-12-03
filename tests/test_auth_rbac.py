"""Role-based authentication and authorization tests (MVP RBAC).

Covers:
1. Successful and failed login.
2. Inactive account login rejection.
3. Access token identity (GET /v1/auth/me).
4. Refresh token rotation, reuse detection and logout revocation.
5. Per-role permitted and forbidden actions (403) across document
   upload/review, exceptions, user management and master data.
6. Audit identity: authenticated identity overrides client-supplied actor.
"""

import io
import uuid
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from apps.api.auth.deps import get_current_user
from apps.api.auth.service import AuthService
from apps.api.database import get_session_factory
from apps.api.main import app
from apps.api.models import Document, DocumentExtraction

SUFFIX = uuid.uuid4().hex[:8]


def _blank_pdf_bytes() -> bytes:
    import pypdf

    writer = pypdf.PdfWriter()
    writer.add_blank_page(width=612, height=792)
    writer.add_metadata({"/Producer": f"RecordaRbacTest-{uuid.uuid4()}"})
    buf = io.BytesIO()
    writer.write(buf)
    return buf.getvalue()


# ---------------------------------------------------------------------------
# Real users fixture (PostgreSQL) for the genuine login/refresh flow
# ---------------------------------------------------------------------------

@pytest.fixture
def rbac_users():
    session: Session = get_session_factory()()
    service = AuthService(session)
    pw = "RbacTest-Passw0rd!"
    users = {
        "admin": service.create_user(
            email=f"rbac-admin-{SUFFIX}@test.local", full_name="RBAC Admin", role="ADMIN", password=pw
        ),
        "po": service.create_user(
            email=f"rbac-po-{SUFFIX}@test.local", full_name="RBAC Procurement", role="PO", password=pw
        ),
        "stores": service.create_user(
            email=f"rbac-stores-{SUFFIX}@test.local", full_name="RBAC Stores", role="STORES", password=pw
        ),
        "finance": service.create_user(
            email=f"rbac-finance-{SUFFIX}@test.local", full_name="RBAC Finance", role="FINANCE", password=pw
        ),
        "inactive": service.create_user(
            email=f"rbac-inactive-{SUFFIX}@test.local", full_name="RBAC Inactive", role="STORES", password=pw
        ),
    }
    service.update_user(users["inactive"].id, is_active=False)
    yield users
    for user in users.values():
        session.query(Document).filter(False)
        row = session.merge(user)
        session.delete(row)
    session.commit()
    session.close()


@pytest.fixture
def auth_client(rbac_users):
    """TestClient with real authentication (override removed)."""
    saved = dict(app.dependency_overrides)
    app.dependency_overrides.pop(get_current_user, None)
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()
    app.dependency_overrides.update(saved)


# ---------------------------------------------------------------------------
# 1. Login
# ---------------------------------------------------------------------------

def test_login_success(auth_client, rbac_users):
    resp = auth_client.post(
        "/v1/auth/login",
        json={"email": rbac_users["po"].email, "password": "RbacTest-Passw0rd!"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["access_token"]
    assert data["user"]["role"] == "PO"
    assert data["user"]["email"] == rbac_users["po"].email
    assert "recorda_refresh_token" in resp.cookies


def test_login_wrong_password(auth_client, rbac_users):
    resp = auth_client.post(
        "/v1/auth/login",
        json={"email": rbac_users["po"].email, "password": "wrong-password"},
    )
    assert resp.status_code == 401


def test_login_unknown_email(auth_client):
    resp = auth_client.post(
        "/v1/auth/login",
        json={"email": f"nobody-{SUFFIX}@test.local", "password": "whatever123"},
    )
    assert resp.status_code == 401


def test_inactive_account_login_rejected(auth_client, rbac_users):
    resp = auth_client.post(
        "/v1/auth/login",
        json={"email": rbac_users["inactive"].email, "password": "RbacTest-Passw0rd!"},
    )
    assert resp.status_code == 403
    assert "deactivated" in resp.json()["detail"].lower()


# ---------------------------------------------------------------------------
# 2. Access token / me
# ---------------------------------------------------------------------------

def test_me_requires_token(auth_client):
    resp = auth_client.get("/v1/auth/me")
    assert resp.status_code == 401


def test_me_with_token(auth_client, rbac_users):
    login = auth_client.post(
        "/v1/auth/login",
        json={"email": rbac_users["finance"].email, "password": "RbacTest-Passw0rd!"},
    )
    token = login.json()["access_token"]
    resp = auth_client.get("/v1/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert resp.status_code == 200
    assert resp.json()["role"] == "FINANCE"


def test_me_rejects_refresh_token_as_access(auth_client, rbac_users):
    login = auth_client.post(
        "/v1/auth/login",
        json={"email": rbac_users["po"].email, "password": "RbacTest-Passw0rd!"},
    )
    # The refresh cookie token must not authenticate API calls.
    refresh_cookie = auth_client.cookies.get("recorda_refresh_token")
    assert refresh_cookie
    resp = auth_client.get(
        "/v1/auth/me", headers={"Authorization": f"Bearer {refresh_cookie}"}
    )
    assert resp.status_code == 401


def test_tampered_token_rejected(auth_client):
    resp = auth_client.get(
        "/v1/auth/me", headers={"Authorization": "Bearer not.a.jwt"}
    )
    assert resp.status_code == 401


# ---------------------------------------------------------------------------
# 3. Refresh rotation, reuse detection, logout
# ---------------------------------------------------------------------------

def _cookie_for(client: TestClient) -> str:
    for cookie in client.cookies.jar:
        if cookie.name == "recorda_refresh_token":
            return cookie.value
    raise AssertionError("refresh cookie not set")


def _refresh_with_token(value: str):
    """Fresh client that presents the given refresh token via Cookie header."""
    c = TestClient(app)
    saved = dict(app.dependency_overrides)
    app.dependency_overrides.pop(get_current_user, None)
    try:
        return c.post(
            "/v1/auth/refresh",
            headers={"Cookie": f"recorda_refresh_token={value}"},
        )
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(saved)


def test_refresh_rotation(auth_client, rbac_users):
    auth_client.post(
        "/v1/auth/login",
        json={"email": rbac_users["stores"].email, "password": "RbacTest-Passw0rd!"},
    )
    old = _cookie_for(auth_client)
    resp = auth_client.post("/v1/auth/refresh")
    assert resp.status_code == 200
    assert resp.json()["access_token"]
    assert resp.json()["user"]["role"] == "STORES"
    assert _cookie_for(auth_client) != old  # rotated


def test_refresh_without_cookie(auth_client):
    saved = dict(app.dependency_overrides)
    app.dependency_overrides.pop(get_current_user, None)
    try:
        c = TestClient(app)
        resp = c.post("/v1/auth/refresh")
        assert resp.status_code == 401
    finally:
        app.dependency_overrides.clear()
        app.dependency_overrides.update(saved)


def test_refresh_reuse_detection_revokes_family(auth_client, rbac_users):
    auth_client.post(
        "/v1/auth/login",
        json={"email": rbac_users["po"].email, "password": "RbacTest-Passw0rd!"},
    )
    old = _cookie_for(auth_client)
    # Legitimate rotation
    resp = auth_client.post("/v1/auth/refresh")
    assert resp.status_code == 200
    current = _cookie_for(auth_client)

    # Replay the OLD token: must be rejected and revoke every active session.
    resp = _refresh_with_token(old)
    assert resp.status_code == 401
    assert "reuse" in resp.json()["detail"].lower()

    # The legitimate (rotated) token is now dead too.
    resp = _refresh_with_token(current)
    assert resp.status_code == 401


def test_logout_revokes_refresh_token(auth_client, rbac_users):
    auth_client.post(
        "/v1/auth/login",
        json={"email": rbac_users["admin"].email, "password": "RbacTest-Passw0rd!"},
    )
    cookie = _cookie_for(auth_client)
    resp = auth_client.post("/v1/auth/logout")
    assert resp.status_code == 204

    resp = _refresh_with_token(cookie)
    assert resp.status_code == 401


# ---------------------------------------------------------------------------
# 4. Role permission matrix (client-side identity never grants rights)
# ---------------------------------------------------------------------------

DOC_TYPES = ["PURCHASE_ORDER", "DELIVERY_CHALLAN", "GOODS_RECEIPT_NOTE", "SUPPLIER_INVOICE"]

TYPE_TO_ROLES = {
    "PURCHASE_ORDER": {"ADMIN", "PO"},
    "DELIVERY_CHALLAN": {"ADMIN", "STORES"},
    "GOODS_RECEIPT_NOTE": {"ADMIN", "STORES"},
    "SUPPLIER_INVOICE": {"ADMIN", "FINANCE"},
}


@pytest.fixture
def role_client(as_role):
    def _client_for(role):
        as_role(role)
        return TestClient(app)

    yield _client_for
    as_role("ADMIN")


def _make_document(doc_type: str) -> Document:
    session = get_session_factory()()
    doc = Document(
        document_type=doc_type,
        sha256=uuid.uuid4().hex,
        file_name=f"rbac-{doc_type.lower()}-{uuid.uuid4().hex[:6]}.pdf",
        mime_type="application/pdf",
        file_size=100,
        s3_key=f"documents/{doc_type.lower()}/rbac-{uuid.uuid4()}.pdf",
        status="INGESTED",
    )
    session.add(doc)
    session.commit()
    session.refresh(doc)
    session.close()
    return doc


@pytest.fixture
def made_documents():
    docs = {t: _make_document(t) for t in DOC_TYPES}
    yield docs
    session = get_session_factory()()
    for doc in docs.values():
        row = session.merge(doc)
        session.delete(row)
    session.commit()
    session.close()


class TestUploadPermissions:
    @pytest.mark.parametrize("role", ["PO", "STORES", "FINANCE"])
    def test_po_upload(self, role_client, role):
        client = role_client(role)
        resp = client.post(
            "/v1/documents/upload",
            data={"document_type": "PURCHASE_ORDER"},
            files={"file": (f"po-{uuid.uuid4().hex[:6]}.pdf", _blank_pdf_bytes(), "application/pdf")},
        )
        if role == "PO":
            assert resp.status_code == 201
        else:
            assert resp.status_code == 403

    @pytest.mark.parametrize("role", ["PO", "STORES", "FINANCE"])
    def test_stores_upload_grn(self, role_client, role):
        client = role_client(role)
        resp = client.post(
            "/v1/documents/upload",
            data={"document_type": "GOODS_RECEIPT_NOTE"},
            files={"file": (f"grn-{uuid.uuid4().hex[:6]}.pdf", _blank_pdf_bytes(), "application/pdf")},
        )
        if role == "STORES":
            assert resp.status_code == 201
        else:
            assert resp.status_code == 403

    @pytest.mark.parametrize("role", ["PO", "STORES", "FINANCE"])
    def test_finance_upload_invoice(self, role_client, role):
        client = role_client(role)
        resp = client.post(
            "/v1/documents/upload",
            data={"document_type": "SUPPLIER_INVOICE"},
            files={"file": (f"inv-{uuid.uuid4().hex[:6]}.pdf", _blank_pdf_bytes(), "application/pdf")},
        )
        if role in ("FINANCE", "PO"):
            assert resp.status_code == 201
        else:
            assert resp.status_code == 403

    def test_admin_can_upload_all(self, role_client):
        client = role_client("ADMIN")
        for doc_type in DOC_TYPES:
            resp = client.post(
                "/v1/documents/upload",
                data={"document_type": doc_type},
                files={"file": (f"adm-{uuid.uuid4().hex[:6]}.pdf", _blank_pdf_bytes(), "application/pdf")},
            )
            assert resp.status_code == 201, doc_type


class TestDocumentActionPermissions:
    """OCR/extract/verification actions follow the same role map."""

    @pytest.mark.parametrize("doc_type,role,allowed", [
        ("PURCHASE_ORDER", "PO", True),
        ("PURCHASE_ORDER", "STORES", False),
        ("PURCHASE_ORDER", "FINANCE", False),
        ("DELIVERY_CHALLAN", "STORES", True),
        ("DELIVERY_CHALLAN", "PO", False),
        ("GOODS_RECEIPT_NOTE", "STORES", True),
        ("GOODS_RECEIPT_NOTE", "FINANCE", False),
        ("SUPPLIER_INVOICE", "FINANCE", True),
        ("SUPPLIER_INVOICE", "PO", True),
        ("SUPPLIER_INVOICE", "STORES", False),
    ])
    def test_verification_claim_role_gate(self, role_client, made_documents, doc_type, role, allowed):
        client = role_client(role)
        doc_id = made_documents[doc_type].id
        resp = client.post(
            f"/v1/documents/{doc_id}/verification/claim",
            json={"reviewer_id": "forged-identity", "expected_version": 1},
        )
        if allowed:
            # Passed the role gate; fails later only because no extraction exists.
            assert resp.status_code in (200, 422)
        else:
            assert resp.status_code == 403

    def test_ocr_trigger_role_gate(self, role_client, made_documents):
        po_id = made_documents["PURCHASE_ORDER"].id
        client = role_client("FINANCE")
        resp = client.post(f"/v1/documents/{po_id}/ocr")
        assert resp.status_code == 403

    def test_extract_trigger_role_gate(self, role_client, made_documents):
        inv_id = made_documents["SUPPLIER_INVOICE"].id
        client = role_client("STORES")
        resp = client.post(f"/v1/documents/{inv_id}/extract")
        assert resp.status_code == 403

    def test_admin_passes_every_gate(self, role_client, made_documents):
        client = role_client("ADMIN")
        for doc_type in DOC_TYPES:
            resp = client.post(
                f"/v1/documents/{made_documents[doc_type].id}/verification/claim",
                json={"reviewer_id": "x", "expected_version": 1},
            )
            assert resp.status_code in (200, 422), doc_type

    def test_non_admin_cannot_skip_content_validation(self, role_client):
        client = role_client("PO")
        resp = client.post(
            "/v1/documents/upload",
            data={"document_type": "PURCHASE_ORDER", "skip_content_validation": "true"},
            files={"file": (f"sk-{uuid.uuid4().hex[:6]}.pdf", _blank_pdf_bytes(), "application/pdf")},
        )
        assert resp.status_code == 403


# ---------------------------------------------------------------------------
# 5. Exception handling permissions
# ---------------------------------------------------------------------------

class TestExceptionPermissions:
    def test_all_roles_can_view_exceptions(self, role_client):
        for role in ["PO", "STORES", "FINANCE", "ADMIN"]:
            client = role_client(role)
            resp = client.get("/v1/exceptions")
            assert resp.status_code == 200, role

    def test_stores_case_forbidden_for_finance(self, role_client):
        client = role_client("FINANCE")
        resp = client.post(
            "/v1/exceptions/EX-1048/resolve",
            json={
                "resolution_state": "RESOLVED - ACCEPTED",
                "resolution_note": "finance trying to grab a stores case",
            },
        )
        assert resp.status_code == 403

    def test_finance_case_forbidden_for_stores(self, role_client):
        client = role_client("STORES")
        resp = client.post(
            "/v1/exceptions/EX-1049/resolve",
            json={
                "resolution_state": "RESOLVED - CREDIT NOTE",
                "resolution_note": "stores trying to grab a finance case",
            },
        )
        assert resp.status_code == 403

    def test_owner_role_can_resolve(self, role_client):
        client = role_client("STORES")
        resp = client.post(
            "/v1/exceptions/EX-1048/resolve",
            json={
                "resolution_state": "RESOLVED - ACCEPTED",
                "resolution_note": "owner resolving",
            },
        )
        assert resp.status_code == 200

    def test_admin_can_resolve_any(self, role_client):
        client = role_client("ADMIN")
        resp = client.post(
            "/v1/exceptions/EX-1049/resolve",
            json={
                "resolution_state": "RESOLVED - CREDIT NOTE",
                "resolution_note": "admin resolving",
            },
        )
        assert resp.status_code == 200


# ---------------------------------------------------------------------------
# 6. User management (ADMIN only)
# ---------------------------------------------------------------------------

class TestUserManagement:
    def test_create_user_forbidden_for_po(self, role_client):
        client = role_client("PO")
        resp = client.post(
            "/v1/users",
            json={
                "email": f"nope-{uuid.uuid4().hex[:6]}@test.local",
                "full_name": "Nope",
                "role": "STORES",
                "password": "Super-Secret-9",
            },
        )
        assert resp.status_code == 403

    def test_list_users_forbidden_for_finance(self, role_client):
        client = role_client("FINANCE")
        assert client.get("/v1/users").status_code == 403

    def test_admin_create_and_update_user(self, role_client, auth_client, rbac_users):
        client = role_client("ADMIN")
        email = f"created-{uuid.uuid4().hex[:8]}@test.local"
        resp = client.post(
            "/v1/users",
            json={"email": email, "full_name": "Created User", "role": "STORES", "password": "Super-Secret-9"},
        )
        assert resp.status_code == 201
        user = resp.json()
        assert user["role"] == "STORES"
        assert "password" not in user and "password_hash" not in user

        # Deactivate: login must now fail.
        resp = client.patch(f"/v1/users/{user['id']}", json={"is_active": False})
        assert resp.status_code == 200
        assert resp.json()["is_active"] is False
        login = auth_client.post(
            "/v1/auth/login", json={"email": email, "password": "Super-Secret-9"}
        )
        assert login.status_code == 403

        # Change role.
        resp = client.patch(f"/v1/users/{user['id']}", json={"role": "FINANCE"})
        assert resp.status_code == 200
        assert resp.json()["role"] == "FINANCE"

    def test_admin_cannot_create_invalid_role(self, role_client):
        client = role_client("ADMIN")
        resp = client.post(
            "/v1/users",
            json={
                "email": f"badrole-{uuid.uuid4().hex[:6]}@test.local",
                "full_name": "Bad Role",
                "role": "MANAGEMENT",
                "password": "Super-Secret-9",
            },
        )
        assert resp.status_code == 400

    def test_admin_can_create_two_character_role_po(self, role_client, auth_client):
        """Regression: role 'PO' is two characters and must pass validation."""
        client = role_client("ADMIN")
        email = f"po-{uuid.uuid4().hex[:8]}@test.local"
        resp = client.post(
            "/v1/users",
            json={"email": email, "full_name": "PO User", "role": "PO", "password": "Super-Secret-9"},
        )
        assert resp.status_code == 201
        assert resp.json()["role"] == "PO"
        # The new PO account can log in.
        login = auth_client.post("/v1/auth/login", json={"email": email, "password": "Super-Secret-9"})
        assert login.status_code == 200


# ---------------------------------------------------------------------------
# 6b. No public registration
# ---------------------------------------------------------------------------

class TestNoPublicRegistration:
    """Accounts are administrator-created only; self-service signup must not exist."""

    def test_register_endpoint_not_available(self, auth_client):
        resp = auth_client.post(
            "/v1/auth/register",
            json={
                "email": f"self-po-{uuid.uuid4().hex[:8]}@test.local",
                "full_name": "Self Service PO",
                "role": "PO",
                "password": "SelfService-9",
            },
        )
        assert resp.status_code in (404, 405)

    def test_bootstrap_endpoint_not_public(self, auth_client):
        resp = auth_client.post("/v1/auth/bootstrap-admin")
        assert resp.status_code == 404


# ---------------------------------------------------------------------------
# 7. Master data writes restricted to procurement (PO)
# ---------------------------------------------------------------------------

class TestMasterDataPermissions:
    def test_create_supplier_forbidden_for_stores(self, role_client):
        client = role_client("STORES")
        resp = client.post(
            "/v1/suppliers",
            json={"name": "Should Not Exist"},
        )
        assert resp.status_code == 403

    def test_create_supplier_allowed_for_po(self, role_client):
        client = role_client("PO")
        name = f"RBAC Supplier {uuid.uuid4().hex[:6]}"
        resp = client.post("/v1/suppliers", json={"name": name})
        assert resp.status_code == 201
        supplier_id = resp.json()["id"]
        # cleanup
        from apps.api.database import get_session_factory as gsf
        from apps.api.models import Supplier
        session = gsf()()
        row = session.query(Supplier).filter(Supplier.id == supplier_id).first()
        if row:
            session.delete(row)
            session.commit()
        session.close()

    def test_ai_batch_forbidden_for_stores(self, role_client):
        client = role_client("STORES")
        resp = client.post(
            "/v1/ai/reconcile", json={"documents": {}}
        )
        assert resp.status_code == 403


# ---------------------------------------------------------------------------
# 8. Audit identity recording
# ---------------------------------------------------------------------------

class TestAuditIdentity:
    @pytest.fixture
    def doc_with_extraction(self):
        session = get_session_factory()()
        doc = Document(
            document_type="PURCHASE_ORDER",
            sha256=uuid.uuid4().hex,
            file_name=f"audit-{uuid.uuid4().hex[:6]}.pdf",
            mime_type="application/pdf",
            file_size=100,
            s3_key=f"documents/purchase_order/audit-{uuid.uuid4()}.pdf",
            status="INGESTED",
        )
        session.add(doc)
        session.flush()
        extraction = DocumentExtraction(
            document_id=doc.id,
            run_number=1,
            document_type="PURCHASE_ORDER",
            extractor_version="test-1.0",
            status="COMPLETED",
            fields={"po_number": "PO-AUDIT-1"},
            line_items=[],
        )
        session.add(extraction)
        session.commit()
        session.refresh(doc)
        yield doc
        row = session.merge(doc)
        session.delete(row)
        session.commit()
        session.close()

    def test_client_supplied_identity_is_ignored(self, role_client, doc_with_extraction):
        client = role_client("PO")
        doc_id = doc_with_extraction.id

        # Claim with a forged reviewer id.
        resp = client.post(
            f"/v1/documents/{doc_id}/verification/claim",
            json={"reviewer_id": "FORGED-REVIEWER", "expected_version": 1},
        )
        assert resp.status_code == 200
        assert resp.json()["assigned_reviewer_id"] != "FORGED-REVIEWER"
        real_reviewer = resp.json()["assigned_reviewer_id"]

        # Correct a field with a forged corrected_by.
        resp = client.post(
            f"/v1/documents/{doc_id}/verification/correct-field",
            json={
                "field_name": "po_number",
                "corrected_value": "PO-AUDIT-2",
                "corrected_by": "FORGED-CORRECTOR",
                "expected_version": 2,
            },
        )
        assert resp.status_code == 200
        assert resp.json()["version"] == 3

        # The immutable correction audit trail records the authenticated user.
        resp = client.get(f"/v1/documents/{doc_id}/verification/corrections")
        assert resp.status_code == 200
        corrections = resp.json()
        assert len(corrections) == 1
        assert corrections[0]["corrected_by"] == real_reviewer
        assert corrections[0]["corrected_by"] != "FORGED-CORRECTOR"

    def test_forbidden_role_never_reaches_action(self, role_client, doc_with_extraction):
        client = role_client("FINANCE")
        resp = client.post(
            f"/v1/documents/{doc_with_extraction.id}/verification/claim",
            json={"reviewer_id": "FORGED-REVIEWER", "expected_version": 1},
        )
        assert resp.status_code == 403
