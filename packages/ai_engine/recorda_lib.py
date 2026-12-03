# Cell 2: Write all reusable Recorda code to Drive (data, synthetic generator, PDF renderer, classifier, save/log helpers)
import json, random, re, os, zipfile, shutil, time
from pathlib import Path
from decimal import Decimal as D, ROUND_HALF_UP
from datetime import date, timedelta, datetime
import numpy as np, pandas as pd
import fitz
from PIL import Image, ImageFilter
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
import joblib

SEED = 42
WORK = DATA = None
PDF_DIR = Path("/content/synth_pdfs")          # PDFs render on fast local disk; one zip of them is kept in Drive

def init(work, data):
    global WORK, DATA
    WORK, DATA = Path(work), Path(data)
    for d in ["data", "text", "models", "results"]:
        (WORK / d).mkdir(parents=True, exist_ok=True)
    random.seed(SEED); np.random.seed(SEED)

def cached_df(name, builder):
    path = WORK / "data" / f"{name}.parquet"
    if path.exists(): print(f"[loaded from Drive] {name}"); return pd.read_parquet(path)
    df = builder(); df.to_parquet(path, index=False); print(f"[computed and saved] {name}"); return df

def cached_json(name, builder):
    path = WORK / "results" / f"{name}.json"
    if path.exists(): print(f"[loaded from Drive] {name}"); return json.loads(path.read_text())
    obj = builder(); path.write_text(json.dumps(obj, indent=2, default=str)); print(f"[computed and saved] {name}"); return obj

def log(stage, info):
    with open(WORK / "results" / "run_log.jsonl", "a") as f:
        f.write(json.dumps(dict(time=datetime.now().isoformat(timespec="seconds"), stage=stage, **info), default=str) + "\n")

# ---------------- synthetic transactions ----------------
AS_OF, N_TXN = date(2025, 7, 1), 1000
BUYERS = ["Boreal Components Co.", "Harbor Velo Co.", "Iris Sports Corp.", "Iris Wheelworks LLC", "Vantage Outdoor Corp."]
PO_FMT = {BUYERS[0]: "PO-2025-{}", BUYERS[1]: "HV-PO-{}", BUYERS[2]: "IS-PO-{}", BUYERS[3]: "IW-PO-{}", BUYERS[4]: "VO-PO-{}"}
SCEN = {"clean": .36, "short_delivery": .10, "partial_grn": .08, "inv_over_accepted": .08, "price_mismatch": .08,
        "duplicate_invoice": .06, "missing_dc": .06, "missing_grn": .05, "overdue": .05, "no_po_ref": .08}
NUM = dict(PO="po_no", DC="dc_no", GRN="grn_no", INVOICE="inv_no")

def money(x): return D(x).quantize(D("0.01"), rounding=ROUND_HALF_UP)

def expected_codes(t):
    c, L = [], t["lines"]
    if not t["has_dc"]: c.append("MISSING_DC")
    if not t["has_grn"]: c.append("MISSING_GRN")
    if t["n_invoices"] > 1: c.append("DUPLICATE_INVOICE")
    if t["has_grn"] and any(l["accepted"] < l["ordered"] for l in L): c.append("SHORT_DELIVERY")
    if t["has_inv"] and t["has_grn"] and any(l["billed"] > l["accepted"] for l in L): c.append("INV_OVER_ACCEPTED")
    if t["has_inv"] and t["has_dc"] and any(l["billed"] > l["dispatched"] for l in L): c.append("INV_OVER_DISPATCHED")
    if t["has_inv"] and any(abs(l["inv_price"] - l["price"]) / l["price"] > D("0.01") for l in L): c.append("PRICE_MISMATCH")
    if t["delivery_date"] < AS_OF and any((l["accepted"] or 0) < l["ordered"] for l in L): c.append("OVERDUE")
    return c

