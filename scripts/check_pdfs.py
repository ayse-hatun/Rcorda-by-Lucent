"""Check PDF text extraction for all stored documents."""
import sys, glob
from pathlib import Path
sys.path.insert(0, "c:\\Users\\AKUWAT\\Documents\\GitHub\\Recorda")

import pypdf, io

STORAGE = Path("c:\\Users\\AKUWAT\\Documents\\GitHub\\Recorda\\data\\storage\\documents")
OUT = Path("c:\\Users\\AKUWAT\\Documents\\GitHub\\Recorda\\scripts\\pdf_check.txt")

results = []

for pdf_path in sorted(STORAGE.rglob("*.pdf")):
    folder = pdf_path.parent.name
    fname  = pdf_path.name[:16]
    try:
        data = pdf_path.read_bytes()
        reader = pypdf.PdfReader(io.BytesIO(data))
        pages = len(reader.pages)
        total_text = ""
        for page in reader.pages:
            try:
                total_text += page.extract_text() or ""
            except Exception:
                pass
        tlen = len(total_text.strip())
        preview = total_text.strip()[:120].replace("\n", " ")
        results.append(f"{folder}/{fname} | pages={pages} | text_len={tlen} | preview={preview!r}")
    except Exception as e:
        results.append(f"{folder}/{fname} | ERROR: {e}")

OUT.write_text("\n".join(results), encoding="utf-8")
print(f"Written {len(results)} entries to {OUT}")
print("\n".join(results))
