import type { DatabaseState, InvoiceSeries, UserInvoicePreference } from '../db/schema';
import { isOwnedBy } from '../security/tenantOwnership';

export type InvoiceDirection = UserInvoicePreference['type'];
export type InvoiceChoices = { invoiceSeriesId?: unknown; invoiceDesignId?: unknown };

export function seriesForInvoice(db: DatabaseState, tenantId: string, type: InvoiceDirection) {
  return (db.invoiceSeries || []).filter(series => isOwnedBy(series, tenantId) && series.active !== false &&
    (!series.invoiceTypes.length || series.invoiceTypes.includes(type)));
}

export function designsForInvoice(db: DatabaseState, tenantId: string) {
  return (db.invoiceDesigns || []).filter(design => design.tenantId === tenantId);
}

export function invoiceSeriesPreview(series: InvoiceSeries) {
  return `${series.prefix}-${new Date().getFullYear()}-${String(series.lastNumber + 1).padStart(series.length || 6, '0')}`;
}

export function allocateInvoiceNumber(db: DatabaseState, tenantId: string, series: InvoiceSeries | undefined, nextDefault: () => string) {
  const nextNumber = () => {
    if (!series) return nextDefault();
    if (!Number.isSafeInteger(series.lastNumber) || series.lastNumber < 0 || series.lastNumber === Number.MAX_SAFE_INTEGER) {
      throw new Error('Fatura serisinin sayaç değeri geçersiz.');
    }
    const number = invoiceSeriesPreview(series);
    series.lastNumber += 1;
    return number;
  };
  const used = new Set((db.invoices || []).filter(invoice => isOwnedBy(invoice, tenantId)).map(invoice => invoice.invoiceNo));
  let number = nextNumber();
  while (used.has(number)) {
    const next = nextNumber();
    if (next === number) throw new Error('Fatura sayacı ilerletilemedi. Seri ayarlarını kontrol edin.');
    number = next;
  }
  return number;
}

function choiceId(value: unknown) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value === 'string' && value.trim() && value.length <= 160) return value.trim();
  throw new Error('Geçerli bir fatura serisi veya şablonu seçin.');
}

export function resolveInvoiceChoices(db: DatabaseState, tenantId: string, type: InvoiceDirection, choices: InvoiceChoices, userId?: string) {
  const personal = userId ? db.userInvoicePreferences?.find(row => row.tenantId === tenantId && row.userId === userId && row.type === type) : undefined;
  const explicitSeries = choiceId(choices.invoiceSeriesId);
  const explicitDesign = choiceId(choices.invoiceDesignId);
  const seriesId = choices.invoiceSeriesId === undefined ? personal?.invoiceSeriesId : explicitSeries;
  const designId = choices.invoiceDesignId === undefined ? personal?.invoiceDesignId : explicitDesign;
  const series = seriesForInvoice(db, tenantId, type).find(row => row.id === seriesId);
  const design = designsForInvoice(db, tenantId).find(row => row.id === designId);
  if (explicitSeries && !series) throw new Error('Seçilen fatura serisi bulunamadı, pasif veya fatura türüne uygun değil.');
  if (explicitDesign && !design) throw new Error('Seçilen fatura şablonu bulunamadı.');
  return { series, design };
}
