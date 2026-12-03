"""Document content validation service.

Runs fast pre-storage checks on uploaded file bytes to decide whether
the file looks like a procurement document before it is accepted.

Three layers
------------
1. Text extraction  - pull raw text from the PDF/image bytes in memory
                      (no storage write required, so failures are cheap).
2. Procurement gate - verify that the text contains at least some
                      procurement language (line items, amounts, PO
                      references, etc.).  Rejects obvious non-documents
                      such as transcripts, ID cards, or blank pages.
3. Classifier check - run the trained model on the extracted text and
                       compare the prediction against the type the user
                       declared.  A mismatch is a WARNING, not a hard block,
                       because the model is not perfect and the user knows
                       best.  A UNKNOWN prediction (no procurement patterns)
                       is a HARD BLOCK.
4. OCR evidence check - when the PDF is scanned or the file is an image,
                       OCR the page and cross-check its markers against the
                       declared and predicted types, so a wrong model
                       prediction cannot silently pass.


All results are returned as a ``DocumentValidationResult`` dataclass so
the caller can decide how to surface them (HTTP 400, 422, or a soft
warning on the response object).
"""

from __future__ import annotations

import io
import logging
import re
from dataclasses import dataclass, field
from typing import List, Optional

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Minimum thresholds
# ---------------------------------------------------------------------------

# Minimum number of characters we expect from a valid, readable document page.
MIN_TEXT_CHARS = 80

# Minimum number of distinct procurement keyword hits across the whole document.
MIN_PROCUREMENT_HITS = 2

# Confidence below which a classifier prediction is treated as UNKNOWN.
MIN_CLASSIFIER_CONFIDENCE = 0.35

# ---------------------------------------------------------------------------
# Procurement keyword dictionary
# Every real PO, invoice, challan or GRN will contain several of these.
# A document that hits fewer than MIN_PROCUREMENT_HITS is not a procurement doc.
# ---------------------------------------------------------------------------

_PROCUREMENT_PATTERNS: List[str] = [
    # Identifiers
    r"\bpurchase\s*order\b", r"\bp\.?\s*o\.?\s*[\#\:]?\s*[\w\-]+",
    r"\binvoice\s*(no|number|#|:)?\b", r"\bgrn\b", r"\bgoods\s+receipt\b",
    r"\bdelivery\s+challan\b", r"\bdc\s*(no|number|#|:)?\b",
    # Parties
    r"\bsupplier\b", r"\bvendor\b", r"\bbuyer\b", r"\bbill\s+to\b",
    r"\bship\s+to\b", r"\bdeliver\s+to\b",
    # Financial
    r"\bunit\s*price\b", r"\btotal\s+amount\b", r"\bgrand\s+total\b",
    r"\bsubtotal\b", r"\btax\b", r"\bvat\b", r"\bgst\b",
    r"\bamount\s+due\b", r"\bdue\s+date\b", r"\bpayment\s+terms?\b",
    # Logistics
    r"\bquantity\b", r"\bqty\b", r"\bdispatched\b", r"\bdelivered\b",
    r"\baccepted\b", r"\brejected\b", r"\bline\s+item\b",
    r"\bsku\b", r"\bitem\s+code\b", r"\bdescription\b",
    # Date patterns that look financial
    r"\border\s+date\b", r"\binvoice\s+date\b", r"\bdelivery\s+date\b",
]

_COMPILED = [re.compile(p, re.IGNORECASE) for p in _PROCUREMENT_PATTERNS]

# Patterns that signal a clearly NON-procurement document
_NON_PROCUREMENT_PATTERNS: List[str] = [
    r"\bdegree\s+certificate\b", r"\bdiploma\b", r"\btranscript\b",
    r"\bdomicile\b", r"\bnational\s+identity\b", r"\bpassport\b",
    r"\bdriving\s+licen[sc]e\b", r"\bmarriage\s+certificate\b",
    r"\bbirth\s+certificate\b", r"\baadhar\b", r"\bcnic\b",
    r"\bmedical\s+report\b", r"\bprescription\b",
    r"\bresume\b|\bcurriculum\s+vitae\b|\bcv\b",
    r"\bletter\s+of\s+intent\b", r"\bcontract\s+of\s+employment\b",
    r"\baffidavit\b", r"\bpower\s+of\s+attorney\b",
]
_NON_COMPILED = [re.compile(p, re.IGNORECASE) for p in _NON_PROCUREMENT_PATTERNS]

