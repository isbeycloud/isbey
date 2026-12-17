/**
 * İŞBEY CLOUD — LOGO CLOUD EKRAN TOPLULUĞU KOMUT PALETİ TESTİ (2026-12-17)
 * ============================================================================
 * Yeni ekranların (Sayım Farkı, Seri/Lot, Kategori/Grup, Teminat, Taksitler,
 * Ödeme Emri, Bakiye Kapama, Envanter/Tahsilat, Maliyet) komut paletinden
 * aranıp bulunabildiğini ve hedef görünüm/sekme tercihinin doğru olduğunu ölçer.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import { findNavigationCommands } from '../../src/data/navigationSearch';

const all = () => true;
const result = (query: string) => findNavigationCommands(query, all, all);

const cases: Array<[string, string, string]> = [
  ['sayım farkı', 'stock-count-variance', 'stock-tab'],
  ['seri lot', 'stock-serial-lot', 'stock-tab'],
  ['kategori grup', 'stock-taxonomy', 'stock-tab'],
  ['teminat mektubu', 'finance-letters', 'finance-overview'],
  ['taksit', 'finance-installments', 'finance-overview'],
  ['ödeme emri', 'finance-payment-orders', 'finance-overview'],
  ['bakiye kapama', 'customer-balance-closing', undefined],
  ['stok envanteri', 'report-extra', 'report-section'],
  ['maliyet kârlılık', 'report-costing', 'report-section'],
];
for (const [query, id, prefName] of cases) {
  const hit = result(query).find(c => c.id === id);
  assert.ok(hit, `'${query}' komutu bulunmalı (${id})`);
  if (prefName) assert.equal(hit.preference?.name, prefName, `${id} tercih adı`);
}
// Türkçe karakter normalizasyonu (ı/i, ş/s) çalışır
assert.ok(result('sayim farki').some(c => c.id === 'stock-count-variance'));
assert.ok(result('odeme emri').some(c => c.id === 'finance-payment-orders'));
// Tercih değerleri geçerli ve hedef ekranlarda tanımlı sekme değerleri
const byId = Object.fromEntries(result('').map(c => [c.id, c]));
assert.equal(byId['stock-count-variance']?.preference?.value, 'COUNT_VARIANCE');
assert.equal(byId['finance-payment-orders']?.preference?.value, 'payment-orders');
assert.equal(byId['report-extra']?.preference?.value, 'extra');
// Görünümler erişilebilirlik kapısından geçer (yetkisiz kullanıcı bulamaz)
assert.equal(findNavigationCommands('sayım farkı', () => false, all).length, 0);
// Kimlikler tekil
const ids = result('').map(c => c.id);
assert.equal(new Set(ids).size, ids.length, 'komut kimlikleri tekil');
console.log('Logo Cloud navigation: yeni ekran komutları, Türkçe arama, tercih adları ve yetki kapısı PASS.');