def build_transactions():
    rng = random.Random(SEED)
    cats = {"Road Pedal": ("PD", 25, 60), "Mountain Rim": ("RM", 30, 90), "Brake Lever": ("BL", 12, 40),
            "Chain Ring": ("CR", 20, 70), "Saddle": ("SD", 25, 110), "Handlebar": ("HB", 20, 80),
            "Inner Tube": ("IT", 4, 12), "Tyre": ("TY", 15, 55), "Bottle Cage": ("BC", 5, 15), "Helmet": ("HM", 30, 95)}
    catalogue = [dict(sku=f"{p}-{rng.randint(100, 999)}", desc=f"{a} {cat}", price=money(rng.uniform(lo, hi)))
                 for cat, (p, lo, hi) in cats.items() for a in ["LL", "ML", "HL", "Sport", "Pro"]]
    suppliers = [f"{p} {s}" for p in ["Alder", "Brightwater", "Copperline", "Dunmore", "Eastgate", "Fairhaven", "Granite", "Hollis"]
                 for s in ["Supply Co.", "Distribution LLC", "Trading Inc."]]
    shuffled = suppliers[:]; rng.shuffle(shuffled)
    split_of = {s: ("train" if i < 16 else "val" if i < 20 else "test") for i, s in enumerate(shuffled)}
    out = []
    for i in range(N_TXN):
        buyer, sup = rng.choice(BUYERS), rng.choice(suppliers)
        sc = rng.choices(list(SCEN), weights=list(SCEN.values()))[0]
        po_date = date(2025, 1, 1) + timedelta(days=rng.randint(0, 100 if sc == "overdue" else 270))
        delivery = po_date + timedelta(days=rng.randint(7, 30 if sc == "overdue" else 45))
        lines = []
        for it in rng.sample(catalogue, rng.randint(1, 4)):
            o = rng.choice([5, 10, 20, 50, 100, 250, 550])
            lines.append(dict(sku=it["sku"], desc=it["desc"], price=it["price"], ordered=o, dispatched=o,
                              rejected=0, accepted=o, billed=o, inv_price=it["price"]))
        t = dict(txn_id=f"T{i:04d}", scenario=sc, split=split_of[sup], buyer=buyer, supplier=sup,
                 po_no=PO_FMT[buyer].format(1000 + i), po_date=po_date, delivery_date=delivery,
                 dc_no=f"DC-{20000 + i}", grn_no=f"GRN-{30000 + i}", inv_no=f"{sup[:3].upper()}-{50000 + i}",
                 has_dc=True, has_grn=True, has_inv=True, n_invoices=1, inv_has_po_ref=True, lines=lines)
        for l in lines:
            o = l["ordered"]
            if sc == "short_delivery":
                q = max(1, int(o * rng.uniform(.4, .9))); l.update(dispatched=q, accepted=q, billed=q)
            elif sc == "partial_grn":
                r = max(1, int(o * rng.uniform(.05, .3))); l.update(rejected=r, accepted=o - r)
            elif sc == "inv_over_accepted":
                q = max(1, int(o * rng.uniform(.5, .9))); l.update(dispatched=q, accepted=q)
        if sc == "price_mismatch":
            l = rng.choice(lines); l["inv_price"] = money(l["price"] * D(str(round(rng.uniform(1.03, 1.20), 4))))
        if sc == "duplicate_invoice": t["n_invoices"] = 2
        if sc == "missing_dc": t["has_dc"] = False
        if sc == "missing_grn":
            t["has_grn"] = False
            for l in lines: l["accepted"] = None
        if sc == "overdue":
            t.update(has_dc=False, has_grn=False, has_inv=False, n_invoices=0)
            for l in lines: l.update(dispatched=0, accepted=None, billed=0)
        if sc == "no_po_ref": t["inv_has_po_ref"] = False
        po_sub = money(sum(l["ordered"] * l["price"] for l in lines))
        t.update(po_subtotal=po_sub, po_freight=money(po_sub * D("0.025")), po_tax=money(po_sub * D("0.08")))
        t["po_total"] = t["po_subtotal"] + t["po_freight"] + t["po_tax"]
        if t["has_inv"]:
            s = money(sum(l["billed"] * l["inv_price"] for l in lines))
            t.update(inv_subtotal=s, inv_freight=money(s * D("0.025")), inv_tax=money(s * D("0.08")))
            t["inv_total"] = t["inv_subtotal"] + t["inv_freight"] + t["inv_tax"]
        t["expected"] = expected_codes(t)
        out.append(t)
    return out

# ---------------- PDF renderer ----------------
usd = lambda x: f"${D(str(x)):,.2f}"
TITLE = {"PO": "PURCHASE ORDER", "DC": "DELIVERY CHALLAN", "GRN": "GOODS RECEIVED NOTE", "INVOICE": "INVOICE"}
NUM_LABEL = [dict(PO="Number", DC="Number", GRN="Number", INVOICE="Number"),
             dict(PO="PO No.", DC="Challan No.", GRN="GRN No.", INVOICE="Invoice No."),
             dict(PO="Order No.", DC="DC No.", GRN="Receipt No.", INVOICE="Inv #")]
