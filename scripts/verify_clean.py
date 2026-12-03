from dotenv import load_dotenv
load_dotenv('.env')
from sqlalchemy import create_engine, text
import os

engine = create_engine(os.environ['DATABASE_URL'])
check = ['purchase_orders', 'cases', 'documents', 'reconciliation_runs', 'users', 'suppliers']
with engine.connect() as conn:
    for t in check:
        count = conn.execute(text(f'SELECT COUNT(*) FROM {t}')).scalar()
        print(f'  {t}: {count} rows')
