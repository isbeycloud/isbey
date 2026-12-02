import type { IncomingTransferResult, InvoiceCardMatches } from './invoiceTransfer';
import type { DespatchSection } from '../data/hizliBilisimNavigation';

export const TRANSFER_SELECTION_LIMIT = 20;

export const transferDirections = ['incoming', 'outgoing', 'incoming-despatch', 'outgoing-despatch'] as const;
export type TransferDirection = typeof transferDirections[number];
export const isDespatchTransfer = (direction: TransferDirection): direction is DespatchSection =>
  direction === 'incoming-despatch' || direction === 'outgoing-despatch';
export const transferDirectionLabel: Record<TransferDirection, string> = {
  incoming: 'Gelen fatura aktarımı',
  outgoing: 'Giden fatura aktarımı',
  'incoming-despatch': 'Gelen irsaliye aktarımı',
  'outgoing-despatch': 'Giden irsaliye aktarımı',
};

export type TransferItem = ({ id: string; revision: string } | { id: string; startDate: string; endDate: string; revision?: string }) & {
  matches?: InvoiceCardMatches;
};
export interface TransferJobInput {
  requestId: string;
  direction: TransferDirection;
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
