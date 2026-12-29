import type { Invoice } from '../db/schema';
import { fiscalInvoice } from '../../src/utils/fiscalInvoice';
export { fiscalInvoice } from '../../src/utils/fiscalInvoice';
import { findExemption, findWithholding, normalizeInvoiceCategory, roundInvoiceMoney } from '../../src/utils/invoiceTaxes';

/**
 * Gönderim modeli projeksiyonu: tutarlar kayıtlı faturadan (dövizde TL resmî
 * karşılık), KDV YÜZDESİ de her zaman kayıtlı satırdan alınır.
 *
 * 2026-12-29 düzeltmesi: Önceden TRY faturada model aynen (klon) gidiyordu ve
 * dövizde yalnız tutarlar eşitleniyordu; `Tax_Perc` modelde neyse o gidiyordu.
 * Model %20 taşıyorsa kullanıcı %10 seçmiş olsa bile belge %20 KDV ile
 * gönderiliyordu ("seçilen KDV gönderimde değişiyor"). Artık yüzde kayıtlı
 * satırla eşitlenir; modelde 0015 satırı yoksa gönderim açık hatayla durur
 * (sessiz %20 uydurulmaz).
 */
export function fiscalHizliModel(invoice: Invoice, model: any) {
  const official = fiscalInvoice(invoice);
  if (!Array.isArray(model.invoiceLines)) throw new Error('Fatura modelinde satırlar bulunamadı.');
  const copy = structuredClone(model);
  const recordedItems = Array.isArray((official as any).items) ? (official as any).items : undefined;
  // 2026-12-29: Tip de kayıtlı faturadan gelir (konaklama modeli kodu korunur).
  const recordedCategory = normalizeInvoiceCategory((official as any).invoiceCategory);
  if (recordedCategory && copy.invoiceheader) {
    copy.invoiceheader.InvoiceTypeCode = recordedCategory === 'KONAKLAMA' ? 'KONAKLAMAVERGISI' : recordedCategory;
  }

  if (recordedItems?.length) {
    if (copy.invoiceLines.length !== recordedItems.length) throw new Error('Resmi belge satırları kayıtla eşleşmiyor.');
    // Yüzde + tutarları kayıtlı satırla eşitle (TRY'de de dövizde de).
    copy.invoiceLines.forEach((line: any, index: number) => {
      const item = recordedItems[index];
      const recordedVatRate = Number(item.vatRate);
      if (!Number.isFinite(recordedVatRate)) throw new Error('Kayıtlı satırda KDV oranı bulunamadı.');
      const vatTaxes = (line.lineTaxes || []).filter((tax: any) => tax.Tax_Code === '0015');
      if (vatTaxes.length !== 1) throw new Error('Fatura modelinde her satır için tam bir KDV (0015) satırı gereklidir.');
      vatTaxes[0].Tax_Perc = recordedVatRate;
      vatTaxes[0].Tax_Base = item.lineTotal;
      vatTaxes[0].Tax_Amnt = item.vatAmount;
      // 2026-12-29: Tevkifat/istisna KODLARI da kayıtlı satırdan gelir; modelde
      // kalmış eski kod kayıtlı satırda yoksa gönderimde taşınmaz.
      const recordedWithholdingCode = typeof item.withholdingCode === 'string' && item.withholdingCode.trim() ? item.withholdingCode.trim() : undefined;
      const recordedExemptionCode = typeof item.exemptionReasonCode === 'string' && item.exemptionReasonCode.trim() ? item.exemptionReasonCode.trim() : undefined;
      delete vatTaxes[0].Tevkifat_Code; delete vatTaxes[0].Tevkifat_Perc; delete vatTaxes[0].Tevkifat_Amnt;
      delete vatTaxes[0].Tax_Exem_Code; delete vatTaxes[0].Tax_Exem_Reason;
      if (recordedWithholdingCode) {
        vatTaxes[0].Tevkifat_Code = recordedWithholdingCode;
        vatTaxes[0].Tevkifat_Perc = findWithholding(recordedWithholdingCode)?.Orani ?? (item.withholdingRate ? Number(item.withholdingRate) * 100 : undefined);
        vatTaxes[0].Tevkifat_Amnt = item.withholdingAmount || 0;
      }
      if (recordedExemptionCode) {
        vatTaxes[0].Tax_Exem_Code = recordedExemptionCode;
        vatTaxes[0].Tax_Exem_Reason = findExemption(recordedExemptionCode)?.Adi;
      }
    });
    if (official !== invoice) {
      copy.invoiceLines.forEach((line: any, index: number) => {
        const item = recordedItems[index]; line.Price_Amount = item.unitPrice; line.Price_Total = item.lineTotal; line.Allowance_Amount = item.discountAmount;
        // Desteklenmeyen ek vergi (0015 dışı, tevkifat kodu da yoksa) TL
        // projeksiyonunda sessizce eski döviz tutarıyla GİTMEMELİ — eski guard.
        for (const tax of line.lineTaxes || []) {
          if (tax.Tax_Code !== '0015' && !tax.Tevkifat_Code) throw new Error('Bu ek vergi için TL resmi belge dönüşümü desteklenmiyor.');
          if (tax.Tax_Code !== '0015') { tax.Tax_Base = item.lineTotal; tax.Tax_Amnt = item.vatAmount; if (tax.Tevkifat_Code) tax.Tevkifat_Amnt = item.withholdingAmount || 0; }
        }
      });
    }
  } else if (official !== invoice) {
    // Döviz projeksiyonu kayıtlı satırlar olmadan yapılamaz.
    throw new Error('Resmi belge satırları kayıtla eşleşmiyor.');
  } else {
    // Eski TRY kaydı: satır listesi yoksa modelin kendi 0015'i zorunludur
    // (sessiz %20 uydurulmaz); doğrulama üst katmanda da yapılır.
    for (const line of copy.invoiceLines) {
      const vatTaxes = (line.lineTaxes || []).filter((tax: any) => tax.Tax_Code === '0015');
      if (vatTaxes.length !== 1) throw new Error('Fatura modelinde her satır için tam bir KDV (0015) satırı gereklidir.');
    }
  }

  // Başlık vergi özetini satırlardan yeniden kur (yüzde/tutar kayıtlı değerle aynı olsun).
  const taxes = new Map<string, any>();
  for (const line of copy.invoiceLines) for (const tax of line.lineTaxes || []) {
    const key = `${tax.Tax_Code}:${tax.Tax_Perc}:${tax.Tax_Exem_Code || ''}`;
    const group = taxes.get(key) || { Tax_Code: tax.Tax_Code, Tax_Name: tax.Tax_Name, Tax_Perc: tax.Tax_Perc, Tax_Base: 0, Tax_Amnt: 0, Tax_Exem_Code: tax.Tax_Exem_Code };
    group.Tax_Base = roundInvoiceMoney(group.Tax_Base + (Number(tax.Tax_Base) || 0)); group.Tax_Amnt = roundInvoiceMoney(group.Tax_Amnt + (Number(tax.Tax_Amnt) || 0)); taxes.set(key, group);
  }
  copy.invoiceheader.Taxes = [...taxes.values()];

  if (official === invoice) return copy;

  const h = copy.invoiceheader;
  h.DocumentCurrencyCode = 'TRY'; h.CalculationRate = 1; h.Note = official.notes;
  h.LineExtensionAmount = official.subTotal; h.AllowanceTotalAmount = official.totalDiscount;
  h.TaxExclusiveAmount = official.subTotal; h.TaxInclusiveAmount = roundInvoiceMoney(official.grandTotal + (official.totalWithholding || 0)); h.PayableAmount = official.grandTotal;
  for (const key of ['ChargeTotalAmount', 'PayableRoundingAmount']) if (h[key]) h[key] = roundInvoiceMoney(h[key] * invoice.exchangeRate!);
  return copy;
}
