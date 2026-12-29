import assert from 'node:assert/strict';
import { calculateHizliLine, validateHizliInvoiceTaxes } from '../../src/utils/hizliBilisimCalculator';
import { fiscalHizliModel } from '../services/fiscalInvoice';

/**
 * 2026-12-29 — "Satış faturası hazırlarken seçilen KDV gönderimde değişiyor" düzeltmesi.
 *
 * Kök neden zinciri:
 *  1) validateHizliInvoiceTaxes eksik 0015 KDV satırını sessizce %20 sayıyordu.
 *  2) calculateHizliLine 0015 yoksa sessizce %20 KDV ekliyordu.
 *  3) fiscalHizliModel (gönderim projeksiyonu) Tax_Perc'i kayıtlı faturanın
 *     satır KDV'siyle karşılaştırıp eşitlemiyordu; model %20 taşıyorsa belge
 *     %20 gidiyordu (dövizde tutar kayıtlıdan, yüzde modelden — tutarsız belge).
 *
 * Beklenen: eksik KDV açık hata; gönderimde yüzde HER ZAMAN kayıtlı satırdan.
 */

// 1) Eksik KDV satırı sessiz %20 SAYILMAZ — açık hata döner.
assert.ok(
  validateHizliInvoiceTaxes('SATIS', [{ ID: 1, Item_Name: 'X', Quantity_Amount: 1, Quantity_Unit_User: 'C62', Price_Amount: 100, Price_Total: 100, lineTaxes: [] } as never]),
  'Eksik 0015 satırı SATIS tipinde reddedilmeli (sessiz %20 yok).',
);
assert.ok(
  validateHizliInvoiceTaxes('SATIS', [{ ID: 1, Item_Name: 'X', Quantity_Amount: 1, Quantity_Unit_User: 'C62', Price_Amount: 100, Price_Total: 100 } as never]),
  'lineTaxes alanı olmayan satır da reddedilmeli.',
);
// Açık %10 ve gerekçeli %0 geçer.
assert.equal(validateHizliInvoiceTaxes('SATIS', [{ ID: 1, Item_Name: 'X', Quantity_Amount: 1, Quantity_Unit_User: 'C62', Price_Amount: 100, Price_Total: 100, lineTaxes: [{ Tax_Code: '0015', Tax_Perc: 10 }] } as never]), undefined);
assert.equal(validateHizliInvoiceTaxes('SATIS', [{ ID: 1, Item_Name: 'X', Quantity_Amount: 1, Quantity_Unit_User: 'C62', Price_Amount: 100, Price_Total: 100, lineTaxes: [{ Tax_Code: '0015', Tax_Perc: 0, Tax_Exem_Code: '351' }] } as never]), undefined);

// 2) calculateHizliLine eksik KDV'de sessiz %20 ÜRETMEZ — hata fırlatır.
assert.throws(
  () => calculateHizliLine({ ID: 1, Item_Name: 'X', Quantity_Amount: 1, Quantity_Unit_User: 'C62', Price_Amount: 100, Allowance_Percent: 0, Allowance_Amount: 0, Price_Total: 0, lineTaxes: [] } as never, false),
  /KDV/,
  'KDV satırı yoksa hesap sessiz %20 uretmemeli.',
);
// Açık %10 korunur.
const okLine = calculateHizliLine({ ID: 1, Item_Name: 'X', Quantity_Amount: 1, Quantity_Unit_User: 'C62', Price_Amount: 100, Allowance_Percent: 0, Allowance_Amount: 0, Price_Total: 0, lineTaxes: [{ Tax_Code: '0015', Tax_Name: 'KDV', Tax_Perc: 10, Tax_Base: 0, Tax_Amnt: 0 }] } as never, false);
assert.equal(okLine.lineTaxes?.[0].Tax_Perc, 10);
assert.equal(okLine.lineTaxes?.[0].Tax_Amnt, 10);

// 3) Gönderim projeksiyonu: yüzde kayıtlı satırdan gelir, modelden DEĞİL.
const baseItem = { unitPrice: 100, quantity: 1, discount1: 0, discount2: 0, vatRate: 10, vatIncluded: false, discountAmount: 0, lineTotal: 100, vatAmount: 10, lineGrandTotal: 110, withholdingAmount: 0 };
const tryInvoice = {
  currency: 'TRY', exchangeRate: 1, notes: '', subTotal: 100, totalDiscount: 0,
  totalVat: 10, totalWithholding: 0, payableVat: 10, grandTotal: 110, paidAmount: 0,
  items: [baseItem],
} as never;
const tryModel = {
  invoiceheader: { DocumentCurrencyCode: 'TRY', CalculationRate: 1 },
  invoiceLines: [{ Price_Amount: 100, Price_Total: 100, Allowance_Amount: 0, lineTaxes: [{ Tax_Code: '0015', Tax_Name: 'KDV', Tax_Perc: 20, Tax_Base: 100, Tax_Amnt: 20 }] }],
};
const projectedTry = fiscalHizliModel(tryInvoice, structuredClone(tryModel));
assert.equal(projectedTry.invoiceLines[0].lineTaxes[0].Tax_Perc, 10, 'TRY gönderiminde modeldeki %20, kayıtlı %10 ile eşitlenmeli.');
assert.equal(projectedTry.invoiceLines[0].lineTaxes[0].Tax_Amnt, 10);
assert.equal(projectedTry.invoiceheader.Taxes[0].Tax_Perc, 10, 'Başlık vergi özeti de kayıtlı yüzdeyi taşımalı.');

// Dövizli kayıt: tutarlar TL projeksiyondan, yüzde yine kayıtlı satırdan.
const usdInvoice = {
  fiscalCurrency: 'TRY', currency: 'USD', exchangeRate: 40, notes: '', subTotal: 100, totalDiscount: 0,
  totalVat: 10, totalWithholding: 0, payableVat: 10, grandTotal: 110, paidAmount: 0,
  items: [{ ...baseItem }],
} as never;
const usdModel = {
  invoiceheader: { DocumentCurrencyCode: 'USD', CalculationRate: 40 },
  invoiceLines: [{ Price_Amount: 100, Price_Total: 100, Allowance_Amount: 0, lineTaxes: [{ Tax_Code: '0015', Tax_Name: 'KDV', Tax_Perc: 20, Tax_Base: 100, Tax_Amnt: 20 }] }],
};
const projectedUsd = fiscalHizliModel(usdInvoice, structuredClone(usdModel));
assert.equal(projectedUsd.invoiceLines[0].lineTaxes[0].Tax_Perc, 10, 'Döviz gönderiminde de yüzde kayıtlı satırdan gelmeli.');
assert.equal(projectedUsd.invoiceLines[0].lineTaxes[0].Tax_Amnt, 400, 'KDV tutarı TL projeksiyonundan (100 USD x 40 x %10) olmalı.');
assert.equal(projectedUsd.invoiceheader.Taxes[0].Tax_Perc, 10);

// Modelde KDV satırı eksikse gönderim sessiz %20 ile GİTMEMELİ — hata fırlatır.
const missingModel = { invoiceheader: { DocumentCurrencyCode: 'TRY', CalculationRate: 1 }, invoiceLines: [{ Price_Amount: 100, Price_Total: 100, Allowance_Amount: 0, lineTaxes: [] }] };
assert.throws(() => fiscalHizliModel(tryInvoice, structuredClone(missingModel)), /KDV/, 'KDV satırı eksik model gönderilemez.');

console.info('hizliKdvKorumaTest: eksik KDV reddi + gönderimde kayıtlı yüzde koruma (TRY + döviz) PASS.');
