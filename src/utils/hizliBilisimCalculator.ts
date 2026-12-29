import type {
  HizliInvoiceHeader,
  HizliInvoiceLine,
  HizliLineTax,
  HizliTaxSummary,
} from '../types/hizliBilisim';
import { calculateInvoiceLineTax, findExemption, findWithholding, roundInvoiceMoney, validateInvoiceTaxes } from './invoiceTaxes';

export function validateHizliInvoiceTaxes(category: string, lines: HizliInvoiceLine[]) {
  const selections = [];
  for (const [index, line] of lines.entries()) {
    const taxes = line?.lineTaxes ?? [];
    if (!Array.isArray(taxes) || taxes.some(tax => !tax || typeof tax.Tax_Code !== 'string')) {
      return `${index + 1}. satır için vergi bilgileri geçersiz.`;
    }
    const vatTaxes = taxes.filter(tax => tax.Tax_Code === '0015');
    if (vatTaxes.length > 1) return `${index + 1}. satırda yalnızca bir KDV oranı kullanılabilir.`;
    const [vat] = vatTaxes;
    // 2026-12-29: Eksik KDV satırı sessizce %20 SAYILMAZ. Aksi hâlde kullanıcı
    // %10 seçse bile satırda 0015 unutulursa belge %20 ile kaydedilir/gönderilir.
    if (!vat || vat.Tax_Perc === undefined || vat.Tax_Perc === null || (vat.Tax_Perc as unknown) === '' || !Number.isFinite(Number(vat.Tax_Perc))) return `${index + 1}. satır için KDV oranı (0015) eksik.`;
    selections.push({ vatRate: Number(vat.Tax_Perc), exemptionReasonCode: vat.Tax_Exem_Code, withholdingCode: vat.Tevkifat_Code });
  }
  return validateInvoiceTaxes(category, selections);
}

/**
 * UUID v4 / ETTN Üretici
 */
export function generateEttn(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16).toUpperCase();
  });
}

/**
 * Para Formatı (2 Ondalık)
 */
export function formatCurrency(val: number, symbol: string = '₺'): string {
  if (isNaN(val)) return `0,00 ${symbol}`;
  return `${val.toLocaleString('tr-TR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${symbol}`;
}

/**
 * Tek bir fatura satırını hesaplar
 */
export function calculateHizliLine(
  line: HizliInvoiceLine,
  isKdvDahil: boolean = false
): HizliInvoiceLine {
  const qty = Math.max(0, Number(line.Quantity_Amount) || 0);
  const rawPrice = Math.max(0, Number(line.Price_Amount) || 0);
  const rawTotal = qty * rawPrice;

  // İskonto Hesaplama
  let discAmount = 0;
  let discPercent = Number(line.Allowance_Percent) || 0;

  if (line.AllowanceCalculatorType === 'Percent' || !line.AllowanceCalculatorType) {
    discPercent = Math.min(100, Math.max(0, discPercent));
    discAmount = (rawTotal * discPercent) / 100;
  } else {
    discAmount = Math.min(rawTotal, Math.max(0, Number(line.Allowance_Amount) || 0));
    discPercent = rawTotal > 0 ? (discAmount / rawTotal) * 100 : 0;
  }

  const baseAfterDiscount = Math.max(0, rawTotal - discAmount);

  // KDV ve Vergi Hesaplama
  // 2026-12-29: 0015 satırı yoksa sessizce %20 KDV ÜRETİLMEZ. Kullanıcının
  // seçtiği %10/%1/%0, eksik satırda %20'ye dönmemeli; eksik açık hatadır.
  if (!line.lineTaxes?.some(tax => tax.Tax_Code === '0015')) {
    throw new Error('Satırda KDV (0015) oranı eksik; varsayılan KDV uygulanmaz.');
  }
  const taxes = line.lineTaxes;
  const updatedTaxes: HizliLineTax[] = taxes.map((t) => {
    const perc = Number(t.Tax_Perc) || 0;
    let taxBase = baseAfterDiscount;
    let taxAmount = 0;

    if (t.Tax_Code === '0015') {
      const withholdingPercent = findWithholding(t.Tevkifat_Code)?.Orani;
      const amounts = calculateInvoiceLineTax(baseAfterDiscount, perc, isKdvDahil, (withholdingPercent ?? 0) / 100);
      return {
        ...t,
        Tax_Perc: perc,
        Tax_Base: amounts.lineTotal,
        Tax_Amnt: amounts.vatAmount,
        Tax_Exem_Reason: findExemption(t.Tax_Exem_Code)?.Adi ?? t.Tax_Exem_Reason,
        Tevkifat_Perc: withholdingPercent,
        Tevkifat_Amnt: withholdingPercent ? amounts.withholdingAmount : undefined,
      };
    } else {
      // Ek vergiler (Stopaj vb.)
      taxAmount = (taxBase * perc) / 100;
      return {
        ...t,
        Tax_Base: Number(taxBase.toFixed(2)),
        Tax_Amnt: Number(taxAmount.toFixed(2)),
      };
    }
  });

  const vat = updatedTaxes.find(tax => tax.Tax_Code === '0015')!;
  return {
    ...line,
    Allowance_Percent: Number(discPercent.toFixed(2)),
    Allowance_Amount: roundInvoiceMoney(discAmount),
    Price_Total: vat.Tax_Base,
    lineTaxes: updatedTaxes,
  };
}

