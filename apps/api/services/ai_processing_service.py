"""AI Processing Service - wraps the Recorda AI engine package.

Provides a thin adapter between the FastAPI layer and the AI engine's
process_documents / reconcile_documents functions.

Responsibilities
----------------
- Accept uploaded file bytes, write them to a secure temp directory, and
  invoke the AI engine.
- Accept a list of supplier and buyer names (looked up from the database).
- Translate the AI engine's output dict into the shapes the API layer returns.
- Handle import errors gracefully so the rest of the application continues to
  work even when optional AI-engine dependencies (rapidocr, fitz, etc.) are
  not installed.
"""

from __future__ import annotations

import logging
import tempfile
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from apps.api.models import Supplier

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Lazy import - the AI engine has heavy optional dependencies (onnxruntime,
# rapidocr, scikit-learn).  We import at call time so a missing wheel does
# not break the entire API startup.
# ---------------------------------------------------------------------------

def _import_engine():
    try:
        from packages.ai_engine import process_documents, reconcile_documents
        return process_documents, reconcile_documents
    except ImportError as exc:
        raise AiEngineUnavailableError(
            f"Recorda AI engine dependencies are not installed: {exc}. "
            "Run: pip install pymupdf scikit-learn==1.6.1 pandas numpy "
            "rapidfuzz rapidocr onnxruntime==1.32.0 joblib pillow"
        ) from exc


class AiEngineUnavailableError(Exception):
    """Raised when the AI engine dependencies are not available."""


class AiProcessingService:
    """Service that exposes the AI engine over the FastAPI layer.

    Parameters
    ----------
    db:
        SQLAlchemy session used to look up supplier / buyer name lists.
    """

    def __init__(self, db: Session):
        self.db = db

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def process_uploaded_files(
        self,
        file_data: List[Tuple[str, bytes]],
        supplier_names: Optional[List[str]] = None,
        buyer_names: Optional[List[str]] = None,
        as_of: Optional[date] = None,
    ) -> Dict[str, Any]:
        """Process a batch of PDF files through the AI engine.

        Parameters
        ----------
        file_data:
            List of ``(filename, raw_bytes)`` tuples for each uploaded PDF.
        supplier_names:
            Optional explicit supplier name list.  When *None* the full
            supplier list from the database is used.
        buyer_names:
            Optional explicit buyer name list.  When *None* the buyer names
            are derived from purchase orders in the database.
        as_of:
            Date to use for OVERDUE / schedule checks.  Defaults to today.

        Returns
        -------
        dict
            The raw output from ``process_documents`` with an additional
            ``processed_at`` timestamp.
        """
        process_documents, _ = _import_engine()

        # Resolve name lists
        suppliers = supplier_names if supplier_names is not None else self._get_supplier_names()
        buyers = buyer_names if buyer_names is not None else self._get_buyer_names()
        effective_as_of = as_of or date.today()

        # Write uploaded bytes to a temp directory the AI engine can read
        with tempfile.TemporaryDirectory(prefix="recorda_ai_") as tmp_dir:
            paths: List[Path] = []
            for filename, data in file_data:
                safe_name = Path(filename).name  # strip any directory components
                dest = Path(tmp_dir) / safe_name
                dest.write_bytes(data)
                paths.append(dest)

            logger.info(
                "AI processing batch: %d files, %d suppliers, %d buyers, as_of=%s",
                len(paths),
                len(suppliers),
                len(buyers),
                effective_as_of,
            )

            result: Dict[str, Any] = process_documents(
                paths, suppliers, buyers, as_of=effective_as_of
            )

        result["processed_at"] = datetime.now(timezone.utc).isoformat()
        return result

    def rereconcile_after_correction(
        self,
        documents: List[Dict[str, Any]],
        as_of: Optional[date] = None,
    ) -> Dict[str, Any]:
        """Re-run reconciliation on previously extracted documents after human corrections.

        Parameters
        ----------
        documents:
            The ``documents`` list returned by a previous ``process_uploaded_files``
            call, optionally with corrections applied and ``review_reasons``
            cleared for verified items.
        as_of:
            Date anchor for OVERDUE checks.  Defaults to today.

        Returns
        -------
        dict
            Output from ``reconcile_documents``.
        """
        _, reconcile_documents = _import_engine()
        effective_as_of = as_of or date.today()

        logger.info(
            "Re-reconciling %d documents as_of=%s", len(documents), effective_as_of
        )
        return reconcile_documents(documents, as_of=effective_as_of)

    # ------------------------------------------------------------------
    # Helpers
    # ------------------------------------------------------------------

    def _get_supplier_names(self) -> List[str]:
        """Return all supplier names from the database."""
        rows = self.db.query(Supplier.name).all()
        return [r.name for r in rows]

    def _get_buyer_names(self) -> List[str]:
        """Return distinct buyer names.

        The current schema stores buyers inside verified document fields rather
        than as a first-class column, so this returns an empty list by default.
        Callers can pass ``buyer_names`` explicitly to ``process_uploaded_files``
        to supply the correct list from application context.
        """
        return []
