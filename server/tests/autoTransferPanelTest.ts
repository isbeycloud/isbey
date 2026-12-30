/**
 * OTOMATİK FATURA AKTARIMI + KONTROL PANELİ — DAVRANIŞ SÖZLEŞMESİ (2026-12-30)
 * ============================================================================
 * Ölçülenler:
 *  1. Panel sınıflandırması: aktarılan / sorunlu (UNREADABLE) / eşleştirme
 *     bekleyen / hazır belgeler doğru kovada.
 *  2. Anahtar KAPALIYKEN koşu ağa çıkmaz ve hiçbir belgeyi aktarmaz (skipped).
 *  3. Anahtar AÇIKKEN koşu hazır belgeyi içe aktarır, özet + bildirim yazar,
 *     ikinci koşu aynı belgeyi İKİNCİ KEZ aktarmaz (mükerrer yok).
 *  4. Bildirim özeti (çan) anahtar durumunu ve son özeti taşır.
 * Ağa ÇIKMAZ: sağlayıcı taklidi yalnız testin ürettiği XML'i geri verir.
 * İZOLASYON: yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/autoTransferPanelTest.ts.json
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const configuredPath = process.env.DATABASE_PATH || '';
if (process.env.NODE_ENV !== 'test' || path.basename(configuredPath) !== 'autoTransferPanelTest.ts.json') {
  throw new Error('Bu test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/autoTransferPanelTest.ts.json ile çalıştırılabilir.');
}
if (!process.env.ISBEY_DATA_DIR) {
  process.env.ISBEY_DATA_DIR = path.join(path.dirname(configuredPath), 'auto-transfer-data');
}

import { storage } from '../db/storage';
import { IncomingInvoiceService } from '../services/incomingInvoiceService';
import { ProviderFactory } from '../services/providers/providerFactory';
import { getAutoTransferPanel, runAutoTransferForTenant, autoTransferBellSummary } from '../services/autoTransferService';
import { faturaXml } from './fixtures/ublFixtureBuilder';
import type { Customer, Product, Tenant } from '../db/schema';

const tenantId = 'tnt-auto-test';
const SATICI_VKN = '5556667778';
const ALICI_VKN = '9998887776';
const U = (id: string) => `aaaaaaaa-bbbb-4ccc-8ddd-000000000${id}`;

const tenant = {
  id: tenantId, name: 'Oto Firma', title: 'OTO FIRMA A.Ş.',
  taxNumber: ALICI_VKN, taxOffice: 'Merkez VD', city: 'İstanbul', district: 'Merkez',
} as unknown as Tenant;

const tedarikci = {
  id: 'cust-auto-tedarikci', tenantId, code: '320.00001', title: 'TEDARİKÇİ A.Ş.',
  taxNumber: SATICI_VKN, taxOffice: 'Karşıyaka VD', city: 'İzmir', district: 'Karşıyaka',
  type: 'SUPPLIER', balance: 0, totalDebit: 0, totalCredit: 0, active: true,
} as unknown as Customer;

const urun = {
  id: 'prd-auto-1', tenantId, code: 'OTO-100', name: 'Oto Ürün', unit: 'Adet',
  purchasePrice: 10, salePrice: 20, vatRate: 20,
  currentStock: 50, stock: 50, criticalStock: 0,
  warehouseId: 'wh-default', active: true,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
} as unknown as Product;

class TaklitSaglayici {
  public readonly providerId = 'AUTO_MOCK';
  public readonly name = 'Otomatik aktarım taklidi (test)';
  public readonly capabilities = {
    supportsEInvoice: true, supportsEArchive: true, supportsEDespatch: true,
    supportsIncoming: true, supportsCancel: false, supportsWebhook: false,
    supportsPdfDownload: false, supportsStatusQuery: false,
  };
  constructor(private readonly belgeler: any[]) {}
  public async getIncomingInvoices(): Promise<any[]> { return this.belgeler; }
  public async getIncomingDocumentContent(uuid: string) {
    const b = this.belgeler.find(x => x.uuid === uuid);
    if (!b?.xmlContent) return { success: false, content: '', message: 'Belge içeriği yok (taklit).' };
    return { success: true, content: b.xmlContent };
  }
}

const hazirXml = (uuid: string, no: string) => faturaXml({
  uuid, belgeNo: no, saticiVkn: SATICI_VKN, saticiUnvan: tedarikci.title,
  aliciVkn: ALICI_VKN, aliciUnvan: tenant.title,
  satirlar: [{ no: '1', ad: urun.name, kod: urun.code, miktar: 1, fiyat: 100, kdv: 20 }],
}).replace('>ALIS</cbc:InvoiceTypeCode>', '>SATIS</cbc:InvoiceTypeCode>');

const bekleyenXml = (uuid: string, no: string) => faturaXml({
  uuid, belgeNo: no, saticiVkn: '2223334445', saticiUnvan: 'Bilinmeyen Tedarikçi',
  aliciVkn: ALICI_VKN, aliciUnvan: tenant.title,
  satirlar: [{ no: '1', ad: 'Bilinmeyen Kalem', kod: 'BIL-1', miktar: 1, fiyat: 50, kdv: 20 }],
}).replace('>ALIS</cbc:InvoiceTypeCode>', '>SATIS</cbc:InvoiceTypeCode>');

const liste = (uuid: string, no: string, xmlContent: string) => ({
  uuid, invoiceNo: no, supplierVkn: SATICI_VKN, supplierTitle: tedarikci.title,
  issueDate: '2026-12-20', subTotal: 0, vatAmount: 0, grandTotal: 0,
  currency: 'TRY', xmlContent, documentKind: 'INVOICE', appType: 1,
});

function kurulum() {
  const db = storage.getState();
  db.products = (db.products || []).filter(p => p.tenantId !== tenantId);
  db.customers = (db.customers || []).filter(c => c.tenantId !== tenantId);
  db.invoices = (db.invoices || []).filter(i => i.tenantId !== tenantId);
  db.stockMovements = (db.stockMovements || []).filter(m => m.tenantId !== tenantId);
  db.currentTransactions = (db.currentTransactions || []).filter(t => t.tenantId !== tenantId);
  db.incomingInvoices = (db.incomingInvoices || []).filter(i => i.tenantId !== tenantId);
  db.tenants = (db.tenants || []).filter(t => t.id !== tenantId);
  db.tenantEinvoiceSettings = (db.tenantEinvoiceSettings || []).filter(s => s.tenantId !== tenantId);
  db.warehouses = (db.warehouses || []).filter(w => w.tenantId !== tenantId);
  db.notifications = (db.notifications || []).filter(n => n.tenantId !== tenantId);

  db.tenants.push(tenant as any);
  db.warehouses.push({
    id: `wh-${tenantId}`, tenantId, name: 'Oto Depo', code: 'OTO-DEP',
    isDefault: true, createdAt: '2026-01-01T00:00:00.000Z',
  } as any);
  db.customers.push(tedarikci);
  db.products.push(urun);
  db.stockMovements.push({
    id: 'sm-auto-acilis', tenantId, productId: urun.id, productCode: urun.code,
    productName: urun.name, warehouseId: `wh-${tenantId}`, documentNo: 'AÇILIŞ',
    documentType: 'OPENING', movementType: 'PURCHASE', quantity: 50, direction: 'IN',
    unitPrice: 10, totalAmount: 500, currency: 'TRY', date: '2026-01-01',
    userId: 'usr-test', createdBy: 'Test', createdAt: '2026-01-01T00:00:00.000Z',
  } as any);
  db.tenantEinvoiceSettings.push({
    id: `eis-${tenantId}`, tenantId, providerId: 'HIZLI_TEKNOLOJI',
    environment: 'TEST', senderIdentifier: ALICI_VKN, status: 'ACTIVE',
    autoTransferEnabled: false,
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  } as any);
  storage.save();
}

async function senkronla() {
  const belgeler = [
    liste(U('001'), 'OTO-HAZIR-1', hazirXml(U('001'), 'OTO-HAZIR-1')),
    liste(U('002'), 'OTO-BEKLE-1', bekleyenXml(U('002'), 'OTO-BEKLE-1')),
    liste(U('003'), 'OTO-BOZUK-1', '<Invoice><bozuk>'),
  ];
  const ayar = storage.getState().tenantEinvoiceSettings!.find(s => s.tenantId === tenantId)!;
  const onceki = ayar.providerId;
  ProviderFactory.registerProvider(new TaklitSaglayici(belgeler) as any);
  ayar.providerId = 'AUTO_MOCK';
  try {
    await IncomingInvoiceService.syncIncomingInvoices(tenantId, { preset: 'LAST_7' });
  } finally {
    ayar.providerId = onceki;
  }
}

const alisSayisi = () => storage.getState().invoices.filter(i => i.tenantId === tenantId && i.type === 'PURCHASE').length;

async function main() {
  kurulum();
  await senkronla();

  // 1) Panel sınıflandırması (kart açma kapıları kapalı: bekleyen beklemede kalır)
  const panel1 = getAutoTransferPanel(tenantId, { supplier: false, product: false });
  assert.equal(panel1.enabled, false, 'anahtar kurulumda kapalı olmalı');
  assert.equal(panel1.counts.total, 3, `3 belge olmalı, gelen ${panel1.counts.total}`);
  assert.equal(panel1.counts.ready, 1, `hazır belge 1 olmalı: ${JSON.stringify(panel1.counts)}`);
  assert.equal(panel1.counts.waiting, 1, `eşleştirme bekleyen 1 olmalı: ${JSON.stringify(panel1.counts)}`);
  assert.equal(panel1.counts.problems, 1, `sorunlu belge 1 olmalı: ${JSON.stringify(panel1.counts)}`);
  assert.equal(panel1.problems[0].number, 'OTO-BOZUK-1');

  // 2) Anahtar KAPALIYKEN koşu: aktarım yok, belge yok, bildirim yok
  const kapali = await runAutoTransferForTenant(tenantId, { id: 'usr-test', name: 'Test' });
  assert.equal(kapali.skipped, true, 'kapalı anahtar koşusu atlanmalı');
  assert.equal(alisSayisi(), 0, 'kapalıyken alış faturası oluşmamalı');

  // 3) Anahtar AÇIK: hazır belge içe aktarılır, özet + bildirim yazılır
  storage.update(db => {
    const s = db.tenantEinvoiceSettings!.find(x => x.tenantId === tenantId)!;
    s.autoTransferEnabled = true;
  }, true);
  const kosu = await runAutoTransferForTenant(tenantId, { id: 'usr-test', name: 'Test' });
  assert.equal(kosu.ok, true, `koşu başarılı olmalı: ${kosu.reason || ''}`);
  assert.ok(kosu.imported >= 1, `en az 1 belge aktarılmalı: ${kosu.summary}`);
  assert.ok(alisSayisi() >= 1, 'alış faturası oluşmalı');
  const hazirKayit = storage.getState().invoices.find(i => i.tenantId === tenantId && i.type === 'PURCHASE' && (i.notes || '').includes('OTO-HAZIR-1'));
  assert.ok(hazirKayit, 'OTO-HAZIR-1 alış kaydı olmalı (numara sistemden üretilir, belge no nottadır)');
  assert.equal(hazirKayit!.grandTotal, 120);
  const bildirim = (storage.getState().notifications || []).find(n => n.tenantId === tenantId && n.title.includes('Otomatik fatura aktarımı'));
  assert.ok(bildirim, 'sonuç bildirimi firma bildirimlerine yazılmalı');
  assert.match(bildirim!.message, /içe aktarıldı/);
  const ayarSon = storage.getState().tenantEinvoiceSettings!.find(s => s.tenantId === tenantId)!;
  assert.ok(ayarSon.autoTransferLastRunAt, 'son koşu zamanı yazılmalı');
  assert.match(ayarSon.autoTransferLastSummary || '', /içe aktarıldı/);

  // 4) İkinci koşu mükerrer üretmez
  const oncekiSayi = alisSayisi();
  const ikinci = await runAutoTransferForTenant(tenantId, { id: 'usr-test', name: 'Test' });
  assert.equal(ikinci.ok, true);
  assert.equal(alisSayisi(), oncekiSayi, 'ikinci koşu aynı belgeyi tekrar aktarmamalı');

  // 5) Panel + çan özeti son durum
  const panel2 = getAutoTransferPanel(tenantId, { supplier: false, product: false });
  assert.equal(panel2.enabled, true);
  assert.ok(panel2.counts.imported >= 1, `aktarılanlar listede olmalı: ${JSON.stringify(panel2.counts)}`);
  assert.ok(panel2.imported.some(r => r.number === 'OTO-HAZIR-1'), 'hazır belge aktarılanlar listesinde olmalı');
  const can = autoTransferBellSummary(storage.getState(), tenantId);
  assert.equal(can.enabled, true);
  assert.ok(can.lastSummary && can.lastSummary.includes('içe aktarıldı'), 'çan özeti son koşuyu taşımalı');
  assert.equal(can.problems, 1, 'çan özeti sorunlu belge sayısını taşımalı');

  console.log('Otomatik aktarım paneli: sınıflandırma, kapalıda ağ yok, açıkta aktarım+bildirim, mükerrersiz ikinci koşu, çan özeti PASS.');
}

main().then(() => { process.exitCode = 0; }).catch(err => {
  console.error('FAIL:', err);
  process.exitCode = 1;
});
