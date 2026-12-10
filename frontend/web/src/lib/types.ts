/**
 * Contracts for the Recorda API.
 *
 * These mirror the FastAPI schemas in apps/api/schemas.py. Money and
 * quantities are strings on purpose: the backend uses Decimal, and the UI
 * must never introduce binary-float drift into a financial figure.
 */

export type DocumentType =
  | "PURCHASE_ORDER"
  | "GOODS_RECEIPT_NOTE"
  | "SUPPLIER_INVOICE"
  | "DELIVERY_CHALLAN"
  | string;

export type DocumentStatus = "INGESTED" | "VERIFIED" | "REJECTED" | string;

export type VerificationStatus =
  | "PENDING_REVIEW"
  | "IN_REVIEW"
  | "APPROVED"
  | "REJECTED"
  | "RESUBMITTED"
  | string;

export type ExceptionStatus =
  | "OPEN"
  | "UNDER_REVIEW"
  | "RESOLVED"
  | "REJECTED"
  | "REOPENED"
  | string;

export type Severity = "CRITICAL" | "WARNING" | "INFO" | string;

/**
 * The four authorization roles enforced by the backend. Legacy department
 * values (MANAGEMENT, AUDITOR, PROCUREMENT) exist only in historical
 * exception data and never grant access.
 */
export type AuthRole = "ADMIN" | "PO" | "STORES" | "FINANCE";

export const AUTH_ROLES: AuthRole[] = ["ADMIN", "PO", "STORES", "FINANCE"];

