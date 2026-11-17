# Recorda frontend (landing page + workspace shell)

## Run
    python -m venv venv
    venv\Scripts\activate          # Windows   (macOS/Linux: source venv/bin/activate)
    pip install -r requirements.txt
    uvicorn main:app --reload

Open http://127.0.0.1:8000        landing page
Open http://127.0.0.1:8000/app    workspace (redirects to /app/dashboard)

Needs internet for fonts, Bootstrap, Bootstrap Icons and HTMX (loaded from CDNs).
