export type DueAlertState = 'overdue' | 'today' | 'upcoming';
export type DueAlertDirection = 'collection' | 'payment';
export type DueAlertKind = 'invoice' | 'check' | 'promissory';

export interface DueAlert {
  id: string;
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
  rows: DueAlert[];
  total: number;
}
