import os
from pathlib import Path
from reportlab.lib.pagesizes import letter
from reportlab.lib import colors
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle

out_dir = Path("testing/new_test_cases")
out_dir.mkdir(parents=True, exist_ok=True)

styles = getSampleStyleSheet()
title_style = ParagraphStyle('TitleStyle', parent=styles['Heading1'], fontSize=16, leading=20, textColor=colors.HexColor('#0F172A'))
body_style = ParagraphStyle('BodyStyle', parent=styles['Normal'], fontSize=9, leading=13, textColor=colors.HexColor('#334155'))
header_style = ParagraphStyle('HeaderStyle', parent=styles['Normal'], fontSize=9, leading=12, fontName='Helvetica-Bold', textColor=colors.white)

def make_doc(filepath, doc_title, header_meta, items_data, total_amount, currency='USD', tone_color='#2563EB'):
    doc = SimpleDocTemplate(str(filepath), pagesize=letter, leftMargin=40, rightMargin=40, topMargin=40, bottomMargin=40)
    story = []
    
    # Header banner
    story.append(Paragraph(f"<b>{doc_title.upper()}</b>", title_style))
    story.append(Spacer(1, 10))
    
    # Metadata table
    meta_table_data = [[Paragraph(f"<b>{k}:</b> {v}", body_style) for k, v in row] for row in header_meta]
    t_meta = Table(meta_table_data, colWidths=[260, 260])
    t_meta.setStyle(TableStyle([('VALIGN', (0,0), (-1,-1), 'TOP'), ('BOTTOMPADDING', (0,0), (-1,-1), 4)]))
    story.append(t_meta)
    story.append(Spacer(1, 15))
    
    # Items Table
    cols = ['Line #', 'Item Code', 'Description', 'Qty', 'Unit Price', 'Total']
    t_data = [[Paragraph(f"<b>{c}</b>", header_style) for c in cols]]
    for item in items_data:
        p_str = f"{currency} {item['price']:.2f}"
        t_str = f"{currency} {item['total']:.2f}"
        t_data.append([
            Paragraph(str(item['line']), body_style),
            Paragraph(item['code'], body_style),
            Paragraph(item['desc'], body_style),
            Paragraph(str(item['qty']), body_style),
            Paragraph(p_str, body_style),
            Paragraph(t_str, body_style),
        ])
    t_data.append([
        Paragraph('', body_style), Paragraph('', body_style), Paragraph('', body_style),
        Paragraph('', body_style), Paragraph('<b>GRAND TOTAL:</b>', body_style),
        Paragraph(f"<b>{currency} {total_amount:.2f}</b>", body_style)
    ])
    
    table = Table(t_data, colWidths=[40, 75, 205, 45, 75, 80])
    table.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor(tone_color)),
        ('ALIGN', (3, 1), (-1, -1), 'RIGHT'),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#CBD5E1')),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
        ('BACKGROUND', (0, -1), (-1, -1), colors.HexColor('#F8FAFC')),
    ]))
    story.append(table)
    doc.build(story)
    print(f"Generated: {filepath.name}")

# ============================================================================
# CASE 01: Perfect 3-Way Match (Industrial Hardware) - PO-7801
# ============================================================================
case1_dir = out_dir / "Case_01_Perfect_Match_PO_7801"
case1_dir.mkdir(parents=True, exist_ok=True)

items_c1 = [
    {'line': '1', 'code': 'HDW-SS-01', 'desc': 'Stainless Steel Hex Bolts 1/2in', 'qty': 200, 'price': 2.50, 'total': 500.00},
    {'line': '2', 'code': 'HDW-SS-02', 'desc': 'Stainless Steel Flange Nuts 1/2in', 'qty': 200, 'price': 1.25, 'total': 250.00},
    {'line': '3', 'code': 'HDW-WSH-01', 'desc': 'Lock Washers Zinc Plated', 'qty': 400, 'price': 0.75, 'total': 300.00},
]
tot_c1 = 1050.00

make_doc(
    case1_dir / 'PO-7801_Purchase_Order.pdf',
    'Purchase Order',
    [[('PO Number', 'PO-7801'), ('Date', '2026-11-20')], [('Vendor', 'Apex Industrial Fasteners'), ('Currency', 'USD')]],
    items_c1, tot_c1, 'USD', '#2563EB'
)
make_doc(
    case1_dir / 'INV-9021_Supplier_Invoice.pdf',
    'Supplier Invoice',
    [[('Invoice Number', 'INV-9021'), ('Date', '2026-11-22')], [('PO Reference', 'PO-7801'), ('Supplier', 'Apex Industrial Fasteners')]],
    items_c1, tot_c1, 'USD', '#059669'
)
make_doc(
    case1_dir / 'GRN-4410_Goods_Receipt.pdf',
    'Goods Receipt Note',
    [[('GRN Number', 'GRN-4410'), ('Date', '2026-11-21')], [('PO Reference', 'PO-7801'), ('Received By', 'Central Warehouse Bay 4')]],
    items_c1, tot_c1, 'USD', '#D97706'
)

