/** 2026-12-17: Cari bakiye kapama (borç/alacak eşleştirme) — Logo Cloud uyarlaması. */
export interface BalanceClosureAllocationInput {
  debitTxId: string;
  creditTxId: string;
  amount: number;
}

export interface BalanceClosureLine {
  no: number;
  amount: number;
  debitTxId: string;
  debitDocumentNo: string;
  debitDate: string;
  debitDescription: string;
  creditTxId: string;
  creditDocumentNo: string;
  creditDate: string;
  creditDescription: string;
}

export interface BalanceClosure {
  id: string;
  tenantId?: string;
  documentNo: string;
  customerId: string;
  customerCode: string;
  customerTitle: string;
  date: string;
  currency: string;
  totalAmount: number;
  allocations: { id: string; debitTxId: string; creditTxId: string; amount: number }[];
  description?: string;
  status: 'ACTIVE' | 'CANCELLED';
  isCancelled: boolean;
  cancelReason?: string;
  cancelledAt?: string;
  createdAt: string;
  lines?: BalanceClosureLine[];
}

export interface OpenItemRow {
  transactionId: string;
  documentNo: string;
  documentType: string;
  date: string;
  maturityDate?: string;
  description: string;
  side: 'DEBIT' | 'CREDIT';
  originalAmount: number;
  allocatedAmount: number;
  remainingAmount: number;
  status: 'OPEN' | 'PARTIAL' | 'CLOSED';
}

export interface OpenItemsReport {
  customerId: string;
  customerCode: string;
  customerTitle: string;
  currency: string;
  debits: OpenItemRow[];
  credits: OpenItemRow[];
  totals: {
    debitOriginal: number; debitAllocated: number; debitRemaining: number;
    creditOriginal: number; creditAllocated: number; creditRemaining: number;
    matchedAmount: number; unmatchedAmount: number;
  };
  activeClosures: number;
}

export interface BalanceClosurePlan {
  customerId: string;
  customerCode: string;
  customerTitle: string;
  currency: string;
  date: string;
  totalAmount: number;
  allocations: BalanceClosureAllocationInput[];
  remainingDebit: number;
  remainingCredit: number;
  auto: boolean;
}
