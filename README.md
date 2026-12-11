<div align="center">
 
# Recorda
### AI-POWERED PROCUREMENT VERIFICATION & FINANCIAL RECONCILIATION

**One record trail. Clear decisions.**

A structured procurement audit workflow connecting document
intelligence, human verification, deterministic matching, and
discrepancy management.

[Features](#-core-capabilities) · [Workflow](#-how-recorda-works) ·
[Architecture](#-architecture) · [Getting Started](#-getting-started) ·
[API](#-api-reference)
 </div>

------------------------------------------------------------------------

## Overview

Recorda is an automated procurement audit and financial reconciliation
platform. It verifies consistency across four key purchasing documents:

  Document             Abbreviation   Purpose
  -------------------- -------------- ----------------------------------
  Purchase Order       **PO**         What was ordered
  Delivery Challan     **DC**         What was dispatched or delivered
  Goods Receipt Note   **GRN**        What was received and recorded
  Supplier Invoice     **INV**        What the supplier billed

Recorda brings these records into a connected workflow: documents are
ingested and processed, extracted information is reviewed by a person,
approved records are linked, and deterministic reconciliation rules
identify discrepancies.

## ✨ Core Capabilities

```{=html}
<table>
```
```{=html}
<tr>
```
```{=html}
<td width="50%" valign="top">
```
### 📄 Document Ingestion & Storage

-   PDF and image document uploads
-   SHA-256 duplicate detection
-   Local filesystem or S3-compatible storage abstraction
-   Multi-page PDF splitting
-   OCR text extraction with bounding-box provenance

```{=html}
</td>
```
```{=html}
<td width="50%" valign="top">
```
### 🧠 Extraction & Human Verification

-   Classification and structured extraction for PO, DC, GRN, and
    invoices
-   Field and line-item review
-   Approve, reject, and resubmit workflows
-   Concurrency-safe review with optimistic locking
-   Audit history for corrections and decisions

```{=html}
</td>
```
```{=html}
</tr>
```
```{=html}
<tr>
```
```{=html}
<td width="50%" valign="top">
```
### ⚙️ Deterministic Reconciliation

-   2-way, 3-way, and 4-way matching
-   Confirmed document relationship chains
-   Exact financial calculations using Python `Decimal`
-   Configured tolerance and variance checks
-   Quantity, price, delivery, and document discrepancy detection

```{=html}
</td>
```
```{=html}
<td width="50%" valign="top">
```
### 🔎 Exception Management & Reporting

-   Lifecycle-managed reconciliation exceptions
-   Financial exposure calculations
-   Exception review and resolution
-   Dashboard metrics and discrepancy summaries
-   Executive audit reports and structured exports

```{=html}
</td>
```
```{=html}
</tr>
```
```{=html}
</table>
```

------------------------------------------------------------------------

## 🖥️ Product Preview

Explore the Recorda interface and its procurement audit workflow.

### Dashboard

![Recorda
Dashboard](https://github.com/user-attachments/assets/b0be219f-8ff3-4813-9da8-2be9d7b68bf6)

### Document Processing & Review

```{=html}
<p align="center">
```
`<img src="https://github.com/user-attachments/assets/21ca9d9d-581e-44df-a082-17f09ca0dd96" alt="Recorda document processing interface" width="48%">`{=html}
`<img src="https://github.com/user-attachments/assets/a9cdc897-d9ee-47c0-8518-81ff7caf8911" alt="Recorda verification interface" width="48%">`{=html}
```{=html}
</p>
```
### Reconciliation & Audit

```{=html}
<p align="center">
```
`<img src="https://github.com/user-attachments/assets/d0c9f02a-f4d5-4944-b9e0-694d0d5f2cc8" alt="Recorda reconciliation interface" width="48%">`{=html}
`<img src="https://github.com/user-attachments/assets/91c79216-4cb4-4f8d-86d2-a8285fb67374" alt="Recorda audit overview" width="48%">`{=html}
```{=html}
</p>
```

------------------------------------------------------------------------

## 🔄 How Recorda Works

``` mermaid
flowchart TD
    A["Upload PO, DC, GRN & Invoice"] --> B["Document Storage"]
    B --> C["OCR & Document Classification"]
    C --> D["Structured Data Extraction"]
    D --> E["Human Verification Gate"]
    E -->|Approved| F["Document Relationship Matching"]
    E -->|Rejected / Needs Correction| G["Correction & Resubmission"]
    G --> E
    F --> H["2-Way / 3-Way / 4-Way Matching"]
    H --> I["Deterministic Reconciliation"]
    I --> J["Discrepancy Detection"]
    J --> K["Exception Management"]
    K --> L["Audit Reports & Dashboard Metrics"]
```

### Matching Models

  -----------------------------------------------------------------------
  Matching Type           Documents Compared      What It Checks
  ----------------------- ----------------------- -----------------------
  **2-way**               PO ↔ INV                Ordered quantities and
                                                  invoiced values

  **3-way**               PO ↔ GRN ↔ INV          Ordered, received, and
                                                  billed quantities

  **4-way**               PO ↔ DC ↔ GRN ↔ INV     Order, dispatch,
                                                  receipt, and invoice
                                                  consistency
  -----------------------------------------------------------------------

Recorda manages document relationships through explicit links:

-   `DC → PO`
-   `GRN → PO & DC`
-   `INV → PO`

Only approved verification records and confirmed relationship chains are
eligible for reconciliation.

------------------------------------------------------------------------

## 🔍 Discrepancy Detection

Recorda identifies inconsistencies across transaction chains and
converts findings into manageable exceptions.

### Quantity & Delivery

-   `OVER_BILLED_QUANTITY`
-   `UNDER_DELIVERED`
-   `OVER_DELIVERED`
-   `PARTIAL_DELIVERY`
-   `REJECTED_GOODS_BILLED`

### Financial

-   `PRICE_VARIANCE`
-   `CALCULATION_DISCREPANCY`
-   `TAX_DISCREPANCY`
-   `TOTAL_MISMATCH`

### Document & Relationship

-   `MISSING_PO`
-   `MISSING_GRN`
-   `MISSING_DC`
-   `UNMATCHED_LINE_ITEM`
-   `SUPPLIER_MISMATCH`
-   `NON_USD_CURRENCY`

------------------------------------------------------------------------

## 💱 Currency & Tax Scope

-   **Supported currencies:** USD and PKR.
-   **Financial precision:** Monetary and quantity calculations use
    Python `Decimal`, not binary floating-point arithmetic.
-   **Tax scope:** Tax calculation and tax-inclusive reconciliation are
    not currently included in the supported reconciliation workflow.
-   **Other currencies:** Unsupported currencies are flagged for review.

> Currency support does not imply tax calculation support. Tax-related
> fields and discrepancy handling should not be interpreted as a
> complete tax calculation or tax compliance feature.

------------------------------------------------------------------------

## 🛡️ Business Rules & Safeguards

  -------------------------------------------------------------------------------
  Rule                                Enforcement
  ----------------------------------- -------------------------------------------
  **Approved data gate**              Only documents with
                                      `DocumentVerification.status == APPROVED`
                                      can be reconciled.

  **Confirmed relationships**         Only `CONFIRMED` document relationship
                                      chains are used for reconciliation.

  **Exact arithmetic**                Python `Decimal` is used for financial and
                                      quantity calculations.

  **Currency validation**             USD and PKR are supported; unsupported
                                      currencies are flagged.

  **Review traceability**             Verification decisions and field
                                      corrections are recorded in audit trails.

  **Exception lifecycle**             Discrepancies move through explicit
                                      lifecycle states and require traceable
                                      resolution.
  -------------------------------------------------------------------------------

### Verification Lifecycle

``` text
PENDING_REVIEW
      |
      v
  IN_REVIEW
   /     \
  v       v
APPROVED REJECTED
             |
             v
        RESUBMITTED
```

### Exception Lifecycle

``` text
OPEN → UNDER_REVIEW → RESOLVED
                   ↘ REJECTED
                   ↘ REOPENED
```

------------------------------------------------------------------------

## 🏗️ Architecture

Recorda uses a modular backend structure that separates API routing,
domain services, and core processing packages.

``` text
Recorda/
│
├── apps/
│   └── api/
│       ├── main.py
│       ├── models.py
│       ├── schemas.py
│       ├── database.py
│       ├── config.py
│       ├── storage.py
│       ├── routes/
│       └── services/
│
├── packages/
│   ├── ocr/
│   ├── classification/
│   ├── extraction/
│   └── reconciliation/
│
├── migrations/
│
├── tests/
│
├── requirements.txt
├── requirements-dev.txt
└── .env.example
```

### Architectural Responsibilities

  -----------------------------------------------------------------------
  Component                           Responsibility
  ----------------------------------- -----------------------------------
  `apps/api`                          FastAPI application, endpoints,
                                      database models, schemas, and
                                      domain services

  `packages/ocr`                      OCR engine wrappers and text
                                      extraction

  `packages/classification`           Document classification interfaces

  `packages/extraction`               Structured PO, DC, GRN, and invoice
                                      extraction

  `packages/reconciliation`           Core matching and reconciliation
                                      logic

  `migrations`                        PostgreSQL schema versioning
                                      through Alembic

  `tests`                             Unit, integration, and end-to-end
                                      workflow tests
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## 🧰 Technology Stack

  Layer                  Technology
  ---------------------- ------------------------------------------
  Language               Python 3.13+ / 3.14
  API Framework          FastAPI
  ASGI Server            Uvicorn
  Database               PostgreSQL / Supabase
  ORM                    SQLAlchemy 2.0
  Migrations             Alembic
  Data Validation        Pydantic v2
  Storage                Local filesystem / S3-compatible storage
  Financial Arithmetic   Python `Decimal`
  Testing                pytest, Starlette TestClient

------------------------------------------------------------------------

## 🚀 Getting Started

### Prerequisites

-   Python 3.13 or later
-   PostgreSQL database instance or Supabase project
-   Git

### 1. Clone the repository

``` bash
git clone <repository-url>
cd Recorda
```

### 2. Create and activate a virtual environment

``` bash
python -m venv .venv
```

**Windows**

``` powershell
.venv\Scripts\activate
```

**Linux / macOS**

``` bash
source .venv/bin/activate
```

### 3. Install dependencies

``` bash
pip install -r requirements.txt
pip install -r requirements-dev.txt
```

### 4. Configure environment variables

Copy the example environment file:

``` bash
# Linux / macOS
cp .env.example .env

# Windows PowerShell
Copy-Item .env.example .env
```

Configure the application and database connection in `.env`:

``` env
APP_ENV=development
API_HOST=127.0.0.1
API_PORT=8000
DATABASE_URL=postgresql://user:password@host:5432/dbname
```

Use your own database credentials. Do not commit secrets or production
credentials to the repository.

### 5. Apply database migrations

``` bash
alembic upgrade head
```

### 6. Start the API server

``` bash
uvicorn apps.api.main:app --reload --host 127.0.0.1 --port 8000
```

The API will be available at:

-   **API:** `http://127.0.0.1:8000`
-   **Interactive Swagger documentation:** `http://127.0.0.1:8000/docs`

------------------------------------------------------------------------

## 📡 API Reference

  -------------------------------------------------------------------------------------------------------
  Module            Method            Endpoint                                          Description
  ----------------- ----------------- ------------------------------------------------- -----------------
  Health            `GET`             `/health`                                         API and database
                                                                                        health check

  Documents         `POST`            `/v1/documents/upload`                            Upload PDF or
                                                                                        image with
                                                                                        SHA-256
                                                                                        deduplication

  Documents         `GET`             `/v1/documents/{id}`                              Retrieve document
                                                                                        metadata

  OCR               `POST`            `/v1/documents/{id}/ocr`                          Trigger OCR
                                                                                        extraction

  Extraction        `POST`            `/v1/documents/{id}/extract`                      Trigger
                                                                                        structured data
                                                                                        extraction

  Verification      `GET`             `/v1/documents/{id}/verification`                 Retrieve
                                                                                        verification
                                                                                        session

  Verification      `POST`            `/v1/documents/{id}/verification/approve`         Approve verified
                                                                                        fields

  Verification      `POST`            `/v1/documents/{id}/verification/reject`          Reject
                                                                                        verification with
                                                                                        a reason

  Verification      `POST`            `/v1/documents/{id}/verification/resubmit`        Resubmit a
                                                                                        rejected document

  Verification      `POST`            `/v1/documents/{id}/verification/correct-field`   Correct a field
                                                                                        with audit
                                                                                        history

  Matching          `POST`            `/v1/documents/{id}/match`                        Execute document
                                                                                        relationship
                                                                                        matching

  Relationships     `GET`             `/v1/documents/{id}/relationships`                Inspect document
                                                                                        relationships

  Reconciliation    `POST`            `/v1/documents/{id}/reconcile`                    Run 2-way, 3-way,
                                                                                        or 4-way
                                                                                        reconciliation

  Reconciliation    `GET`             `/v1/documents/{id}/reconciliations/latest`       Retrieve latest
                                                                                        reconciliation
                                                                                        findings

  Exceptions        `GET`             `/v1/reconciliation-exceptions`                   Query
                                                                                        reconciliation
                                                                                        exceptions

  Exceptions        `PATCH`           `/v1/reconciliation-exceptions/{id}/status`       Update exception
                                                                                        status

  Exceptions        `POST`            `/v1/reconciliation-exceptions/{id}/resolve`      Resolve an
                                                                                        exception with an
                                                                                        audit note

  Dashboard         `GET`             `/v1/dashboard/metrics`                           Retrieve KPIs and
                                                                                        discrepancy
                                                                                        summaries

  Reports           `GET`             `/v1/reports/reconciliation-runs/{id}`            Retrieve a
                                                                                        financial
                                                                                        reconciliation
                                                                                        audit report
  -------------------------------------------------------------------------------------------------------

For request and response schemas, use the interactive API documentation
at `/docs`.

------------------------------------------------------------------------

## 🧪 Testing

Run the complete test suite:

``` bash
pytest
```

Run the end-to-end reconciliation workflow tests:

``` bash
pytest tests/test_end_to_end_workflow.py -v
```

------------------------------------------------------------------------

## 🎯 Project Focus

Recorda is designed around a clear principle: extracted data should not
automatically become trusted financial data.

By combining OCR and structured extraction with human approval,
confirmed document relationships, deterministic reconciliation, and
traceable exception handling, Recorda creates a more controlled
procurement audit workflow.

**From document processing to financial accountability.**

------------------------------------------------------------------------

 <div align="center">
   
# RECORDA AI

**One record trail. Clear decisions.**

Built to make procurement verification more structured, traceable, and
accountable.
</div>