# Type-specific markers read from the OCR/digital text.  They are a second,
# independent opinion on the document type: the model can be wrong, but the
# words printed on the page are not.
_TYPE_MARKERS = {
    "PURCHASE_ORDER": [
        r"\bpurchase\s+order\b", r"\bpo\s*(?:no|number|#)\b", r"\border\s+date\b",
    ],
    "DELIVERY_CHALLAN": [
        r"\bdelivery\s+challan\b", r"\bdc\s*(?:no|number|#)\b", r"\bdispatched\b",
    ],
    "GOODS_RECEIPT_NOTE": [
        r"\bgoods\s+receipt\b", r"\bgrn\b", r"\baccepted\b",
    ],
    "SUPPLIER_INVOICE": [
        r"\binvoice\s*(?:no|number|date)?\b", r"\bbill\s+to\b", r"\bamount\s+due\b",
    ],
}
_TYPE_MARKER_PATTERNS = {
    kind: [re.compile(p, re.IGNORECASE) for p in patterns]
    for kind, patterns in _TYPE_MARKERS.items()
}
_TYPE_LABELS = {
    "PURCHASE_ORDER": "Purchase Order",
    "DELIVERY_CHALLAN": "Delivery Challan",
    "GOODS_RECEIPT_NOTE": "Goods Receipt Note",
    "SUPPLIER_INVOICE": "Supplier Invoice",
}

_OCR_ENGINE = None

_CLASSIFIER_MODEL = None
_CLASSIFIER_LOAD_ATTEMPTED = False
_CLASSIFIER_LOAD_ERROR: Optional[str] = None

_AI_LABEL_MAP = {
    "PO": "PURCHASE_ORDER",
    "DC": "DELIVERY_CHALLAN",
    "GRN": "GOODS_RECEIPT_NOTE",
    "INVOICE": "SUPPLIER_INVOICE",
}

_TITLE_PATTERNS = {
    "PURCHASE_ORDER": re.compile(r"\bpurchase\s+order\b", re.IGNORECASE),
    "DELIVERY_CHALLAN": re.compile(r"\bdelivery\s+challan\b", re.IGNORECASE),
    "GOODS_RECEIPT_NOTE": re.compile(
        r"\bgoods\s+receipt(?:\s+note)?\b|\bgrn\b", re.IGNORECASE
    ),
    "SUPPLIER_INVOICE": re.compile(
        r"\btax\s+invoice\b|\bcommercial\s+invoice\b|\binvoice\b", re.IGNORECASE
    ),
}


def _load_classifier_model():
    global _CLASSIFIER_MODEL, _CLASSIFIER_LOAD_ATTEMPTED, _CLASSIFIER_LOAD_ERROR
    if _CLASSIFIER_LOAD_ATTEMPTED:
        return _CLASSIFIER_MODEL
    _CLASSIFIER_LOAD_ATTEMPTED = True
    try:
        import joblib
        from pathlib import Path

        model_path = (
            Path(__file__).resolve().parents[3]
            / "packages"
            / "ai_engine"
            / "doc_classifier_v1.joblib"
        )
        if not model_path.exists():
            _CLASSIFIER_LOAD_ERROR = f"Classifier model not found at {model_path}"
            logger.warning(_CLASSIFIER_LOAD_ERROR)
            return None
        _CLASSIFIER_MODEL = joblib.load(model_path)
    except Exception as exc:
        _CLASSIFIER_LOAD_ERROR = f"Classifier model could not be loaded: {exc}"
        logger.warning(_CLASSIFIER_LOAD_ERROR)
    return _CLASSIFIER_MODEL


def _norm_text(text: str) -> str:
    text = re.sub(r"https?://\S+|www\.\S+|\S+@\S+", " ", text.lower())
    return re.sub(r"\s+", " ", re.sub(r"\d+", "0", text)).strip()


def _evidence_type(text: str) -> tuple[Optional[str], int]:
    head = text[:500]
    scores = {}
    for kind, pattern in _TITLE_PATTERNS.items():
        score = len(pattern.findall(text))
        if pattern.search(head):
            score += 10
        scores[kind] = score
    best = max(scores, key=scores.get)
    if scores[best] == 0:
        return None, 0
    return best, scores[best]


def _ocr_engine():
    """Lazily create the shared OCR engine (heavy optional dependency)."""
    global _OCR_ENGINE
    if _OCR_ENGINE is None:
        from rapidocr import RapidOCR

        _OCR_ENGINE = RapidOCR()
    return _OCR_ENGINE


def _ocr_text(content: bytes, is_pdf: bool) -> str:
    """OCR the first page of a scanned PDF or an image and return its text."""
    import tempfile
    from pathlib import Path

    with tempfile.TemporaryDirectory(prefix="recorda_upload_ocr_") as tmp:
        path = Path(tmp) / ("page.pdf" if is_pdf else "page.png")
        if is_pdf:
            import fitz

            with fitz.open(stream=content, filetype="pdf") as doc:
                if doc.page_count == 0:
                    return ""
                doc[0].get_pixmap(dpi=130).save(str(path))
        else:
            from PIL import Image

            with Image.open(io.BytesIO(content)) as image:
                image.convert("RGB").save(str(path))

        output = _ocr_engine()(str(path))

    from packages.ai_engine.recorda_cells import read_ocr

    texts, _, _ = read_ocr(output)
    return " ".join(texts)


