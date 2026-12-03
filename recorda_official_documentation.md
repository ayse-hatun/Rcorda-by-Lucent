# Recorda — Official System Architecture & Technical Documentation

**Document Status:** Finalized System Reference  
**Scope:** End-to-End Architecture, Data Flows, Inter-Service Communication, RBAC, Database Model, and Operations  
**Stack:** Next.js 14 (App Router) · FastAPI · PostgreSQL (SQLAlchemy + Alembic) · Redis · RapidOCR / PaddleOCR · ReportLab · OpenPyXL · OpenRouter AI

---

## 1. Executive Overview

**Recorda** is a 4-way procurement document reconciliation and exception management platform connecting **Procurement (`PO`)**, **Stores (`STORES`)**, **Finance (`FINANCE`)**, and **Administration (`ADMIN`)**.

It automates the lifecycle from Purchase Order creation or PDF ingestion through OCR, structured field extraction, human verification, deterministic 4-way matching (**Purchase Order ↔ Delivery Challan ↔ Goods Receipt Note ↔ Supplier Invoice**), exception resolution, and corporate reporting (AI executive reports, PDF exports, and 3-sheet `.xlsx` registers).

### Core Architectural Principles
1. **Authoritative Backend Enforcement:** The Next.js UI hides unauthorized actions using `frontend/web/src/lib/auth.ts`, while FastAPI (`apps/api/auth/roles.py`) enforces JWT authentication and role-based permissions on every `/v1/*` route.
2. **Exact Decimal Arithmetic:** Financial and quantity reconciliation (`apps/api/services/reconciliation_service.py`) uses Python `Decimal` exclusively (zero floating-point arithmetic) on **approved** `DocumentVerification` data and **confirmed** `DocumentRelationship` links.
3. **Decoupled Async Processing with Safe Fallback:** Document OCR and extraction are queued via Redis (`recorda:tasks`) to `worker.py`, with automatic inline fallback (`BACKGROUND_TASK_MODE=auto`) if Redis or the worker heartbeat is unavailable.
4. **BFF Cookie Proxy:** The browser never stores raw JWTs in `localStorage`. Next.js proxies `/api/*` requests via `frontend/web/src/app/api/[...path]/route.ts`, injecting `Authorization: Bearer <token>` from `HttpOnly` cookies.

---

## 2. System Architecture & Component Communication

```mermaid
flowchart LR
    User["Browser Client (PO / STORES / FINANCE / ADMIN)"]

    subgraph Frontend["Next.js 14 App (Port 3000)"]
        SSR["Server Components (serverApi)"]
        UI["Client Components (api.ts)"]
        Proxy["BFF Proxy (/api/[...path]/route.ts)"]
    end

    subgraph Backend["FastAPI Service (Port 8000)"]
        Middleware["CORS + Cache Invalidation Middleware"]
        Routes["/v1/* Routers + Auth Dependencies"]
        Services["Domain Services (Workflow, Recon, Excel, AI)"]
        OCR_Ext["Packages (RapidOCR, Extractors, AI Engine)"]
    end

    subgraph Infra["State, Queue & External Services"]
        PG[("PostgreSQL (SQLAlchemy + Alembic)")]
        Redis[("Redis (Cache + recorda:tasks Queue)")]
        Worker["Background Worker (worker.py)"]
        Storage["Object Storage (Local FS / S3)"]
        OpenRouter["OpenRouter LLM API"]
    end

    User -->|"Page Navigation"| SSR
    User -->|"Client Actions"| UI
    UI -->|"/api/v1/*"| Proxy
    SSR -->|"Direct HTTP + Cookie"| Routes
    Proxy -->|"Bearer JWT + Cookies"| Middleware
    Middleware --> Routes
    Routes --> Services
    Services --> OCR_Ext
    Services --> PG
    Services --> Redis
    Services --> Storage
    Services -->|"Report Generation"| OpenRouter
    Routes -->|"enqueue_task (recorda:tasks)"| Redis
    Redis -->|"dequeue_task"| Worker
    Worker -->|"process_document"| PG
    Worker -->|"read file"| Storage
    Worker -->|"heartbeat (60s TTL)"| Redis
```