REF_LABEL = [dict(DC="PO reference", GRN="PO reference", INVOICE="PO number"),
             dict(DC="Against PO", GRN="PO ref.", INVOICE="Your PO"),
             dict(DC="Order ref", GRN="Order ref", INVOICE="Customer PO")]
DATE_FMT = ["%d %b %Y", "%m/%d/%Y", "%Y-%m-%d"]
TAGS = ["Pedal Power, Precision Built", "Ride Further, Gear Smarter", "Quality parts, delivered on time", "Built for the long road", "Trusted by riders everywhere"]
BANKS = ["Northern Trust Bank", "First Meridian Bank", "Lakeside Federal Bank", "Summit Commercial Bank"]
NAMES = ["Linda Meisner", "Arvind Rao", "Annette Hill", "Marcus Webb", "Priya Shah", "Tom Alvarez", "Grace Holloway", "Daniel Okoye"]

def addr(name):
    r = random.Random(name)
    return (f"{r.randint(10, 999)} {r.choice(['Industrial Pkwy', 'Harbor Blvd', 'Elm Avenue', 'Main Street', 'Commerce Way'])}",
            f"{r.randint(10000, 99999)} {r.choice(['Denver, CO', 'Portland, OR', 'Austin, TX', 'Chicago, IL', 'Seattle, WA'])}")

def content(kind, t):
    L, d = t["lines"], date.fromisoformat(t["delivery_date"])
    if kind == "PO":
        return dict(issuer=t["buyer"], side="VENDOR", other=t["supplier"], number=t["po_no"], date=t["po_date"], po_ref=None,
                    head=["Item", "Description", "Qty", "Unit price", "Amount"],
                    rows=[[l["sku"], l["desc"], l["ordered"], usd(l["price"]), usd(l["ordered"] * D(str(l["price"])))] for l in L],
                    totals=[("Subtotal", usd(t["po_subtotal"])), ("Freight", usd(t["po_freight"])), ("Tax 8%", usd(t["po_tax"])), ("Total", usd(t["po_total"]))])
    if kind == "DC":
        return dict(issuer=t["supplier"], side="DELIVER TO", other=t["buyer"], number=t["dc_no"], date=(d - timedelta(days=2)).isoformat(), po_ref=t["po_no"],
                    head=["Item", "Description", "Dispatched"], rows=[[l["sku"], l["desc"], l["dispatched"]] for l in L], totals=[])
    if kind == "GRN":
        return dict(issuer=t["buyer"], side="SUPPLIER", other=t["supplier"], number=t["grn_no"], date=d.isoformat(), po_ref=t["po_no"],
                    head=["Item", "Description", "Ordered", "Received", "Rejected", "Accepted"],
                    rows=[[l["sku"], l["desc"], l["ordered"], l["dispatched"], l["rejected"], l["accepted"]] for l in L],
                    totals=[("Total ordered", str(sum(l["ordered"] for l in L))), ("Total received", str(sum(l["dispatched"] for l in L))),
                            ("Total rejected", str(sum(l["rejected"] for l in L))), ("Total accepted", str(sum(l["accepted"] for l in L)))])
    return dict(issuer=t["supplier"], side="BILL TO", other=t["buyer"], number=t["inv_no"], date=(d + timedelta(days=3)).isoformat(),
                po_ref=t["po_no"] if t["inv_has_po_ref"] else None,
                head=["Item", "Description", "Qty", "Unit price", "Amount"],
                rows=[[l["sku"], l["desc"], l["billed"], usd(l["inv_price"]), usd(l["billed"] * D(str(l["inv_price"])))] for l in L],
                totals=[("Subtotal", usd(t["inv_subtotal"])), ("Freight", usd(t["inv_freight"])), ("Tax 8%", usd(t["inv_tax"])), ("Total", usd(t["inv_total"]))])

