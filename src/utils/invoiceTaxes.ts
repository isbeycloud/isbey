import { HIZLI_ISTISNA_LISTESI, HIZLI_TEVKIFAT_LISTESI } from '../data/hizliBilisimConstants';

export const VAT_RATES = [0, 1, 10, 20] as const;

const additionalFullWithholding = [
  ['805', '605'], ['807', '607'], ['809', '609'], ['810', '610'], ['811', '611'],
  ['813', '613'], ['815', '615'], ['816', '617'], ['819', '620'], ['820', '621'],
  ['821', '622'], ['822', '623'],
];
export const invoiceWithholdingCodes = [
  ...HIZLI_TEVKIFAT_LISTESI.filter(item => item.Kodu !== '802'),
  ...additionalFullWithholding.map(([code, partialCode]) => {
    const partial = HIZLI_TEVKIFAT_LISTESI.find(item => item.Kodu === partialCode)!;
    return { Kodu: code, Adi: partial.Adi.replace(/\(\d\/10\)$/, '(Tam Tevkifat - 10/10)'), Orani: 100 };
  }),
].sort((a, b) => a.Kodu.localeCompare(b.Kodu));
export const invoiceExemptionCodes = HIZLI_ISTISNA_LISTESI
  .filter(item => /^[23]\d{2}$/.test(item.Kodu) && !['308', '351'].includes(item.Kodu))
  .sort((a, b) => a.Kodu.localeCompare(b.Kodu));
export const zeroVatReason = HIZLI_ISTISNA_LISTESI.find(item => item.Kodu === '351')!;

export const findWithholding = (code?: string) => invoiceWithholdingCodes.find(item => item.Kodu === code);
export const findExemption = (code?: string) => HIZLI_ISTISNA_LISTESI.find(item => item.Kodu === code);
export const allowsExemption = (category?: string) => category === 'ISTISNA' || category === 'IADE';
/** 2026-12-29: Tevkifat kodu yalnız Tevkifat ve Tevkifat İade tiplerinde geçerlidir. */
export const allowsWithholding = (category?: string) => category === 'TEVKIFAT' || category === 'TEVKIFATIADE';
/**
 * 2026-12-29: Konaklama tipi iki yazımla geliyordu ('KONAKLAMA' ERP ekranında,
 * 'KONAKLAMAVERGISI' Hızlı Bilişim modelinde). Kayıtta tek kanonik kod kullanılır.
 */
export const normalizeInvoiceCategory = (category?: string | null): string | undefined => {
  const code = typeof category === 'string' ? category.trim() : '';
  if (!code) return undefined;
  return code === 'KONAKLAMAVERGISI' ? 'KONAKLAMA' : code;
};

export interface InvoiceLineTaxSelection {
  vatRate: number;
  exemptionReasonCode?: string;
  withholdingCode?: string;
}

export function validateInvoiceTaxes(category: string | undefined, lines: InvoiceLineTaxSelection[]): string | undefined {
  const normalizedCategory = normalizeInvoiceCategory(category);
  let hasExemption = false;
  let hasWithholding = false;

  for (const [index, line] of lines.entries()) {
    const prefix = `${index + 1}. satır`;
    if (!Number.isFinite(line.vatRate) || line.vatRate < 0 || line.vatRate > 100) return `${prefix} için KDV oranı geçersiz.`;
    if (line.exemptionReasonCode) {
      if (line.exemptionReasonCode === '308') return `${prefix} için 308 kodu, yatırım teşvik belgesi senaryosu gerektirir.`;
      if (line.exemptionReasonCode !== zeroVatReason.Kodu && !invoiceExemptionCodes.some(code => code.Kodu === line.exemptionReasonCode)) {
        return `${prefix} için KDV gerekçe kodu geçersiz.`;
      }
      if (line.vatRate !== 0) return `${prefix} için KDV gerekçe kodu yalnızca %0 KDV ile kullanılabilir.`;
      if (line.exemptionReasonCode !== zeroVatReason.Kodu) {
        if (!allowsExemption(normalizedCategory)) return `${prefix} için istisna kodu İstisna veya İade fatura tipinde kullanılabilir.`;
        hasExemption = true;
      }
    }
    if (normalizedCategory && ['SATIS', 'IADE', 'ISTISNA', 'TEVKIFAT', 'TEVKIFATIADE'].includes(normalizedCategory) && line.vatRate === 0 && !line.exemptionReasonCode) {
      return `${prefix} için %0 KDV gerekçesini seçin.`;
    }
    if (line.withholdingCode) {
      if (!allowsWithholding(normalizedCategory) || line.vatRate <= 0 || !findWithholding(line.withholdingCode)) {
        return `${prefix} için geçerli bir tevkifat kodu ve %0'dan büyük KDV oranı seçin.`;
      }
      hasWithholding = true;
    }
  }
  if (normalizedCategory === 'ISTISNA' && !hasExemption) return 'En az bir kalem için KDV istisna kodu seçin.';
  if (allowsWithholding(normalizedCategory) && !hasWithholding) return 'En az bir kalem için tevkifat kodu seçin.';
}

export const roundInvoiceMoney = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100;

export function calculateInvoiceLineTax(discountedTotal: number, vatRate: number, vatIncluded: boolean, withholdingRate = 0) {
  const net = vatIncluded ? discountedTotal / (1 + vatRate / 100) : discountedTotal;
  const lineTotal = roundInvoiceMoney(net);
  const vatAmount = vatIncluded
    ? roundInvoiceMoney(roundInvoiceMoney(discountedTotal) - lineTotal)
    : roundInvoiceMoney(net * vatRate / 100);
  const withholdingAmount = roundInvoiceMoney(vatAmount * withholdingRate);
  return {
    lineTotal,
    vatAmount,
    withholdingAmount,
    lineGrandTotal: roundInvoiceMoney(lineTotal + vatAmount - withholdingAmount),
  };
}