### How Each Layer Communicates

| Source | Target | Mechanism | Details |
| :--- | :--- | :--- | :--- |
| **Browser** | **Next.js App** | HTTPS / HTTP (`:3000`) | Server Components fetch initial data via `serverApi` (`frontend/web/src/lib/server-api.ts`); interactive actions call `api.ts` against `/api/v1/*`. |
| **Next.js BFF Proxy** | **FastAPI API** | HTTP (`API_INTERNAL_URL` / `:8000`) | `frontend/web/src/app/api/[...path]/route.ts` reads the `HttpOnly` access-token cookie, attaches `Authorization: Bearer <jwt>`, forwards `cookie` and `set-cookie` headers (for refresh token rotation), and disables caching (`no-store`). |
| **FastAPI Middleware** | **Redis Cache** | `invalidate_prefix()` | `invalidate_mutation_caches` in `apps/api/main.py` automatically clears `"dashboard:"`, `"documents:"`, `"suppliers:"`, and `"purchase-orders:"` cache keys after any successful `POST`, `PUT`, `PATCH`, or `DELETE`. |
| **FastAPI Routes** | **Worker (`worker.py`)** | Redis List (`recorda:tasks`) | `enqueue_task("process_document", {"document_id": ...})` in `apps/api/queue.py` pushes JSON jobs when `recorda:worker:heartbeat` exists in Redis; otherwise runs `process_document()` inline. |
| **Worker (`worker.py`)** | **PostgreSQL & Storage** | SQLAlchemy + `StorageBackend` | Pulls the uploaded PDF/image from local filesystem (`data/storage`) or S3, runs OCR + structured extraction, writes `OcrRun`, `DocumentExtraction`, `DocumentVerification`, and updates `Case.po_number`. |
| **AI Report Service** | **OpenRouter API** | HTTPS (`OPENROUTER_API_KEY`) | `apps/api/services/ai_report_service.py` compiles DB metrics (`build_report_context`) and sends a structured prompt to OpenRouter, returning Markdown (or a deterministic fallback report if no key is configured). |

---

## 3. Role-Based Access Control (RBAC)

Only four roles participate in authorization (`apps/api/auth/roles.py` and `frontend/web/src/lib/auth.ts`):

| Capability / Resource | `PO` (Procurement) | `STORES` | `FINANCE` | `ADMIN` |
| :--- | :---: | :---: | :---: | :---: |
| **Create / Resubmit Built-in PO** | Yes | No | No | Yes |
| **Approve / Reject Built-in PO** | No | No | Yes | Yes |
| **Purchase Order (`PURCHASE_ORDER`) Upload & Review** | Yes | No | No | Yes |
| **Delivery Challan (`DELIVERY_CHALLAN`) Upload & Review** | No | Yes | No | Yes |
| **Goods Receipt Note (`GOODS_RECEIPT_NOTE`) Upload & Review** | No | Yes | No | Yes |
| **Supplier Invoice (`SUPPLIER_INVOICE`) Upload & Review** | Yes | No | Yes | Yes |
| **Batch Upload All 4 Docs (`?all=1`)** | No | No | No | Yes |
| **Run Case Reconciliation** | Yes | Yes | Yes | Yes |
| **Close Case (`MATCHED` / Override)** | No | No | Yes | Yes |
| **View Raw OCR Runs** | No | No | Yes | Yes |
| **AI Reports & Excel Register (`.xlsx`)** | No | No | Yes | Yes |
| **User Management & Workspace Reset** | No | No | No | Yes |

### Exception Ownership Mapping (`EXCEPTION_TYPE_ROLES`)
- **`PO`:** `MISSING_PO`, `SUPPLIER_MISMATCH`, `UNMATCHED_LINE_ITEM`, `DOCUMENT_NOT_LINKED`, `MATCHING_ERROR`
- **`STORES`:** `OVER_BILLED_QUANTITY`, `QUANTITY_OVERBILL`, `QUANTITY_SHORTAGE`, `OVER_DELIVERED`, `UNDER_DELIVERED`, `PARTIAL_DELIVERY`, `REJECTED_GOODS_BILLED`, `MISSING_GRN`, `MISSING_DC`
- **`FINANCE`:** `PRICE_VARIANCE`, `CALCULATION_DISCREPANCY`, `CALCULATION_MISMATCH`, `TAX_DISCREPANCY`, `TOTAL_MISMATCH`, `DUPLICATE_INVOICE`, `MISSING_INVOICE`, `NON_USD_CURRENCY`
- **`ADMIN`:** Full access across all exception types.

