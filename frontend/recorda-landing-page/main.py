"""Landing-page server. Run: pip install fastapi uvicorn jinja2 python-multipart && uvicorn main:app --reload"""
import os
from decimal import Decimal as D
from fastapi import FastAPI, Request, Form
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from workspace import router as workspace_router

app = FastAPI()
app.mount("/static", StaticFiles(directory="static"), name="static")

# ------------------------------------------------------------------
# Templates — override url_for so it always produces root-relative
# paths (/static/...) instead of absolute URLs (http://host/static/...).
#
# WHY THIS MATTERS:
# When the landing page is proxied through Next.js at localhost:3000/landing,
# the HTML is served correctly but the browser would try to load CSS/JS from
# the absolute URL (http://127.0.0.1:3001/static/...) which bypasses the
# Next.js rewrite and fails. Root-relative paths (/static/...) let the browser
# go through the Next.js rewrite rule which proxies to the Flask server.
# ------------------------------------------------------------------
tpl = Jinja2Templates(directory="templates")


def _relative_url_for(request_or_name, name_or_none=None, **path_params) -> str:
    """Return a root-relative URL, stripping scheme and host.

    Handles both calling conventions used in templates:
      {{ url_for('static', path='css/x.css') }}          ← Jinja2 legacy style
      {{ url_for(request, 'static', path='css/x.css') }} ← Starlette modern style
    """
    if name_or_none is None:
        # Legacy call: first arg is the route name, not a request object
        name = request_or_name
        if name == "static":
            return "/static/" + path_params.get("path", "")
        return "/" + name
    else:
        # Modern call: first arg is the Request object
        request = request_or_name
        url = request.url_for(name_or_none, **path_params)
        return url.path + (f"?{url.query}" if url.query else "")


tpl.env.globals["url_for"] = _relative_url_for

app.include_router(workspace_router)

money = lambda v: f"${v:,.2f}"
APP_URL = os.environ.get("RECORDA_APP_URL", "http://localhost:3000")


def build(key):
    price = D("12.40")
    docs = [dict(k="PO", say="Ordered",    ref="PO-1048", qty=500, price=price),
            dict(k="DC", say="Dispatched",  ref="DC-7731", qty=500, price=price),
            dict(k="GRN", say="Accepted",   ref="GRN-3302", qty=500, price=price),
            dict(k="INV", say="Billed",     ref="INV-2291", qty=500, price=price)]
    for d in docs:
        d["flag"] = False
    if key == "partial":
        docs[2]["qty"] = 460
        docs[2]["flag"] = True
        gap = (docs[3]["qty"] - docs[2]["qty"]) * price
        v = dict(rule="Quantity rule", title="40 units billed but never accepted",
                 why="Invoice INV-2291 charges 500 units. GRN-3302 accepted 460.",
                 amount=money(gap))
    elif key == "price":
        docs[3]["price"] = D("13.10")
        docs[3]["flag"] = True
        gap = (D("13.10") - price) * 500
        v = dict(rule="Price rule", title="Invoice price is above the order price",
                 why="PO-1048 agreed $12.40 per unit. INV-2291 bills $13.10.",
                 amount=money(gap))
    else:
        docs.append(dict(k="INV", say="Billed again", ref="INV-2291",
                         qty=500, price=price, flag=True))
        v = dict(rule="Duplicate rule", title="Same invoice number received twice",
                 why="INV-2291 from the same supplier appears in two uploads.",
                 amount=money(500 * price))
    return dict(key=key, docs=docs, v=v)


SCEN = [("partial", "Short delivery"), ("price", "Price drift"), ("duplicate", "Double billing")]


@app.get("/")
def home(request: Request):
    return tpl.TemplateResponse(request, "landing.html",
                                dict(scen=SCEN, s=build("partial"), app_url=APP_URL))


@app.get("/demo/{key}")
def demo(request: Request, key: str):
    return tpl.TemplateResponse(request, "partials/trail.html",
                                dict(s=build(key if key in dict(SCEN) else "partial")))


@app.post("/early-access")
def early(request: Request, email: str = Form(...)):
    # TODO: persist to PostgreSQL via SQLAlchemy
    return tpl.TemplateResponse(request, "partials/thanks.html", dict(email=email))
