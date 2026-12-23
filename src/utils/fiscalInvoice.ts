import { roundInvoiceMoney } from './invoiceTaxes';
import { calculateInvoiceLine } from './invoiceLineMath';
interface FiscalInvoiceShape {
  fiscalCurrency?: 'TRY'; currency?: string; exchangeRate?: number; notes?: string;
  subTotal: number; totalDiscount: number; totalVat: number; grandTotal: number; paidAmount: number;
  totalWithholding?: number; withholdingAmount?: number; payableVat?: number;
  items: { unitPrice:number; quantity:number; discount1:number; discount2:number; vatRate:number; vatIncluded:boolean; withholdingRate?:number; discountAmount:number; lineTotal:number; vatAmount:number; lineGrandTotal:number; withholdingAmount?:number }[];
}
/** Creates a separate official TRY view; never mutates the foreign ledger record. */
export function fiscalInvoice<T extends FiscalInvoiceShape>(invoice: T): T {
  if (invoice.fiscalCurrency !== 'TRY' || !invoice.currency || invoice.currency === 'TRY') return invoice;
  const rate = Number(invoice.exchangeRate);
  if (!(rate > 0) || !Number.isFinite(rate)) throw new Error('TL resmi fatura için kayıtlı geçerli kur gereklidir.');
  if (!['USD','EUR','GBP'].includes(invoice.currency)) throw new Error('Resmi fatura dövizi desteklenmiyor.');
  const items = invoice.items.map(item => {
    const unitPrice = Math.round(item.unitPrice * rate * 1e6) / 1e6;
    const raw = item.quantity * unitPrice;
    if (!Number.isFinite(raw) || Math.abs(raw)>Number.MAX_SAFE_INTEGER/100) throw new Error('TL resmi belge tutarı güvenli hesaplama sınırını aşıyor.');
    const { otvAmount, ...tax } = calculateInvoiceLine({ ...item, unitPrice });
    return { ...item, unitPrice, ...tax, ...('otvRate' in item || 'otvAmount' in item ? { otvAmount } : {}) };
  });
  const sum = (key: 'lineTotal'|'vatAmount'|'discountAmount'|'withholdingAmount'|'lineGrandTotal') => roundInvoiceMoney(items.reduce((total,item)=>total+(item[key]||0),0));
  const totalWithholding=sum('withholdingAmount'),totalVat=sum('vatAmount');
  return { ...invoice, currency:'TRY',exchangeRate:1,items,subTotal:sum('lineTotal'),totalDiscount:sum('discountAmount'),
    totalVat,totalWithholding,payableVat:roundInvoiceMoney(totalVat-totalWithholding),withholdingAmount:totalWithholding,
    grandTotal:sum('lineGrandTotal'),paidAmount:roundInvoiceMoney(invoice.paidAmount*rate),
    notes:`${invoice.notes || ''}\nMuhasebe kaydı ${invoice.currency}; 1 ${invoice.currency} = ${rate} TRY. Resmi belge TL düzenlenmiştir.`.trim() };
}