---

## 4. End-to-End Business & Data Flows

### 4.1 Built-In Purchase Order → Case Initiation Flow

Procurement creates a Purchase Order in `/purchase-orders`; Finance approval automatically initiates the Case and generates a verified vector PO PDF.

```mermaid
sequenceDiagram
    actor PO as Procurement (PO)
    actor FIN as Finance (FINANCE)
    participant API as FastAPI (/v1/purchase-orders)
    participant PDF as po_generator_service
    participant Store as Object Storage
    participant DB as PostgreSQL

    PO->>API: POST /v1/purchase-orders (items, PKR/USD)
    API->>DB: Save PurchaseOrder (status = SUBMITTED)
    FIN->>API: POST /v1/purchase-orders/{id}/approve
    API->>DB: Create Case (status = OPEN)
    API->>PDF: generate_po_pdf(...)
    PDF-->>API: Vector PDF bytes
    API->>Store: put_object(documents/purchase_order/{doc_id}.pdf)
    API->>DB: Create Document (APPROVED) + DocumentExtraction + DocumentVerification
    API->>DB: Record PurchaseOrderReview (APPROVED) + CaseAuditEvent
    API-->>FIN: 200 OK (Case Started)
```

> **Rejection & Revision:** If Finance calls `POST /v1/purchase-orders/{id}/reject`, status moves to `REJECTED`. Procurement edits and calls `PUT /v1/purchase-orders/{id}/resubmit` (which validates currency `PKR`/`USD`, increments `revision_number`, and records an immutable `PurchaseOrderReview` snapshot).

---

### 4.2 Document Ingestion, Async OCR, Extraction & Human Review

When documents are uploaded (individually by department or via Admin batch upload `/upload?all=1`):

```mermaid
sequenceDiagram
    actor User as Authenticated User
    participant API as FastAPI (/v1/documents/upload)
    participant Store as Object Storage
    participant Redis as Redis (recorda:tasks)
    participant Worker as worker.py
    participant OCR as DocumentOcrService
    participant Ext as DocumentExtractionService
    participant DB as PostgreSQL
    participant UI as ReviewWorkspace

    User->>API: POST /v1/documents/upload (file, case_id, type/AUTO)
    API->>Store: Save binary file (SHA-256 checksum)
    API->>DB: Insert Document (status = INGESTED)
    API->>Redis: enqueue_task("process_document", document_id)
    API-->>User: 201 Created (document_id, classifier confidence)

    Redis->>Worker: dequeue_task()
    Worker->>OCR: run_ocr(document_id)
    OCR->>Store: Read PDF/Image
    OCR->>DB: Save OcrRun + OcrPageResult (RapidOCR / PaddleOCR)
    Worker->>Ext: extract_document(document_id)
    Ext->>DB: Save DocumentExtraction + ExtractedDocumentData + DocumentVerification (PENDING)
    Ext->>DB: Populate Case.po_number if missing

    User->>UI: Open /documents/{id}/review
    UI->>API: Review extracted fields + OCR text
    User->>API: Approve verification (DocumentVerification -> APPROVED)
    Note over UI: In Admin batch mode (?docs=...), approving auto-advances to the next document
```

---

### 4.3 Case Status & 4-Way Reconciliation State Machine

`CaseWorkflowService` (`apps/api/services/case_workflow_service.py`) coordinates document readiness, matching, reconciliation, exception creation, replacement claims, and case closure.