/**
 * Tüm Fatura Başlığı ve Genel Toplamlarını Hesaplar
 */
export function calculateHizliInvoiceTotals(
  header: HizliInvoiceHeader,
  lines: HizliInvoiceLine[],
  vatIncluded = false,
): {
  header: HizliInvoiceHeader;
  taxSummaries: HizliTaxSummary[];
  totalTevkifat: number;
} {
  let netBase = 0;
  let allowanceTotalAmount = 0; // Toplam İskonto
  let totalKdv = 0;
  let totalTevkifat = 0;
  let totalOtherTaxes = 0;

  const taxMap = new Map<string, HizliTaxSummary>();

  for (const line of lines) {
    const discSum = line.Allowance_Amount || 0;
    const vatRate = Number(line.lineTaxes?.find(tax => tax.Tax_Code === '0015')?.Tax_Perc ?? 0);
    netBase += Number(line.Price_Total) || 0;
    allowanceTotalAmount += roundInvoiceMoney(vatIncluded ? discSum / (1 + vatRate / 100) : discSum);

    for (const tax of line.lineTaxes || []) {
      const key = `${tax.Tax_Code}_${tax.Tax_Perc}_${tax.Tax_Exem_Code ?? ''}`;
      const existing = taxMap.get(key) || {
        Tax_Code: tax.Tax_Code,
        Tax_Name: tax.Tax_Name || (tax.Tax_Code === '0015' ? 'KDV' : 'Vergi'),
        Tax_Perc: tax.Tax_Perc,
        Tax_Base: 0,
        Tax_Amnt: 0,
        Tax_Exem_Code: tax.Tax_Exem_Code,
        Tax_Exem_Reason: tax.Tax_Exem_Reason,
      };

      existing.Tax_Base += tax.Tax_Base || 0;
      existing.Tax_Amnt += tax.Tax_Amnt || 0;
      taxMap.set(key, existing);

      if (tax.Tax_Code === '0015') {
        totalKdv += tax.Tax_Amnt || 0;
        if (tax.Tevkifat_Amnt) {
          totalTevkifat += tax.Tevkifat_Amnt;
        }
      } else {
        totalOtherTaxes += tax.Tax_Amnt || 0;
      }
    }
  }

  // Vergiler Dahil Toplam = Net Matrah + KDV + Diğer Vergiler
  const taxInclusiveAmount = netBase + totalKdv + totalOtherTaxes;
  // Ödenecek Tutar = Vergiler Dahil Toplam - Alıcı Tarafından Tevkif Edilen KDV
  const payableAmount = Math.max(0, taxInclusiveAmount - totalTevkifat);

  const taxSummaries: HizliTaxSummary[] = Array.from(taxMap.values()).map((t) => ({
    ...t,
    Tax_Base: Number(t.Tax_Base.toFixed(2)),
    Tax_Amnt: Number(t.Tax_Amnt.toFixed(2)),
  }));

  const updatedHeader: HizliInvoiceHeader = {
    ...header,
    LineExtensionAmount: roundInvoiceMoney(netBase + allowanceTotalAmount),
    AllowanceTotalAmount: Number(allowanceTotalAmount.toFixed(2)),
    TaxInclusiveAmount: Number(taxInclusiveAmount.toFixed(2)),
    PayableAmount: Number(payableAmount.toFixed(2)),
    Taxes: taxSummaries,
  };

  return {
    header: updatedHeader,
    taxSummaries,
    totalTevkifat: Number(totalTevkifat.toFixed(2)),
  };
}
