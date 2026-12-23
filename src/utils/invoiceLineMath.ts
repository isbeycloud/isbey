/**
 * İŞBEY CLOUD — FATURA SATIR HESABI (D3, 2026-12-23)
 * ============================================================
 * Tek paylaşılan saf fonksiyon: hem istemci (NewInvoiceModal, POSSalesView,
 * fiscalInvoice, hizliBilisimCalculator) hem sunucu (legacy invoices route,
 * DocumentConversionService) aynı kuralları uygular.
 *
 * KAPSAM (kullanıcı kararı D3: "5 kademe iskonto / ÖTV / tevkifatı hesaplamaya dahil et"):
 *   1. 5 KADEME İSKONTO: `discount1..5` yüzdeleri SIRAYLA (kademeli) uygulanır:
 *      brut × (1−d1/100) × (1−d2/100) × … × (1−d5/100).
 *      Eski davranış (yalnız d1, d2) d3..d5 boş/0 olduğunda BİREBİR aynıdır.
 *   2. ÖTV: ürün `otvRate` (%) — KDV matrahına DÂHİL edilir (ÖTV KDV matrahına
 *      girer): önce iskonto, sonra ÖTV = iskonto sonrası × otvRate/100,
 *      sonra KDV = (iskonto sonrası + ÖTV) × vatRate/100.
 *      `otvRate` yok/0 ise eski hesap aynen.
 *   3. TEVKİFAT: satır `withholdingRate` (0..1 oran; ör. 0.5 = %50) KDV üzerinden
 *      hesaplanır (eski davranış). Cari kartı `withholdingRate` (%0-100) satırda
 *      tevkifat kodu/rate yoksa VE fatura türü tevkifat uygunsa devreye girer.
 *   4. KDV MUAFİYETİ (cari `vatExempt`): satır KDV'si 0 kabul edilir (yalnız cari
 *      muaf işaretliyse; `vatRate` yine bilgi olarak kalır).
 *
 * ⚠️ VARSAYILAN DAVRANIŞ KORUNUR: tüm yeni alanlar yoksa (undefined/0) çıktı
 * eski `calculateInvoiceLineTax` sonucuyla BİREBİR aynıdır.
 */
import { roundInvoiceMoney } from './invoiceTaxes';

export interface InvoiceLineDiscounts {
  discount1?: number;
  discount2?: number;
  discount3?: number;
  discount4?: number;
  discount5?: number;
  /** KDV dâhil birim fiyat mı? (eski sözleşme: vatIncluded) */
  vatIncluded?: boolean;
  /** KDV oranı % (0..100). */
  vatRate: number;
  /** ÖTV oranı % (0..100) — varsa KDV matrahına dâhil edilir. */
  otvRate?: number;
  /** Tevkifat oranı 0..1 (satır/kod bazlı; ör. %50 → 0.5). */
  withholdingRate?: number;
  /** Cari kartı KDV muafı ise KDV 0 alınır. */
  vatExempt?: boolean;
}

export interface InvoiceLineResult {
  /** İskontolar sonrası, ÖTV dâhil, KDV hariç net satır tutarı. */
  lineTotal: number;
  /** ÖTV tutarı (iskontolu matrah × otvRate). */
  otvAmount: number;
  /** Hesaplanan KDV tutarı. */
  vatAmount: number;
  /** Tevkifat tutarı (KDV × withholdingRate). */
  withholdingAmount: number;
  /** Satır toplamı = lineTotal + vatAmount − withholdingAmount. */
  lineGrandTotal: number;
  /** İskonto toplamı (ham − iskontolu). */
  discountAmount: number;
}

const pct = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};

/**
 * Bir satırın tüm tutarlarını hesaplar. `quantity * unitPrice` ham tutardır.
 * Eski davranış (tüm yeni alanlar boş) `calculateInvoiceLineTax` ile aynı
 * yuvarlamaları kullanır.
 */
