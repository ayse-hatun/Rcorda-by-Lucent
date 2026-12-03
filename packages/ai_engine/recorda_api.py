# Cell 35: Production entry points v2 - low-confidence documents are still processed and FLAGGED; unlinked documents flag the POs they could belong to
import json, tempfile
from datetime import date
from pathlib import Path
import fitz, joblib
from packages.ai_engine import recorda_lib as R
from packages.ai_engine import recorda_cells as C
from packages.ai_engine import recorda_extract as E
from packages.ai_engine import recorda_match as M
from packages.ai_engine import recorda_reconcile as RC

HERE = Path(__file__).resolve().parent
KINDS = ["PO", "DC", "GRN", "INVOICE"]
CFG = json.loads((HERE / "config.json").read_text()) if (HERE / "config.json").exists() else {}
_STATE = {}

def _model():
    if "model" not in _STATE:
        _STATE["model"] = joblib.load(HERE / "doc_classifier_v1.joblib")
    return _STATE["model"]

def _ocr():
    if "ocr" not in _STATE:
        from rapidocr import RapidOCR
        _STATE["ocr"] = RapidOCR()
    return _STATE["ocr"]

def read_file(path):                                             # digital PDF -> text + positioned cells; scan -> OCR of page 1 at 130 dpi
    with fitz.open(path) as doc:
        text = "".join(pg.get_text() for pg in doc)
        if len(text.strip()) > 50:
            return dict(mode="digital", text=text, cells=C.pdf_cells(str(path)))
        with tempfile.TemporaryDirectory() as d:
            png = str(Path(d) / "page.png")
            doc[0].get_pixmap(dpi=130).save(png)
            tx, bx, _ = C.read_ocr(_ocr()(png))
    return dict(mode="ocr", text=" ".join(tx), cells=C.ocr_cells(tx, bx))

def extract_documents(paths, suppliers, buyers):
    thr, model = CFG.get("threshold", 0.5), _model()
    docs, uncertain, ignored, unreadable = [], [], [], []
    for p in map(str, paths):
        name = Path(p).name
        try:
            f = read_file(p)
        except ImportError:
            raise  # a missing dependency must fail loudly, not hide as unreadable
        except Exception as e:
            unreadable.append(dict(file=name, reason="cannot read file: " + str(e)[:80]))
            continue
        probs = model.predict_proba([R.norm(f["text"])])[0]
        kind, conf = str(model.classes_[probs.argmax()]), float(probs.max())
        if kind not in KINDS:                                    # OTHER / CREDIT_NOTE: not part of the reconciliation
            (uncertain if conf < thr else ignored).append(dict(file=name, reason=f"predicted {kind} (confidence {conf:.3f})"))
            continue
        o = E.extract(f["cells"], kind, suppliers, buyers)
        why = []
        if conf < thr: why.append(f"document type uncertain (predicted {kind}, confidence {conf:.3f}); please confirm")
        if o["number"] is None: why.append("document number not found")
        if not o["checks_ok"]: why.append("extracted values failed the arithmetic / structure checks")
        if o["repaired"]: why.append("an ID was auto-corrected for OCR look-alikes; please verify")
        d = RC.full_summary(o, name, "", kind, f["mode"], bool(why))
        d["review_reasons"], d["confidence"] = why, round(conf, 4)
        if kind in ("PO", "INVOICE"):
            d["totals"] = {k: (str(o[k]) if o[k] is not None else None) for k in E.TOT_WORDS}
        docs.append(d)
    return dict(documents=docs, uncertain_type=uncertain, ignored=ignored, unreadable=unreadable)

def reconcile_documents(docs, as_of=None):                       # docs in the same shape extract_documents returns (human corrections allowed)
    as_of = date.fromisoformat(as_of) if isinstance(as_of, str) else (as_of or date.today())
    by = {d["key"]: d for d in docs}
    bundles = {d["key"]: dict(po=d, DC=[], GRN=[], INVOICE=[]) for d in docs if d["kind"] == "PO"}
    unlinked = []
    for l in M.link_strict(docs):
        if l["linked"] is None:
            unlinked.append(dict(file=l["key"], kind=l["kind"], reason=l["why"]))
        else:
            bundles[l["linked"]][l["kind"]].append(by[l["key"]])
    unl = [by[u["file"]] for u in unlinked]
    out = []
    for b in bundles.values():
        po, r = b["po"], RC.reconcile(b["po"], b["DC"], b["GRN"], b["INVOICE"], as_of)
        flagged = [d for d in [po] + b["DC"] + b["GRN"] + b["INVOICE"] if d.get("review_reasons")]
        maybe = [u["key"] for u in unl if (u["buyer"] is None or po["buyer"] is None or u["buyer"] == po["buyer"])
                 and (not u["supplier"] or not po["supplier"] or u["supplier"] == po["supplier"])]
        reasons = [dict(file=d["key"], reasons=d["review_reasons"]) for d in flagged]
        reasons += [dict(file=k, reasons=["unlinked document that may belong to this PO"]) for k in maybe]
        out.append(dict(po_number=po["number"], po_file=po["key"], supplier=po["supplier"], buyer=po["buyer"],
                        documents={k: [d["key"] for d in b[k]] for k in ("DC", "GRN", "INVOICE")},
                        exceptions=r["exceptions"], lines=r["lines"],
                        needs_human_verification=bool(flagged or maybe), verification_reasons=reasons))
    return dict(as_of=as_of.isoformat(), transactions=out, unlinked_documents=unlinked)

def process_documents(paths, suppliers, buyers, as_of=None):
    ex = extract_documents(paths, suppliers, buyers)
    rec = reconcile_documents(ex["documents"], as_of)
    rec.update(documents=ex["documents"], uncertain_type=ex["uncertain_type"], ignored=ex["ignored"], unreadable=ex["unreadable"],
               batch_has_unresolved_documents=bool(rec["unlinked_documents"] or ex["uncertain_type"] or ex["unreadable"]))
    if ex["uncertain_type"] or ex["unreadable"]:  # files we cannot attribute to a PO: every transaction in this upload may be incomplete
        for x in rec["transactions"]:
            x["needs_human_verification"] = True
            x["verification_reasons"].append(dict(file="(upload)", reasons=["this upload contains files that could not be read or classified; they may belong to this PO"]))
    return rec
