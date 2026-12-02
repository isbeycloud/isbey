import { storage } from '../db/storage';
import { IncomingDocumentError } from '../errors/incomingDocumentError';
import { createIncomingTransferCards, inspectIncomingTransfer, type IncomingCardAccess } from './incomingBulkTransfer';
import { IncomingInvoiceService } from './incomingInvoiceService';
import type { IncomingTransferResult, InvoiceCardMatches } from '../../src/types/invoiceTransfer';

export type TransferActor = { id: string; name: string };
export async function transferIncomingItem(tenantId: string, actor: TransferActor, selection: { id: string; revision: string; matches?: InvoiceCardMatches },
  access: IncomingCardAccess, verify = () => {}): Promise<IncomingTransferResult> {
  const { id, revision } = selection;
  try {
    return await storage.runTransactionForTenant(tenantId, async draft => {
      verify();
      const record = (draft.incomingInvoices || []).find(row => row.tenantId === tenantId && row.id === id);
      if (!record) return { id, outcome: 'review', message: 'Belge bulunamadı.' };
      if (record.status === 'CONVERTED_TO_PURCHASE') return { id, outcome: 'done', message: 'Belge zaten alışa işlendi.' };
      const preview = inspectIncomingTransfer(tenantId, record, access, selection.matches);
      if (!preview.transfer || revision !== preview.revision) return { id, outcome: 'review', message: 'Belge veya eşleşme değişti. Önizlemeyi yenileyin.' };
      createIncomingTransferCards(draft, tenantId, preview.transfer, actor.id, actor.name);
      const invoice = await IncomingInvoiceService.approveAndConvert(id, tenantId, actor.id, actor.name, preview.transfer.decisions);
      return { id, outcome: 'imported', message: 'Alış faturası, stok ve cari hareketi kaydedildi.', invoiceNo: invoice.invoiceNo };
    });
  } catch (error) {
    if (!(error instanceof IncomingDocumentError)) throw error;
    return { id, outcome: 'review', message: error.message };
  }
}