```mermaid
stateDiagram-v2
    [*] --> OPEN: Case created / PO approved
    OPEN --> OPEN: Documents uploaded & verified
    OPEN --> MATCHED: Reconcile PASS (all 4 docs approved, zero discrepancies)
    OPEN --> EXCEPTION: Reconcile FAIL / WARNING (discrepancies found)
    EXCEPTION --> OPEN: Fix & Review Again / Approved Claim Replacement
    EXCEPTION --> MATCHED: Re-reconcile PASS after corrections
    MATCHED --> CLOSED: Finance / Admin closes case
    EXCEPTION --> CLOSED: Finance / Admin closes with override reason
    CLOSED --> [*]
```

#### How 4-Way Reconciliation Works (`reconciliation_service.py` + `matching_service.py`)
1. **Verification Gate:** Every document in the Case must have an `APPROVED` `DocumentVerification` record.
2. **Document Linking (`DocumentMatchingService`):** Matches DC, GRN, and Supplier Invoice to the Case's Purchase Order by PO reference, supplier identity, and line items, recording `DocumentRelationship` rows.
3. **Deterministic Checks (Exact `Decimal`):**
   - **Quantity Checks:** Ordered (`PO`) vs Dispatched (`DC`) vs Accepted/Received (`GRN`) vs Billed (`Invoice`).
   - **Price & Tax Checks:** Unit price variance, line-item math, subtotal/tax/grand total consistency, currency consistency.
   - **Duplicate Invoice Guard:** Detects duplicate invoice numbers across cases.
4. **Exception Creation (`ReconciliationExceptionService`):** Any `ReconciliationDiscrepancy` generates routed `ReconciliationException` items assigned to `PO`, `STORES`, or `FINANCE` based on `EXCEPTION_TYPE_ROLES`.
5. **Document Replacement Claims (`case_claims.py`):** Non-admin users can request replacement of a verified document (`CaseReviewClaim`); `ADMIN` approves or rejects the claim, unlocking deletion/re-upload of that document.

---

### 4.4 Corporate Reporting & Excel Export Data Flow

Both the **AI Reports** (`/v1/ai-reports/generate`, `/v1/ai-reports/export-pdf`) and **Corporate Excel Register** (`/v1/ai-reports/export-excel`) support **both** workflows seamlessly:
- **Built-in POs:** Reads `PurchaseOrder` and `Supplier` records directly.
- **Uploaded-PDF POs:** Falls back via `resolve_case_po_info()` (`apps/api/services/cases_excel_service.py`) to the Case's `PURCHASE_ORDER` (and `SUPPLIER_INVOICE`) `DocumentVerification.verified_fields`, `DocumentExtraction.fields`, and `ExtractedDocumentData.fields`.

**Excel Workbook Structure (`generate_cases_excel`):**
1. **Sheet 1 — `Executive Summary`:** Period/filter metadata, KPI totals (total cases, matched/closed, exceptions, total PO value in PKR, open financial exposure).
2. **Sheet 2 — `Cases Register`:** Filterable corporate register (`Case Number`, `PO Number`, `Supplier`, `Case Status`, `PO Amount`, `Currency`, timestamps, close metadata, document completeness flags, reconciliation status, discrepancy/exception counts, and `=SUM(...)` total formula). Formula-injection sanitized via `_safe_text()`.
3. **Sheet 3 — `Exceptions Detail`:** Itemized exceptions with severity, financial impact, owner department, and resolution status.

---

## 5. Core Database Data Model

```mermaid
erDiagram
    USERS ||--o{ REFRESH_TOKENS : "has"
    SUPPLIERS ||--o{ PURCHASE_ORDERS : "supplies"
    SUPPLIERS ||--o{ DOCUMENTS : "linked_to"
    PURCHASE_ORDERS ||--|{ PURCHASE_ORDER_ITEMS : "contains"
    PURCHASE_ORDERS ||--o{ PURCHASE_ORDER_REVIEWS : "audit_trail"
    PURCHASE_ORDERS ||--o| CASES : "initiates"
    CASES ||--o{ DOCUMENTS : "holds"
    CASES ||--o{ CASE_AUDIT_EVENTS : "logs"
    CASES ||--o{ CASE_REVIEW_CLAIMS : "tracks"
    CASES ||--o| RECONCILIATION_RUNS : "latest_run"
    DOCUMENTS ||--o{ OCR_RUNS : "has"
    DOCUMENTS ||--o{ DOCUMENT_EXTRACTIONS : "versioned"
    DOCUMENTS ||--o| EXTRACTED_DOCUMENT_DATA : "latest"
    DOCUMENTS ||--o{ DOCUMENT_VERIFICATIONS : "reviewed_by"
    RECONCILIATION_RUNS ||--o{ RECONCILIATION_DISCREPANCIES : "produces"
    RECONCILIATION_RUNS ||--o{ RECONCILIATION_EXCEPTIONS : "routes"
```

