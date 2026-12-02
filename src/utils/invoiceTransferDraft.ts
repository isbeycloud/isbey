import type { InvoiceCardMatches } from '../types/invoiceTransfer';
import { TRANSFER_SELECTION_LIMIT } from '../types/transferJob';
import type { InvoiceDateRange } from './invoiceDateRanges';

export type InvoiceTransferMode = 'list' | 'plan';
export type InvoiceTransferDirection = 'incoming' | 'outgoing';
export type InvoiceMatchingDocument = { id: string; number?: string; party?: string; date?: string; sourceDates?: InvoiceDateRange };

export type InvoiceTransferDraft = {
  id: string;
  mode: InvoiceTransferMode;
  direction: InvoiceTransferDirection;
  open: boolean;
  documents: InvoiceMatchingDocument[];
  matches: [string, InvoiceCardMatches][];
  submission?: { id: string; documentIds: string[]; edited?: boolean };
};

export function invoiceTransferDraftKey(userId?: string, tenantId?: string) {
  return userId && tenantId ? `isbey.invoice-transfer.v1.${encodeURIComponent(userId)}:${encodeURIComponent(tenantId)}` : undefined;
}

export function readInvoiceTransferDraft(key?: string): InvoiceTransferDraft | undefined {
  if (!key) return;
  try {
    const draft = JSON.parse(localStorage.getItem(key) ?? 'null') as InvoiceTransferDraft | null;
    if (draft && typeof draft.id === 'string' && typeof draft.open === 'boolean' && ['incoming', 'outgoing'].includes(draft.direction) &&
        ['list', 'plan'].includes(draft.mode) && Array.isArray(draft.matches) &&
        draft.matches.every(entry => Array.isArray(entry) && typeof entry[0] === 'string' && entry[1] &&
          (entry[1].lines === undefined || Array.isArray(entry[1].lines))) &&
        Array.isArray(draft.documents) && draft.documents.length > 0 && draft.documents.length <= TRANSFER_SELECTION_LIMIT &&
        draft.documents.every(doc => typeof doc?.id === 'string' && (draft.direction === 'incoming' ||
          (typeof doc.sourceDates?.startDate === 'string' && typeof doc.sourceDates?.endDate === 'string'))) &&
        (!draft.submission || (typeof draft.submission.id === 'string' && Array.isArray(draft.submission.documentIds) &&
          draft.submission.documentIds.every(id => typeof id === 'string')))) return draft;
  } catch {
    // Storage may be unavailable or a saved value may be unreadable.
  }
}

export function writeInvoiceTransferDraft(key: string, draft?: InvoiceTransferDraft) {
  try {
    if (!draft) localStorage.removeItem(key);
    else {
      const documents = draft.documents.map(({ id, sourceDates }) => ({ id, sourceDates }));
      localStorage.setItem(key, JSON.stringify({ ...draft, documents }));
    }
    return true;
  } catch {
    return false;
  }
}
