"""Recorda AI Engine package.

Provides document reading, classification, extraction, matching, and
reconciliation via the trained TF-IDF + Logistic Regression classifier and
RapidOCR backend.

Public entry points
-------------------
process_documents(paths, suppliers, buyers, as_of=None)
    One-shot: read PDFs -> classify -> extract -> match -> reconcile.
    Returns a dict with keys: transactions, documents, unlinked_documents,
    uncertain_type, unreadable, ignored, batch_has_unresolved_documents.

reconcile_documents(docs, as_of=None)
    Re-reconcile after human corrections without re-reading PDFs.
    Accepts the same document list shape that process_documents returns.
"""

from packages.ai_engine.recorda_api import process_documents, reconcile_documents, extract_documents

__all__ = ["process_documents", "reconcile_documents", "extract_documents"]
