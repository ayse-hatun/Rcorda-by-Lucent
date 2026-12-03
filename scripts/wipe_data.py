from dotenv import load_dotenv
load_dotenv('.env')
from sqlalchemy import create_engine, text
import os

engine = create_engine(os.environ['DATABASE_URL'])

# All tables to clear (children first to respect FK order, CASCADE handles the rest)
tables = [
    'case_audit_events',
    'case_review_claims',
    'exception_history',
    'exceptions',
    'reconciliation_exception_history',
    'reconciliation_exceptions',
    'reconciliation_discrepancies',
    'reconciliation_runs',
    'verification_corrections',
    'document_verifications',
    'extracted_document_data',
    'document_extractions',
    'ocr_page_results',
    'ocr_runs',
    'document_classifications',
    'document_match_audits',
    'document_relationships',
    'source_document_line_po_items',
    'source_document_lines',
    'quantity_allocations',
    'evidence_documents_schedule',
    'schedule_amendments',
    'schedule_po_items',
    'delivery_validation_runs',
    'delivery_schedules',
    'documents',
    'purchase_order_reviews',
    'purchase_order_items',
    'purchase_orders',
    'cases',
    'refresh_tokens',
]

with engine.begin() as conn:
    for t in tables:
        conn.execute(text(f'TRUNCATE TABLE {t} CASCADE'))
        print(f'  cleared: {t}')

print('\nAll data wiped. Users and Suppliers preserved.')