@dataclass
class DocumentValidationResult:
    """The outcome of pre-upload content validation."""

    # Whether the document passes (True = ok to store, False = reject)
    is_valid: bool = True

    # Hard errors - block the upload entirely
    errors: List[str] = field(default_factory=list)

    # Soft warnings - upload proceeds but are attached to the response
    warnings: List[str] = field(default_factory=list)

    # Classifier output
    predicted_type: Optional[str] = None
    classifier_confidence: float = 0.0
    type_match: Optional[bool] = None   # None = classifier uncertain, True/False = match check result

    # Raw text that was extracted (truncated for the response)
    extracted_text_preview: str = ""

    def add_error(self, msg: str) -> None:
        self.errors.append(msg)
        self.is_valid = False

    def add_warning(self, msg: str) -> None:
        self.warnings.append(msg)


class DocumentContentValidator:
    """Validates uploaded document bytes before they are persisted."""

    # Map from declared doc type to what the classifier should predict
    _TYPE_ALIASES = {
        "PURCHASE_ORDER":     "PURCHASE_ORDER",
        "DELIVERY_CHALLAN":   "DELIVERY_CHALLAN",
        "GOODS_RECEIPT_NOTE": "GOODS_RECEIPT_NOTE",
        "SUPPLIER_INVOICE":   "SUPPLIER_INVOICE",
    }

    def validate(
        self,
        content: bytes,
        mime_type: str,
        declared_type: str,
        filename: str = "",
    ) -> DocumentValidationResult:
        """Run all validation layers and return a result."""
        result = DocumentValidationResult()

        # --- Layer 1: Extract text ---
        text = self._extract_text(content, mime_type, result)
        if not result.is_valid:
            return result  # unreadable - stop early

        result.extracted_text_preview = text[:500]

        # --- Layer 2: Non-procurement document gate ---
        self._check_non_procurement(text, result)
        if not result.is_valid:
            return result

        # --- Layer 3: Procurement keyword density ---
        self._check_procurement_density(text, result)
        if not result.is_valid:
            return result

        # --- Layer 4: Classifier prediction vs declared type ---
        self._run_classifier(text, declared_type, result)

        return result

    # ------------------------------------------------------------------
    # Private helpers
    # ------------------------------------------------------------------

    def _extract_text(
        self, content: bytes, mime_type: str, result: DocumentValidationResult
    ) -> str:
        """Extract plain text from the file bytes."""
        try:
            if mime_type == "application/pdf" or content.startswith(b"%PDF"):
                return self._text_from_pdf(content, result)
            elif mime_type.startswith("image/"):
                return self._text_from_image(content, result)
            else:
                result.add_error(
                    f"Unsupported MIME type '{mime_type}'. "
                    "Only PDF and common image formats are accepted."
                )
                return ""
        except Exception as exc:
            result.add_error(f"Could not extract text from document: {exc}")
            return ""

    def _text_from_pdf(self, content: bytes, result: DocumentValidationResult) -> str:
        try:
            import fitz  # PyMuPDF
            doc = fitz.open(stream=content, filetype="pdf")
            pages_text = []
            for page in doc:
                pages_text.append(page.get_text())
            full_text = "\n".join(pages_text)
            doc.close()
        except ImportError:
            # Fallback to pypdf (always installed)
            import pypdf
            reader = pypdf.PdfReader(io.BytesIO(content))
            pages_text = []
            for page in reader.pages:
                try:
                    pages_text.append(page.extract_text() or "")
                except Exception:
                    pages_text.append("")
            full_text = "\n".join(pages_text)

        if len(full_text.strip()) < MIN_TEXT_CHARS:
            try:
                ocr_text = _ocr_text(content, is_pdf=True)
                if ocr_text.strip():
                    result.add_warning(
                        "This PDF is scanned: OCR was run automatically to read and "
                        "verify the document type."
                    )
                    return f"{full_text}\n{ocr_text}"
            except Exception as exc:
                logger.warning("Upload-time PDF OCR failed (non-fatal): %s", exc)
            result.add_warning(
                "Very little text could be read from this PDF, even with OCR. "
                "The extracted fields will need a careful human review."
            )
        return full_text

    def _text_from_image(self, content: bytes, result: DocumentValidationResult) -> str:
        try:
            ocr_text = _ocr_text(content, is_pdf=False)
            if ocr_text.strip():
                result.add_warning(
                    "OCR was run automatically on this image to verify the document type."
                )
                return ocr_text
        except Exception as exc:
            logger.warning("Upload-time image OCR failed (non-fatal): %s", exc)
        result.add_warning(
            "OCR could not read this image. The document type will be confirmed "
            "during human review."
        )
        return ""

    def _check_non_procurement(
        self, text: str, result: DocumentValidationResult
    ) -> None:
        """Block documents that clearly belong to another domain."""
        if not text:
            return
        for pat in _NON_COMPILED:
            if pat.search(text):
                result.add_error(
                    f"This document appears to be a '{pat.pattern.strip(chr(92) + 'b')}' "
                    "- not a procurement document. Only purchase orders, delivery challans, "
                    "goods receipt notes, and supplier invoices are accepted."
                )
                return  # one hit is enough

    def _check_procurement_density(
        self, text: str, result: DocumentValidationResult
    ) -> None:
        """Require a minimum number of procurement keyword hits."""
        if not text:
            return  # image - skipped

        hits = sum(1 for pat in _COMPILED if pat.search(text))

        if hits == 0:
            result.add_error(
                "No procurement-related terms were found in this document. "
                "Recorda only accepts purchase orders, delivery challans, goods receipt notes, "
                "and supplier invoices. Please verify you are uploading the correct file."
            )
        elif hits < MIN_PROCUREMENT_HITS:
            result.add_warning(
                f"Only {hits} procurement keyword(s) were found. "
                "The document may be incomplete, partially scanned, or not a procurement document. "
                "It has been accepted but please verify after extraction."
            )

    def _run_classifier(
        self, text: str, declared_type: str, result: DocumentValidationResult
    ) -> None:
        """Detect the type from the printed text and the trained model."""
        if not text:
            return

        try:
            model = _load_classifier_model()
            model_type: Optional[str] = None
            model_confidence = 0.0
            if model is not None:
                try:
                    probs = model.predict_proba([_norm_text(text)])[0]
                    label = str(model.classes_[probs.argmax()])
                    model_type = _AI_LABEL_MAP.get(label)
                    model_confidence = float(probs.max())
                except Exception as exc:
                    logger.warning("Trained classifier prediction failed: %s", exc)

            evidence_type, evidence_score = _evidence_type(text)

            if evidence_score >= 10 and evidence_type:
                prediction_type = evidence_type
                confidence = max(model_confidence, 0.95)
            elif model_type and model_confidence >= MIN_CLASSIFIER_CONFIDENCE:
                prediction_type = model_type
                confidence = model_confidence
            elif evidence_type and evidence_score >= 2:
                prediction_type = evidence_type
                confidence = max(model_confidence, 0.6)
            else:
                prediction_type = "UNKNOWN"
                confidence = model_confidence

            result.predicted_type = prediction_type
            result.classifier_confidence = confidence

            normalized_declared = (declared_type or "AUTO").strip().upper()
            is_auto = normalized_declared in ("", "AUTO", "UNKNOWN")

            if model is None:
                result.add_warning(
                    "The trained document classifier is unavailable; the type was "
                    "inferred from the text printed on the document."
                )

            if is_auto:
                result.type_match = True if prediction_type != "UNKNOWN" else None
                if prediction_type == "UNKNOWN":
                    result.add_warning(
                        "The document type could not be detected automatically. "
                        "Please select the type manually."
                    )
                return

            normalized_declared = self._TYPE_ALIASES.get(
                normalized_declared, normalized_declared
            )

            if prediction_type == "UNKNOWN":
                result.add_error(
                    "The classifier could not identify this as a procurement document "
                    f"(confidence: {confidence:.0%}). "
                    "Please verify this is a purchase order, delivery challan, GRN, or invoice."
                )
            elif prediction_type != normalized_declared:
                pred_label = _TYPE_LABELS.get(prediction_type, prediction_type)
                decl_label = _TYPE_LABELS.get(normalized_declared, normalized_declared)
                result.add_warning(
                    f"The document appears to be a {pred_label} "
                    f"(confidence: {confidence:.0%}), "
                    f"but you selected '{decl_label}'. "
                    "Please confirm the document type before proceeding."
                )
                result.type_match = False
            else:
                result.type_match = True

        except Exception as exc:
            logger.warning("Classifier check failed (non-fatal): %s", exc)
            result.add_warning(
                "Automatic document type check could not complete. "
                "The file has been accepted but please verify the type manually."
            )

    def _check_type_evidence(
        self, text: str, declared_type: str, result: DocumentValidationResult
    ) -> None:
        """Warn when the printed title contradicts the selected type."""
        evidence_type, evidence_score = _evidence_type(text)
        if not evidence_type or evidence_score < 10:
            return
        if evidence_type == declared_type:
            return
        result.type_match = False
        result.add_warning(
            f"OCR/text check indicates this is a {_TYPE_LABELS.get(evidence_type, evidence_type)}, "
            f"not a {_TYPE_LABELS.get(declared_type, declared_type)}. "
            "The model may be wrong - confirm the type in review or re-upload "
            "the correct file."
        )
