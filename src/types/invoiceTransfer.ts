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
}

export interface IncomingTransferResult {
  id: string;
  outcome: 'imported' | 'review' | 'done';
  message: string;
  invoiceNo?: string;
}
