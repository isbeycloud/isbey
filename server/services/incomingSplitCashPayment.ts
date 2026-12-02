import { randomUUID } from 'node:crypto';
import type { DatabaseState, Invoice } from '../db/schema';
import { IncomingDocumentError } from '../errors/incomingDocumentError';
import { isOwnedBy } from '../security/tenantOwnership';
import { normalizeCurrency } from './currencyCashRegister';

const invalid = (message: string): never => { throw new IncomingDocumentError('NOT_INGESTIBLE', message); };
const minor = (n: number) => Math.round((n + Number.EPSILON) * 100);

export function postIncomingSplitCashPayment(db: DatabaseState, tenantId: string, userId: string, username: string, invoice: Invoice, input: unknown, currency: string, rate: number) {
  if (!Array.isArray(input) || input.length !== 2 || currency === 'TRY') invalid('Dövizli fatura için iki ayrı kasa ve iki ödeme tutarı seçin.');
  const entries = input as unknown[];
  const scope = db.userScopes?.find(s => s.userId === userId && s.tenantId === tenantId)?.cashRegisterIds;
  const rows = entries.map(entry => {
    const { cashRegisterId, amount } = (entry ?? {}) as { cashRegisterId?: unknown; amount?: unknown };
    const cash = db.cashRegisters.find(c => c.id === cashRegisterId && isOwnedBy(c, tenantId) && c.active !== false && (!c.status || c.status === 'ACTIVE') && (!scope?.length || scope.includes(c.id)));
    if (!cash) return invalid('Seçilen kasalardan biri aktif değil veya erişiminiz yok.');
    const cashCurrency = normalizeCurrency(cash.currency);
    if (cashCurrency !== 'TRY' && cashCurrency !== currency) return invalid(`Yalnız TL ve ${currency} kasaları kullanılabilir.`);
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || !Number.isSafeInteger(minor(amount)) || Math.abs(amount - minor(amount) / 100) > 1e-8) return invalid('Her kasa için pozitif, en fazla iki ondalıklı bir tutar girin.');
    if (!db.cashTransactions.some(t => t.cashRegisterId === cash.id) && (Number(cash.balance || 0) !== 0 || Number(cash.openingBalance || 0) !== 0)) return invalid('Seçilen kasanın açılış bakiyesi hareketlerle doğrulanamadı. Önce kasa açılış kaydını kontrol edin.');
    const exchangeRate = cashCurrency === 'TRY' ? 1 : rate;
    const tryMinor = minor(amount * exchangeRate);
    if (!Number.isSafeInteger(tryMinor) || tryMinor <= 0) return invalid('Ödeme tutarının TL karşılığı geçersiz.');
    return { cash, amount, cashCurrency, exchangeRate, tryMinor };
  });
  if (rows[0].cash.id === rows[1].cash.id) invalid('İki farklı kasa seçin.');
  const paid = rows.reduce((sum, row) => sum + row.tryMinor, 0);
  if (!Number.isSafeInteger(paid) || paid > minor(invoice.grandTotal)) invalid('Ödemelerin TL karşılığı alış faturası toplamını aşamaz.');
  const now = new Date().toISOString();
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' }).format(new Date(now));
  const customer = db.customers.find(c => c.id === invoice.customerId && isOwnedBy(c, tenantId));
  if (!customer || normalizeCurrency(customer.currency) !== 'TRY') invalid('Bu ödeme için tedarikçinin cari para birimi TL olmalıdır.');
  for (const row of rows) {
    const id = randomUUID(), cashId = randomUUID(), tryAmount = row.tryMinor / 100;
    const description = `${invoice.invoiceNo} · İki kasadan alış faturası ödemesi (${row.amount} ${row.cashCurrency})`;
    db.cashTransactions.push({ id: cashId, tenantId, companyId: tenantId, cashRegisterId: row.cash.id, cashRegisterName: row.cash.name,
      type: 'PAYMENT', direction: 'OUT', category: 'INCOMING_INVOICE_SPLIT', documentNo: invoice.invoiceNo, relatedDocumentId: invoice.id, relatedAccountTxId: id,
      customerId: invoice.customerId, customerTitle: invoice.customerTitle, amount: row.amount, originalAmount: row.amount,
      currency: row.cashCurrency, exchangeRate: row.exchangeRate, description, date, userId, createdBy: username, createdAt: now });
    db.currentTransactions.push({ id, tenantId, companyId: tenantId, customerId: invoice.customerId, customerCode: invoice.customerCode,
      customerTitle: invoice.customerTitle, documentNo: invoice.invoiceNo, documentType: 'PAYMENT', debit: tryAmount, credit: 0, balance: 0,
      relatedInvoiceId: invoice.id, paymentMethod: 'CASH', description, date, userId, createdAt: now });
  }
  invoice.paidAmount = paid / 100;
  invoice.paymentStatus = paid === minor(invoice.grandTotal) ? 'PAID' : 'PARTIAL';
  invoice.paymentType = 'SPLIT';
  invoice.cashRegisterId = undefined;
  invoice.notes = `${invoice.notes || ''} İki kasadan ödeme: ${rows.map(row => `${row.cash.name}: ${row.amount} ${row.cashCurrency}`).join(' + ')} (toplam ${invoice.paidAmount.toFixed(2)} TL).`;
}

export function hasIncomingSplitCashPayment(db: DatabaseState, invoiceId: string, tenantId: string) {
  return db.cashTransactions.some(t => isOwnedBy(t, tenantId) && t.relatedDocumentId === invoiceId && t.category === 'INCOMING_INVOICE_SPLIT' && !t.isCancelled);
}
