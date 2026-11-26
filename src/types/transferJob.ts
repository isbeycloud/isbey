import type { IncomingTransferResult } from './invoiceTransfer';

export type TransferItem = { id: string; revision: string } | { id: string; startDate: string; endDate: string };
export interface TransferJobInput {
  requestId: string;
  direction: 'incoming' | 'outgoing';
  items: TransferItem[];
}
export interface TransferJob {
  id: string;
  direction: TransferJobInput['direction'];
  actorName: string;
  actorId: string;
  createdAt: string;
  updatedAt: string;
  total: number;
  processed: number;
  needsReview: number;
  status: 'queued' | 'running' | 'waiting' | 'completed';
  results: IncomingTransferResult[];
}