---

## 6. FastAPI Endpoint Surface (`apps/api/main.py`)

| Prefix | Router Module | Purpose |
| :--- | :--- | :--- |
| `/health` | `health.py` | Liveness & DB/Redis connectivity check |
| `/v1/auth` | `auth.py` | Login, refresh token rotation, logout, `/me` |
| `/v1/users` | `users.py` | Admin user CRUD, role/status updates, `/reset-workspace` |
| `/v1/cases` | `cases.py` | Case CRUD, reconcile, review-again, close, document delete |
| `/v1/review-claims` | `case_claims.py` | Replacement claim request & Admin approval/rejection |
| `/v1/purchase-orders` | `purchase_orders.py` | Built-in PO create, approve (PDF + Case), reject, resubmit, audit trail |
| `/v1/suppliers` | `suppliers.py` | Supplier master data CRUD |
| `/v1/documents` | `documents.py`, `verifications.py`, `matching.py`, `reconciliation.py` | Upload, file download/preview, OCR runs, extractions, verification workflow, matching, reconciliation |
| `/v1/uploads` | `uploads.py` | Upload helpers & validation |
| `/v1/reconciliation-exceptions` | `reconciliation_exceptions.py` | Exception listing, assignment, resolution |
| `/v1/exceptions` | `exceptions.py` | Legacy exception endpoints |
| `/v1/dashboard` | `dashboard.py` | Aggregated KPIs & classifier metrics (Redis cached) |
| `/v1/reports` | `reporting.py` | Reconciliation run reports |
| `/v1/ai-reports` | `ai_reports.py` | AI Markdown report generation, PDF export, Excel `.xlsx` export |
| `/v1/ai` | `ai_processing.py` | AI processing triggers |
| `/v1/delivery-schedules` | `delivery_schedules.py` | Delivery schedule tracking |

---

## 7. Operational Runbook & Configuration

### Key Environment Variables (`.env` / `apps/api/config.py`)
- **Database:** `DATABASE_URL` (PostgreSQL connection string; migrations in `migrations/versions/`)
- **Cache & Queue:** `REDIS_URL` (e.g. `redis://localhost:6379/0`), `CACHE_ENABLED`, `CACHE_TTL_SECONDS`, `BACKGROUND_TASK_MODE` (`auto` | `inline` | `redis`)
- **Auth:** `JWT_SECRET`, `JWT_ALGORITHM` (`HS256`), `ADMIN_EMAIL`, `ADMIN_PASSWORD` (bootstrapped on API startup)
- **Storage:** `STORAGE_BACKEND` (`filesystem` | `s3`), `STORAGE_DIR` (defaults to `data/storage`)
- **AI Reports:** `OPENROUTER_API_KEY`
- **Frontend Proxy:** `API_INTERNAL_URL` / `NEXT_PUBLIC_API_BASE_URL` (defaults to `http://localhost:8000`)

### Running the Full Stack Locally
1. **Backend API (`:8000`):** `.\.venv\Scripts\python.exe run_backend.py`
2. **Background Worker:** `.\.venv\Scripts\python.exe worker.py`
3. **Frontend (`:3000`):** `npm run dev` (inside `frontend/web`)
4. **Verification:**
   - Backend tests: `.\.venv\Scripts\python.exe -m pytest -q` (configured via `pytest.ini` to run `tests/` and exclude `extra/`)
   - Frontend typecheck: `npx tsc --noEmit` (inside `frontend/web`)
