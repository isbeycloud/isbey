/**
 * Muhasebe çekirdeği tipleri (2026-12-16 — Logo Cloud uyarlaması).
 * Sunucudaki `server/services/accountingLedger.ts` çıktılarının aynasıdır.
 */

export type AccountGroup = 'DONEN_VARLIK' | 'DURAN_VARLIK' | 'KISA_VADELI_YABANCI' | 'UZUN_VADELI_YABANCI' | 'OZKAYNAK' | 'GELIR' | 'GIDER' | 'MALIYET';

export interface AccountingAccount {
  code: string;
  name: string;
  group: AccountGroup;
  normalBalance: 'DEBIT' | 'CREDIT';
  tenantId?: string;
}

export interface AccountingTemplate {
  source: string;
  debit?: string;
  credit?: string;
  vatDebit?: string;
  vatCredit?: string;
  label?: string;
  isCustom?: boolean;
  tenantId?: string;
}

export interface JournalLine {
  id: string;
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  description?: string;
  ref?: string;
}

export interface JournalEntry {
  id: string;
  tenantId: string;
  sourceKey: string;
  source: string;
  documentNo: string;
  documentId: string;
  date: string;
  description: string;
  lines: JournalLine[];
  createdBy?: string;
  approximate?: boolean;
}

export interface SkippedRecord {
  source: string;
  documentNo: string;
  reason: string;
}

export interface TrialBalanceRow {
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  balanceDebit: number;
  balanceCredit: number;
}

export interface TrialBalance {
  rows: TrialBalanceRow[];
  totalDebit: number;
  totalCredit: number;
  totalBalanceDebit: number;
  totalBalanceCredit: number;
  balanced: boolean;
}

export interface LedgerAccount {
  accountCode: string;
  accountName: string;
  openingDebit: number;
  openingCredit: number;
  closingDebit: number;
  closingCredit: number;
  movements: Array<{ date: string; entryId: string; documentNo: string; description: string; debit: number; credit: number; balance: number }>;
}

export interface IncomeStatement {
  revenue: number;
  returnsAndDiscounts: number;
  netRevenue: number;
  costOfSales: number;
  grossProfit: number;
  operatingExpenses: number;
  otherIncome: number;
  financialExpenses: number;
  netProfit: number;
  rows: Array<{ code: string; name: string; amount: number }>;
}

export interface BalanceSheet {
  assets: { current: number; fixed: number; total: number; rows: Array<{ code: string; name: string; amount: number }> };
  liabilities: { shortTerm: number; longTerm: number; equity: number; total: number; rows: Array<{ code: string; name: string; amount: number }> };
  difference: number;
  balanced: boolean;
}

export interface AccountingSummary {
  success: boolean;
  entryCount: number;
  skippedCount: number;
  trialBalance: TrialBalance;
  incomeStatement: IncomeStatement;
  balanceSheet: BalanceSheet;
  from?: string;
  to?: string;
}

export interface FxDifferenceNote {
  id: string;
  tenantId: string;
  documentNo: string;
  type: 'DEBIT' | 'CREDIT';
  date: string;
  description?: string;
  currency: string;
  originalAmount: number;
  invoiceRate: number;
  paymentRate: number;
  bookAmount: number;
  actualAmount: number;
  difference: number;
  direction: 'GAIN' | 'LOSS' | 'NONE';
  invoiceId?: string;
  invoiceNo?: string;
  cashOrBankCode?: string;
  userId: string;
  createdAt: string;
}


// ─── Mizan & E-Defter Yol Göstericisi (2027-01-01) ───────────────────────────
export type GuidanceStatus = 'ok' | 'warning' | 'error' | 'info';
export interface GuidanceCheck {
  id: string;
  title: string;
  status: GuidanceStatus;
  detail: string;
  guide: string;
  actionTab?: 'mizan' | 'fisler' | 'yevmiye' | 'kebir' | 'gelir' | 'bilanco' | 'donemkilit';
}
export interface AccountingGuidance {
  tenantId: string;
  period: string;
  generatedAt: string;
  engine: 'rule-based';
  score: number;
  mizanReady: boolean;
  eDefterReady: boolean;
  blockers: string[];
  summary: string;
  checks: GuidanceCheck[];
  metrics: {
    entryCountInPeriod: number;
    totalDebit: number;
    totalCredit: number;
    balanceDifference: number;
    skippedCount: number;
    anomalyCount: number;
    invalidSnapshotCount: number;
    anomalyScanFailed: boolean;
  };
}