def extra_blocks(kind, t, c):
    r, rt = random.Random(c["issuer"]), random.Random(f"{t['txn_id']}-{kind}-x")
    N = getSampleStyleSheet()["Normal"]
    slug = re.sub(r"[^a-z]", "", c["issuer"].lower())[:12]
    lines = [r.choice(TAGS), f"Phone: ({r.randint(200, 989)}) 555-{r.randint(1000, 9999)}  |  accounts@{slug}.com  |  www.{slug}.com"]
    bank = f"Bank: {r.choice(BANKS)}  |  Account: {r.randint(10**9, 10**10 - 1)}  |  Routing no.: {r.randint(10**8, 10**9 - 1)}"
    carrier = f"Cargo Transport {rt.randint(1, 9)}"
    if kind == "PO":
        lines += [f"PAYMENT TERMS: Net {rt.choice([30, 45, 60])} days", f"Requested by: {rt.choice(NAMES)}  |  Carrier: {carrier}",
                  "Please confirm this order and quote our PO number on all invoices and delivery notes.", bank, f"Approved by: {rt.choice(NAMES)}"]
    elif kind == "DC":
        lines += [f"Carrier: {carrier}  |  Vehicle no.: {rt.choice('ABCDEFG')}{rt.choice('KLMNPRS')}-{rt.randint(1000, 9999)}  |  Driver: {rt.choice(NAMES)}",
                  "Goods dispatched in good condition. Please inspect the consignment on arrival and report any damage within 48 hours.",
                  f"Dispatched by: {rt.choice(NAMES)}", "Received by (name and signature): ____________________"]
    elif kind == "GRN":
        lines += [f"Carrier: {carrier}", "Goods were inspected on arrival. Rejected items are held for return to the supplier.",
                  f"Received by: {rt.choice(NAMES)}  |  Inspected by: {rt.choice(NAMES)}", "Remarks: none recorded."]
    else:
        lines += [f"PAYMENT TERMS: Net {rt.choice([30, 45, 60])} days", "Please remit payment to the account below and quote the invoice number.", bank,
                  "Late payments are subject to a finance charge of 1.5% per month.", "Authorized signature: ____________________"]
    return [Spacer(1, 8)] + [Paragraph(x, N) for x in lines]

def build_pdf(kind, t, layout, path):
    c, ss = content(kind, t), getSampleStyleSheet()
    N, fd = ss["Normal"], (lambda s: date.fromisoformat(s).strftime(DATE_FMT[layout]))
    meta = [(NUM_LABEL[layout][kind], c["number"]), ("Date", fd(c["date"]))]
    if kind == "PO": meta.append(("Delivery date", fd(t["delivery_date"])))
    elif c["po_ref"]: meta.append((REF_LABEL[layout][kind], c["po_ref"]))
    iss_addr, oth_addr = "  |  ".join(addr(c["issuer"])), "  |  ".join(addr(c["other"]))
    r = random.Random(c["issuer"])
    ein, web = f"EIN {r.randint(10, 99)}-{r.randint(1000000, 9999999)}", "www." + re.sub(r"[^a-z]", "", c["issuer"].lower())[:12] + ".com"
    navy, base = colors.HexColor("#1f3a5f"), [("FONTSIZE", (0, 0), (-1, -1), 9)]
    sty = {0: base + [("GRID", (0, 0), (-1, -1), .4, colors.grey), ("BACKGROUND", (0, 0), (-1, 0), colors.lightgrey)],
           1: base + [("GRID", (0, 0), (-1, -1), .4, navy), ("BACKGROUND", (0, 0), (-1, 0), navy), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white)],
           2: base + [("LINEBELOW", (0, 0), (-1, 0), .8, colors.black), ("LINEBELOW", (0, -1), (-1, -1), .8, colors.black)]}[layout]
    items = Table([c["head"]] + c["rows"], repeatRows=1); items.setStyle(TableStyle(sty))
    if layout == 0:
        story = [Paragraph(c["issuer"], ss["Heading2"]), Paragraph(iss_addr, N), Paragraph(TITLE[kind], ss["Title"]),
                 Table([[k, v] for k, v in meta], colWidths=[110, 250], hAlign="LEFT"), Spacer(1, 8),
                 Paragraph(c["side"], ss["Heading4"]), Paragraph(c["other"] + "<br/>" + oth_addr, N), Spacer(1, 8), items]
        foot = [ein, web, f"{TITLE[kind].title()} {c['number']}", "Page 1 / 1"]
    elif layout == 1:
        pairs = [[meta[i][0], meta[i][1]] + (list(meta[i + 1]) if i + 1 < len(meta) else ["", ""]) for i in range(0, len(meta), 2)]
        story = [Table([[Paragraph(TITLE[kind], ss["Title"]), Paragraph(c["issuer"] + "<br/>" + iss_addr, N)]]), Spacer(1, 6),
                 Table(pairs, hAlign="LEFT"), Spacer(1, 8),
                 Paragraph(f"<b>{c['side']}</b>: {c['other']}, {oth_addr}", N), Spacer(1, 8), items]
        foot = ["Page 1"]
    else:
        story = [Paragraph(f"<b>{c['issuer']}</b>", N), Paragraph(TITLE[kind].title(), ss["Heading1"]),
                 Paragraph("  |  ".join(f"{k}: {v}" for k, v in meta), N), Spacer(1, 6),
                 Paragraph(f"{c['side'].title()}: {c['other']}", N), Spacer(1, 8), items]
        foot = [web, ein]
    if c["totals"]: story += [Spacer(1, 8), Table(c["totals"], colWidths=[110, 100], hAlign="RIGHT")]
    story += [Spacer(1, 14)] + [Paragraph(x, N) for x in foot]
    story += extra_blocks(kind, t, c)
    SimpleDocTemplate(str(path), pagesize=A4).build(story)