export function calculateInvoiceLine(input: {
  quantity: number;
  unitPrice: number;
} & InvoiceLineDiscounts): InvoiceLineResult {
  const qty = Number(input.quantity) || 0;
  const price = Number(input.unitPrice) || 0;
  const rawTotal = qty * price;

  const d1 = Math.min(100, pct(input.discount1));
  const d2 = Math.min(100, pct(input.discount2));
  const d3 = Math.min(100, pct(input.discount3));
  const d4 = Math.min(100, pct(input.discount4));
  const d5 = Math.min(100, pct(input.discount5));
  // Kademeli iskonto: her kademe kalan tutara uygulanır.
  const afterDiscounts = rawTotal * (1 - d1 / 100) * (1 - d2 / 100) * (1 - d3 / 100) * (1 - d4 / 100) * (1 - d5 / 100);
  const discountAmount = roundInvoiceMoney(rawTotal - afterDiscounts);

  const vatRate = pct(input.vatRate);
  const otvRate = Math.min(100, pct(input.otvRate));
  const withholdingRate = Math.max(0, Math.min(1, Number(input.withholdingRate) || 0));

  if (input.vatIncluded) {
    // KDV DÂHİL fiyat. ESKİ SÖZLEŞME: önce KDV çıkarılır (tot / (1+kdv/100)),
    // KDV = tot − net. ÖTV varsa KDV'li tutardan ÖTV de ayrıca çıkarılır (ÖTV
    // KDV matrahına dâhil olduğundan sıra: KDV → ÖTV → net).
    const withoutVat = afterDiscounts / (1 + vatRate / 100);
    const lineTotal = input.vatExempt ? roundInvoiceMoney(afterDiscounts) : roundInvoiceMoney(withoutVat);
    // ÖTV: KDV hariç tutarın içinden ayrılır (ÖTV = kdvDahilÖtvDahil − kdvDahil).
    const otvAmount = input.vatExempt || otvRate <= 0
      ? 0
      : roundInvoiceMoney(withoutVat - withoutVat / (1 + otvRate / 100));
    const vatAmount = input.vatExempt ? 0 : roundInvoiceMoney(roundInvoiceMoney(afterDiscounts) - lineTotal);
    // Net: ÖTV düşülür (KDV dâhil fiyattaki gerçek mal/hizmet bedeli).
    const lineTotalExOtv = roundInvoiceMoney(lineTotal - otvAmount);
    const withholdingAmount = roundInvoiceMoney(vatAmount * withholdingRate);
    const net = input.vatExempt ? lineTotal : lineTotalExOtv;
    return {
      lineTotal: net,
      otvAmount, vatAmount, withholdingAmount,
      // Satır toplamı = net mal bedeli + ÖTV + KDV − tevkifat (ÖTV toplama DÂHİL).
      lineGrandTotal: roundInvoiceMoney(net + otvAmount + vatAmount - withholdingAmount),
      discountAmount,
    };
  }

  // KDV HARİÇ: önce ÖTV (iskontolu matrah üzerine), sonra KDV (matrah + ÖTV).
  const lineTotal = roundInvoiceMoney(afterDiscounts);
  const otvAmount = otvRate > 0 ? roundInvoiceMoney(afterDiscounts * otvRate / 100) : 0;
  const vatBase = afterDiscounts + otvAmount;
  const vatAmount = input.vatExempt ? 0 : roundInvoiceMoney(vatBase * vatRate / 100);
  const withholdingAmount = roundInvoiceMoney(vatAmount * withholdingRate);
  return {
    lineTotal, otvAmount, vatAmount, withholdingAmount,
    // Satır toplamı = net mal bedeli + ÖTV + KDV − tevkifat (ÖTV toplama DÂHİL).
    lineGrandTotal: roundInvoiceMoney(lineTotal + otvAmount + vatAmount - withholdingAmount),
    discountAmount,
  };
}
