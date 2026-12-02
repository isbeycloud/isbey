export interface InvoiceCardMatches {
  customerId?: string;
  lines?: { lineNo: string; productId: string }[];
}

export type InvoiceMatchReason = 'tax-id' | 'product-code' | 'history' | 'name-unit' | 'manual';

export interface InvoiceMatchingReview {
  party?: { title: string; taxNumber: string; issue: string; canCreate?: boolean; matchedLabel?: string; matchedBy?: InvoiceMatchReason };
  lines: { lineNo: string; name: string; code?: string; unit: string; issue: string; canCreate?: boolean; matchedLabel?: string; matchedBy?: InvoiceMatchReason }[];
}

export interface InvoiceTransferPreviewRequest {
  tenantId?: string;
  direction: 'incoming' | 'outgoing';
  startDate: string;
  endDate: string;
  documents: { id: string; matches?: InvoiceCardMatches }[];
  robot?: boolean;
}

export interface IncomingTransferPreview {
  id: string;
  number: string;
  date: string;
  supplier: string;
  currency: string;
  declared: number | null;
  computed: number | null;
  declaredTry?: number | null;
  exchangeRate?: number | null;
  newSupplier?: string | null;
  newProducts?: { code: string; name: string }[];
  state: 'ready' | 'review' | 'done';
  revision: string | null;
  issue: string;
  suggestion: string;
  matching?: InvoiceMatchingReview;
  robotMatches?: InvoiceCardMatches;
}

export interface IncomingTransferResult {
  id: string;
  outcome: 'imported' | 'review' | 'done';
  message: string;
  invoiceNo?: string;
  waybillNo?: string;
}