def scanify(src, dst, r):
    with fitz.open(str(src)) as doc:
        pix = doc[0].get_pixmap(dpi=130)
    img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
    img = img.rotate(r.uniform(-1.5, 1.5), resample=Image.BICUBIC, fillcolor=(255, 255, 255))
    img = img.filter(ImageFilter.GaussianBlur(r.uniform(0.4, 0.9)))
    a = np.asarray(img, dtype=np.float32) * r.uniform(0.9, 1.0)
    a += np.random.default_rng(r.randrange(10**9)).normal(0, r.uniform(4, 10), a.shape)
    Image.fromarray(np.clip(a, 0, 255).astype("uint8")).save(dst, "PDF", resolution=130.0)
    Path(src).unlink()

def build_index(txns):
    rows = []
    for t in txns:
        jobs = [("PO", 0)] + ([("DC", 0)] if t["has_dc"] else []) + ([("GRN", 0)] if t["has_grn"] else [])
        if t["has_inv"]:
            jobs += [("INVOICE", 0)] + ([("INVOICE", 1)] if t["n_invoices"] > 1 else [])
        for kind, copy in jobs:
            r = random.Random(f"{t['txn_id']}-{kind}-{copy}")
            layout, scan = r.randrange(3), (copy == 1 or r.random() < 0.25)
            folder = PDF_DIR / t["split"] / kind; folder.mkdir(parents=True, exist_ok=True)
            path = folder / f"{t['txn_id']}_{kind}{'_2' if copy else ''}.pdf"
            if not path.exists():
                tmp = path.with_name(path.stem + "_tmp.pdf")
                build_pdf(kind, t, layout, tmp)
                scanify(tmp, path, r) if scan else tmp.rename(path)
            rows.append(dict(txn_id=t["txn_id"], kind=kind, copy=copy, layout=layout, scanned=scan,
                             split=t["split"], scenario=t["scenario"], path=str(path)))
    return pd.DataFrame(rows)

def ensure_pdfs(txns):
    zp = WORK / "synth_pdfs.zip"
    if not any(PDF_DIR.rglob("*.pdf")) and zp.exists():
        print("unzipping saved PDFs from Drive ...")
        with zipfile.ZipFile(zp) as z: z.extractall(PDF_DIR.parent)
    idx = build_index(txns)                                   # renders only files that are missing
    if not zp.exists():
        tmp = shutil.make_archive("/content/synth_pdfs_tmp", "zip", PDF_DIR.parent, PDF_DIR.name)
        shutil.copy(tmp, str(zp) + ".part"); os.replace(str(zp) + ".part", zp)
        print("saved PDF archive to Drive:", zp)
    idx.to_parquet(WORK / "data" / "synth_index.parquet", index=False)
    return idx

def verify_pdfs(idx, TX):
    bad = 0
    for r in idx.itertuples():
        txt = "".join(pg.get_text() for pg in fitz.open(r.path))
        bad += (len(txt.strip()) > 5) if r.scanned else (TX[r.txn_id][NUM[r.kind]] not in txt)
    return int(bad)

# ---------------- classifier ----------------
def norm(t):
    t = re.sub(r"https?://\S+|www\.\S+|\S+@\S+", " ", t.lower())
    return re.sub(r"\s+", " ", re.sub(r"\d+", "0", t)).strip()
TITLE_RE = r"purchase order|goods received note|goods received|credit note|delivery challan|delivery note|challan|invoice|\bgrn\b|\bpo\b"
hide = lambda t: re.sub(TITLE_RE, " ", t)
LABELS5 = ["PO", "GRN", "INVOICE", "CREDIT_NOTE", "OTHER"]
TRAIN_DC = ["delivery challan", "delivery note", "dispatch note", "goods dispatch note"]

