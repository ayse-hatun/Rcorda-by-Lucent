# Cell 4: Write the text-and-position code to Drive (PDF text cells, resumable OCR, row view)
import json, time, shutil
from pathlib import Path
import numpy as np, pandas as pd, fitz
from packages.ai_engine import recorda_lib as R

def pdf_cells(path):                                           # digital PDF -> [text, x0, y0, x1, y1] per text span
    out = []
    with fitz.open(path) as doc:
        for pi, page in enumerate(doc):
            for b in page.get_text("dict")["blocks"]:
                for l in b.get("lines", []):
                    for s in l["spans"]:
                        if s["text"].strip():
                            x0, y0, x1, y1 = s["bbox"]
                            out.append([s["text"].strip(), round(x0, 1), round(y0 + pi * 2000, 1), round(x1, 1), round(y1 + pi * 2000, 1)])
    return out

def ocr_cells(texts, boxes):                                   # OCR pixels at 130 dpi -> PDF points (72 dpi)
    k = 72 / 130
    return [[t, *[round(v * k, 1) for v in (min(p[0] for p in b), min(p[1] for p in b), max(p[0] for p in b), max(p[1] for p in b))]]
            for t, b in zip(texts, boxes)]

def read_ocr(out):                                             # works with both RapidOCR output styles
    if hasattr(out, "txts"):
        t = list(out.txts) if out.txts is not None else []
        b = np.asarray(out.boxes).round(1).tolist() if out.boxes is not None else []
        s = [round(float(x), 3) for x in out.scores] if out.scores is not None else []
        return t, b, s
    rows = out[0] or []
    return [r[1] for r in rows], [np.asarray(r[0]).round(1).tolist() for r in rows], [round(float(r[2]), 3) for r in rows]

def run_ocr(idx, splits=("val", "test")):                      # OCR scanned synthetic pages; resumable; progress copied to Drive
    from rapidocr import RapidOCR
    jobs = idx[idx.scanned & idx.split.isin(splits)]
    drive_f, local_f = R.WORK / "results" / "ocr_pages.jsonl", Path("/content/ocr_pages.jsonl")
    if drive_f.exists() and not local_f.exists(): shutil.copy(drive_f, local_f)
    done = {json.loads(l)["key"] for l in local_f.read_text().splitlines() if l.strip()} if local_f.exists() else set()
    todo = jobs[~jobs.path.map(lambda p: Path(p).name).isin(done)]
    print(f"scanned pages needing OCR: {len(jobs)} | already done: {len(done)} | to do: {len(todo)}")
    if len(todo):
        engine, tmp, t0 = RapidOCR(), Path("/content/ocr_tmp.png"), time.time()
        with open(local_f, "a") as fh:
            for n, j in enumerate(todo.itertuples(), 1):
                with fitz.open(j.path) as doc: doc[0].get_pixmap(dpi=130).save(str(tmp))
                t, b, s = read_ocr(engine(str(tmp)))
                fh.write(json.dumps(dict(key=Path(j.path).name, txn_id=j.txn_id, kind=j.kind, split=j.split, texts=t, boxes=b, scores=s)) + "\n")
                fh.flush()
                if n % 25 == 0:
                    shutil.copy(local_f, drive_f)
                    el = time.time() - t0
                    print(f"{n}/{len(todo)} pages | {el/60:.1f} min | ~{(len(todo) - n) * el / n / 60:.1f} min left (saved to Drive)")
        shutil.copy(local_f, drive_f)
    return pd.DataFrame([json.loads(l) for l in local_f.read_text().splitlines() if l.strip()])

def build_cells(S, ocr_df):                                    # one table: every document as a list of positioned text cells
    rows = []
    for r in S["man_usd"].itertuples():
        rows.append(dict(key=r.filename, source="real", kind="digital", label=r.label, txn_id="", split="real",
                         cells=json.dumps(pdf_cells(str(R.DATA / r.relative_path)))))
    for r in S["idx"][~S["idx"].scanned].itertuples():
        rows.append(dict(key=Path(r.path).name, source="synth", kind="digital", label=r.kind, txn_id=r.txn_id, split=r.split,
                         cells=json.dumps(pdf_cells(r.path))))
    for r in ocr_df.itertuples():
        rows.append(dict(key=r.key, source="synth", kind="ocr", label=r.kind, txn_id=r.txn_id, split=r.split,
                         cells=json.dumps(ocr_cells(r.texts, r.boxes))))
    return pd.DataFrame(rows)

def rows_view(cs, tol=4):                                      # group cells that share a line, left to right
    cs = sorted(cs, key=lambda c: ((c[2] + c[4]) / 2, c[1]))
    rows, cur, y = [], [], None
    for c in cs:
        yc = (c[2] + c[4]) / 2
        if y is not None and abs(yc - y) > tol: rows.append(cur); cur = []
        cur.append(c); y = yc
    rows.append(cur)
    return [" | ".join(c[0] for c in sorted(r, key=lambda c: c[1])) for r in rows]