# ============================================================================
# CASE 02: Price Discrepancy Exception (Raw Materials) - PO-8240
# ============================================================================
case2_dir = out_dir / "Case_02_Price_Mismatch_Exception_PO_8240"
case2_dir.mkdir(parents=True, exist_ok=True)

items_c2_po = [
    {'line': '1', 'code': 'RAW-COP-01', 'desc': 'Electrolytic Copper Rod 8mm (kg)', 'qty': 50, 'price': 120.00, 'total': 6000.00},
    {'line': '2', 'code': 'RAW-ALU-02', 'desc': 'Extruded Aluminum Profiles (meters)', 'qty': 80, 'price': 45.00, 'total': 3600.00},
]
items_c2_inv = [
    {'line': '1', 'code': 'RAW-COP-01', 'desc': 'Electrolytic Copper Rod 8mm (kg)', 'qty': 50, 'price': 135.00, 'total': 6750.00},
    {'line': '2', 'code': 'RAW-ALU-02', 'desc': 'Extruded Aluminum Profiles (meters)', 'qty': 80, 'price': 45.00, 'total': 3600.00},
]

make_doc(
    case2_dir / 'PO-8240_Purchase_Order.pdf',
    'Purchase Order',
    [[('PO Number', 'PO-8240'), ('Date', '2026-11-18')], [('Vendor', 'Metals & Alloys Global'), ('Currency', 'USD')]],
    items_c2_po, 9600.00, 'USD', '#2563EB'
)
make_doc(
    case2_dir / 'INV-6712_Supplier_Invoice.pdf',
    'Supplier Invoice (Overbilled)',
    [[('Invoice Number', 'INV-6712'), ('Date', '2026-11-21')], [('PO Reference', 'PO-8240'), ('Supplier', 'Metals & Alloys Global')]],
    items_c2_inv, 10350.00, 'USD', '#DC2626'
)
make_doc(
    case2_dir / 'GRN-5120_Goods_Receipt.pdf',
    'Goods Receipt Note',
    [[('GRN Number', 'GRN-5120'), ('Date', '2026-11-20')], [('PO Reference', 'PO-8240'), ('Received By', 'Stores Dept - Bay 2')]],
    items_c2_po, 9600.00, 'USD', '#D97706'
)

# ============================================================================
# CASE 03: Quantity Shortage / Under-delivery - PO-9150
# ============================================================================
case3_dir = out_dir / "Case_03_Quantity_Shortage_PO_9150"
case3_dir.mkdir(parents=True, exist_ok=True)

items_c3_po = [
    {'line': '1', 'code': 'PKG-BOX-L', 'desc': 'Heavy Duty Corrugated Carton Boxes', 'qty': 1000, 'price': 3.20, 'total': 3200.00},
    {'line': '2', 'code': 'PKG-TAPE-01', 'desc': 'Industrial Packaging Film Rolls', 'qty': 100, 'price': 18.50, 'total': 1850.00},
]
items_c3_grn = [
    {'line': '1', 'code': 'PKG-BOX-L', 'desc': 'Heavy Duty Corrugated Carton Boxes', 'qty': 750, 'price': 3.20, 'total': 2400.00},
    {'line': '2', 'code': 'PKG-TAPE-01', 'desc': 'Industrial Packaging Film Rolls', 'qty': 100, 'price': 18.50, 'total': 1850.00},
]

make_doc(
    case3_dir / 'PO-9150_Purchase_Order.pdf',
    'Purchase Order',
    [[('PO Number', 'PO-9150'), ('Date', '2026-11-19')], [('Vendor', 'Kraft Packaging Solutions'), ('Currency', 'USD')]],
    items_c3_po, 5050.00, 'USD', '#2563EB'
)
make_doc(
    case3_dir / 'INV-4099_Supplier_Invoice.pdf',
    'Supplier Invoice',
    [[('Invoice Number', 'INV-4099'), ('Date', '2026-11-22')], [('PO Reference', 'PO-9150'), ('Supplier', 'Kraft Packaging Solutions')]],
    items_c3_po, 5050.00, 'USD', '#059669'
)
make_doc(
    case3_dir / 'GRN-6180_Goods_Receipt_Shortage.pdf',
    'Goods Receipt (Short Received)',
    [[('GRN Number', 'GRN-6180'), ('Date', '2026-11-21')], [('PO Reference', 'PO-9150'), ('Shortage Remark', '250 Boxes Damaged in Transit')]],
    items_c3_grn, 4250.00, 'USD', '#D97706'
)

print("SUCCESS: 3 brand new test cases created with 9 total PDF documents!")