def make_model():
    return make_pipeline(TfidfVectorizer(ngram_range=(1, 2), min_df=2, sublinear_tf=True),
                         LogisticRegression(max_iter=2000, C=10, class_weight="balanced"))
def retitle(x, label, r, pool): return x.replace("delivery challan", r.choice(pool)) if label == "DC" else x
def make_train(real_df, syn_df, seed=SEED):
    r, X, y = random.Random(seed), [], []
    for x, l in list(zip(real_df.x, real_df.label)) + list(zip(syn_df.x, syn_df.label)):
        x = retitle(x, l, r, TRAIN_DC); X += [x, hide(x)]; y += [l, l]
    return X, y

def prepare_real(text_usd):
    real = text_usd.copy(); real["x"] = real.text.map(norm); real["x_notitle"] = real.x.map(hide)
    main_cos = sorted(real[real.label != "OTHER"].company.unique())
    rng = np.random.RandomState(SEED)
    fold_of = {c: i for i, c in enumerate(main_cos)}
    fold_of.update({c: int(rng.randint(len(main_cos))) for c in sorted(set(real.company) - set(main_cos))})
    real["fold"] = real.company.map(fold_of)
    return real, main_cos

# ---------------- build everything (loads from Drive if already saved) ----------------
def build_all():
    t0 = time.time()
    man = pd.read_csv(DATA / "manifest.csv")
    man_usd = cached_df("manifest_usd", lambda: man[man.currency == "USD"].reset_index(drop=True))
    text_usd = cached_df("text_usd", lambda: pd.DataFrame([dict(filename=r.filename, label=r.label, company=r.company_group,
                         text="".join(pg.get_text() for pg in fitz.open(DATA / r.relative_path))) for r in man_usd.itertuples()]))
    assert len(man_usd) == 1825, f"expected 1825 USD documents, got {len(man_usd)}"
    log("real_text", dict(usd_docs=len(man_usd), by_label=man_usd.label.value_counts().to_dict()))

    cached_json("synth_transactions", build_transactions)
    txns = json.loads((WORK / "results" / "synth_transactions.json").read_text())
    TX = {t["txn_id"]: t for t in txns}
    tdf = pd.DataFrame(txns)
    assert tdf[tdf.scenario == "clean"].expected.map(len).eq(0).all() and tdf.po_no.is_unique
    log("transactions", dict(n=len(txns), scenarios=tdf.scenario.value_counts().to_dict(), split=tdf.split.value_counts().to_dict()))

    idx = ensure_pdfs(txns)
    ver = cached_json("pdf_verification", lambda: dict(files=len(idx), failed=verify_pdfs(idx, TX)))
    log("pdfs", dict(files=len(idx), by_kind=idx.groupby("kind").size().to_dict(), verification=ver))

    real, main_cos = prepare_real(text_usd)
    d = idx[~idx.scanned & (idx["copy"] == 0)]
    se = cached_df("text_synth_eval", lambda: pd.DataFrame([dict(kind=r.kind, text="".join(pg.get_text() for pg in fitz.open(r.path)))
                                                           for r in d.itertuples()]))
    assert len(se) == len(d)
    se["x"] = se.text.map(norm); se["split"] = d.split.values; se["label"] = se.kind.values
    syn_tr = se[se.split == "train"]

    mp = WORK / "models" / "doc_classifier_v1.joblib"
    if mp.exists(): final = joblib.load(mp); print("[loaded from Drive] classifier")
    else:
        final = make_model().fit(*make_train(real, syn_tr)); joblib.dump(final, mp); print("[computed and saved] classifier")
    st = se[se.split != "train"]
    sanity = pd.crosstab(st.label, final.predict(st.x))
    log("classifier", dict(sanity=sanity.to_dict()))

    print("\nUSD real docs:", len(man_usd), "| transactions:", len(txns), "| synthetic PDFs:", len(idx), "| failed PDF checks:", ver["failed"])
    print("scenarios:", tdf.scenario.value_counts().to_dict(), "| split:", tdf.split.value_counts().to_dict())
    print("\nclassifier sanity (unseen synthetic suppliers):\n", sanity)
    print(f"\nready in {time.time() - t0:.0f}s")
    return dict(man_usd=man_usd, text_usd=text_usd, txns=txns, TX=TX, tdf=tdf, idx=idx, real=real, main_cos=main_cos, se=se, syn_tr=syn_tr, final=final)
