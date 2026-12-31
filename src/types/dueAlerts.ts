export type DueAlertState = 'overdue' | 'today' | 'upcoming';
export type DueAlertDirection = 'collection' | 'payment';
export type DueAlertKind = 'invoice' | 'check' | 'promissory';
export type DueAlertFilters = {
  state?: DueAlertState | 'soon';
  direction?: DueAlertDirection;
  kind?: DueAlertKind | 'instrument';
  customerId?: string;
};
export type DueAlertGroup = 'overdueCollections' | 'upcomingPayments' | 'upcomingInstruments';
export type DueAlertTotals = Record<DueAlertGroup, { count: number; amounts: Record<string, number> }>;

export interface DueAlert {
  id: string;
  customerId?: string;
  kind: DueAlertKind;
  direction: DueAlertDirection;
  state: DueAlertState;
  documentNo: string;
  customerTitle: string;
  dueDate: string;
  amount: number;
  currency: string;
}

export interface DueAlertResponse {
  success: boolean;
  counts: Record<DueAlertState, number>;
  groups: DueAlertTotals;
  rows: DueAlert[];
  total: number;
}