/** Mirrors the backend UserResponse schema. */
export interface UserRecord {
  id: string;
  email: string;
  full_name: string;
  role: AuthRole;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

export type OwnerQueue = "Stores" | "Finance" | "Procurement";

export interface Supplier {
  id: string;
  name: string;
  code: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  address: string | null;
  created_at: string;
  updated_at: string;
}

export interface DocumentRecord {
  id: string;
  document_type: DocumentType;
  document_number: string | null;
  po_reference: string | null;
  purchase_order_id: string | null;
  supplier_id: string | null;
  sha256: string;
  s3_key: string | null;
  file_name: string | null;
  mime_type: string | null;
  file_size: number | null;
  status: DocumentStatus;
  created_at: string;
  updated_at: string;
}

/** Returned specifically from POST /v1/documents/upload - extends DocumentRecord. */
export interface UploadedDocumentRecord extends DocumentRecord {
  classifier_predicted_type: string | null;
  classifier_confidence: number | null;
  /** true = type matches, false = mismatch, null = classifier could not determine */
  type_match: boolean | null;
  validation_warnings: string[];
}

export interface ExtractionRecord {
  id: string;
  document_id: string;
  ocr_run_id: string | null;
  run_number: number;
  document_type: string;
  extractor_version: string;
  status: string;
  fields: Record<string, unknown> | null;
  line_items: Record<string, unknown>[] | null;
  field_provenance: Record<string, unknown> | null;
  validation_warnings: Record<string, unknown>[] | null;
  needs_human_review: boolean;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface VerificationRecord {
  id: string;
  document_id: string;
  extraction_id: string;
  status: VerificationStatus;
  version: number;
  verified_fields: Record<string, unknown> | null;
  verified_line_items: Record<string, unknown>[] | null;
  assigned_reviewer_id: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  rejection_reason: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface CorrectionRecord {
  id: string;
  verification_id: string;
  document_id: string;
  correction_type: string;
  field_name: string | null;
  line_item_index: number | null;
  original_value: unknown;
  corrected_value: unknown;
  reason: string | null;
  corrected_by: string;
  created_at: string;
}

export interface OcrRunRecord {
  id: string;
  document_id: string;
  run_number: number;
  status: string;
  ocr_engine: string;
  ocr_version: string | null;
  total_pages: number;
  full_text: string | null;
  confidence_score: number | null;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
  pages: Array<{
    id: string;
    page_number: number;
    raw_text: string;
    text_blocks: Array<Record<string, unknown>> | null;
    confidence_score: number | null;
    created_at: string;
  }> | null;
}

export interface ReconciliationExceptionHistory {
  id: string;
  exception_id: string;
  action: string;
  actor_id: string;
  from_status: string | null;
  to_status: string | null;
  note: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
}

export interface EvidenceDocument {
  id: string;
  document_type: DocumentType;
  document_number: string | null;
  po_reference: string | null;
  status: DocumentStatus;
  source: "human" | "ai" | "none";
  supplier_name: string | null;
}

export interface ReconciliationException {
  id: string;
  discrepancy_id: string;
  reconciliation_run_id: string;
  exception_type: string;
  severity: Severity;
  description: string;
  supplier_name: string | null;
  po_document_id: string | null;
  po_reference: string | null;
  related_document_ids: string[] | null;
  financial_impact: string;
  currency: string;
  status: ExceptionStatus;
  item_code: string | null;
  line_item_description: string | null;
  source_evidence: Record<string, unknown> | null;
  resolution_notes: string | null;
  resolution_supporting_information: Record<string, unknown> | null;
  resolved_by: string | null;
  resolved_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  history: ReconciliationExceptionHistory[];
}

export interface ExceptionListResponse {
  items: ReconciliationException[];
  total: number;
  limit: number;
  offset: number;
}

export interface ReconciliationDiscrepancy {
  id: string;
  run_id: string;
  discrepancy_type: string;
  severity: Severity;
  item_code: string | null;
  line_item_description: string | null;
  expected_value: string | null;
  actual_value: string | null;
  delta_value: string | null;
  currency: string;
  amount_at_risk: string;
  source_evidence: Record<string, unknown> | null;
  explanation: string;
  created_at: string;
}

export interface ExtractionSnapshot {
  extraction_id: string;
  run_number: number;
  status: string;
  fields: Record<string, unknown> | null;
  line_items: Record<string, unknown>[] | null;
  field_provenance: Record<string, unknown> | null;
  validation_warnings: Record<string, unknown>[] | null;
}

export interface VerificationSnapshot {
  verification_id: string;
  status: string;
  version: number;
  verified_fields: Record<string, unknown> | null;
  verified_line_items: Record<string, unknown>[] | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
}

export interface ReportDocument {
  document_id: string;
  document_type: DocumentType;
  document_number: string | null;
  po_reference: string | null;
  supplier_name: string | null;
  status: DocumentStatus;
  is_root: boolean;
  is_purchase_order: boolean;
  ai_extraction: ExtractionSnapshot | null;
  human_verification: VerificationSnapshot | null;
}

export interface ReconciliationReport {
  run_id: string;
  root_document_id: string;
  po_document_id: string | null;
  status: string;
  summary: Record<string, unknown> | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  po_reference: string | null;
  supplier_name: string | null;
  documents: ReportDocument[];
  discrepancies: ReconciliationDiscrepancy[];
  financial_impact_by_currency: Record<string, string>;
  total_amount_at_risk: string;
}

export interface DashboardMetrics {
  total_suppliers: number;
  total_purchase_orders: number;
  total_documents: number;
  documents_awaiting_review: number;
  open_exceptions: number;
  resolved_exceptions: number;
  late_deliveries: number;
  partial_deliveries: number;
  financial_discrepancies: number;
}

export interface ClassifierMetrics {
  model_version: string;
  accuracy: number;
  precision: number;
  recall: number;
  f1_score: number;
  confusion_matrix: Record<string, Record<string, number>>;
  sample_size: number;
}

export interface HealthResponse {
  status: string;
  timestamp: string;
  service: string;
}

export interface ApiErrorPayload {
  status: number;
  message: string;
  detail?: string;
}

export interface SearchResult {
  exceptions: Array<{
    id: string;
    title: string;
    subtitle: string;
    status: string;
    severity: string;
  }>;
  documents: Array<{
    id: string;
    title: string;
    subtitle: string;
    status: string;
    documentType: string;
  }>;
}

export interface CaseDocumentRecord extends DocumentRecord {
  verification_status: VerificationStatus | null;
  extraction_id: string | null;
  extraction_status: string | null;
  has_extraction: boolean;
  can_review: boolean;
  fields: Record<string, unknown> | null;
  line_items: Record<string, unknown>[] | null;
}

export interface CaseReconciliationRun {
  id: string;
  root_document_id: string;
  po_document_id: string | null;
  status: string;
  reconciled_document_ids: string[] | null;
  summary: Record<string, unknown> | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  discrepancies: ReconciliationDiscrepancy[];
}

export type CaseReviewClaimStatus = "PENDING" | "APPROVED" | "REJECTED" | "USED" | string;

export interface CaseReviewClaim {
  id: string;
  case_id: string;
  case_number: string | null;
  case_name: string | null;
  case_status: string | null;
  document_id: string | null;
  document_type: string | null;
  document_number: string | null;
  reason: string;
  status: CaseReviewClaimStatus;
  requested_by_email: string;
  requested_by_name: string;
  requested_by_role: string;
  reviewed_by_email: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  consumed_at: string | null;
  created_at: string;
  can_decide: boolean;
}

export interface CaseAuditEvent {
  id: string;
  action: string;
  actor_email: string;
  actor_name: string;
  actor_role: string;
  details: Record<string, unknown> | null;
  created_at: string;
}

export interface CasePermissions {
  can_reconcile: boolean;
  can_review_again: boolean;
  can_close_case: boolean;
  can_close_as_is: boolean;
  can_request_review: boolean;
  can_decide_review_claim: boolean;
  deletable_document_ids: string[];
}

export interface CaseRecord {
  id: string;
  case_number: string;
  name: string;
  po_number: string | null;
  status: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  closed_at: string | null;
  closed_by: string | null;
  close_reason: string | null;
  close_mode: string | null;
  documents: CaseDocumentRecord[];
  latest_reconciliation: CaseReconciliationRun | null;
  latest_claim: CaseReviewClaim | null;
  active_claim: CaseReviewClaim | null;
  claims: CaseReviewClaim[];
  audit_events: CaseAuditEvent[];
  permissions: CasePermissions;
}

export interface CaseActionResponse {
  outcome: "RECONCILED" | "NEEDS_REVIEW" | string;
  message: string;
  run_id: string | null;
  run_status: string | null;
  review_documents: CaseDocumentRecord[];
}

export interface CaseDocumentDeleteResponse {
  document_id: string;
  case_id: string;
  case_status: string;
  consumed_claim_id: string | null;
}

export interface CreatePurchaseOrderItemInput {
  line_item_id: string;
  item_code?: string | null;
  description: string;
  ordered_quantity: number;
  unit: string;
  unit_price: number;
  total_price?: number;
}

export interface PurchaseOrderItemRecord {
  id: string;
  purchase_order_id: string;
  line_item_id: string;
  item_code: string | null;
  description: string;
  ordered_quantity: string | number;
  unit: string;
  unit_price: string | number;
  total_price: string | number;
}

export interface PurchaseOrderReviewRecord {
  id: string;
  purchase_order_id: string;
  revision_number: number;
  action: string;
  actor_email: string;
  actor_name: string | null;
  actor_role: string;
  notes: string | null;
  snapshot_data: Record<string, unknown> | null;
  created_at: string;
}

export interface PurchaseOrderRecord {
  id: string;
  po_number: string;
  supplier_id: string | null;
  order_date: string | null;
  total_amount: string | number;
  currency: string;
  status: string;
  revision_number: number;
  created_by: string | null;
  case_id: string | null;
  rejection_reason: string | null;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
  updated_at: string;
  supplier?: Supplier | null;
  items?: PurchaseOrderItemRecord[];
  reviews?: PurchaseOrderReviewRecord[];
}
