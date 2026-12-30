/**
 * GELEN BELGE — A–O ZORUNLU MATRİS TESTİ
 * ==========================================================================
 * 2026-09-29 — Kullanıcının istediği 15 zorunlu senaryo (A…O).
 *
 * NE ÖLÇÜYOR: Gelen belge akışının GERÇEK GÜNLÜK OPERASYONA dayanıp
 * dayanmadığını. Tek satırlık fatura da, 100 satırlık fatura da, iskontolu
 * satır da, dövizli belge de, %1/%10/%20 KDV aynı belgede de doğru okunmalı;
 * yarıda patlayan bir onay HİÇBİR İZ BIRAKMAMALI; XXE yükü diske hiç
 * yazılmamalı.
 *
 * ⚠️ MATRİSİN TAMAMI BURADA TEKRAR YAZILMAZ. G, H, I, J, L, M, N zaten
 * `incomingDocumentIngestionTest.ts` ve `incomingDocumentAuthzTest.ts`
 * içinde koşuyor; aynı iddiayı ikinci bir dosyada kopyalamak, iki testin
 * zamanla AYRIŞMASINA yol açar (biri güncellenir, diğeri sessizce eski
 * davranışı doğrulamaya devam eder). Bu dosya yalnız KAPSANMAYAN maddeleri
 * koşar ve her kapsanan madde için hangi dosyanın onu koştuğunu YAZAR.
 *
 * ⚠️ AĞ İSTEĞİ YOK. Sağlayıcı katmanı yerel bir taklit ile değiştirilir;
 * taklit SAHTE BAŞARI ÜRETMEZ — yalnız testin kendi ürettiği XML'i geri verir
 * (CLAUDE.md md.1). Hiçbir koşulda Hızlı Bilişim'e çıkılmaz; kontör tüketen
 * bir işlem çalıştırılmaz.
 *
 * İZOLASYON: Yalnız NODE_ENV=test ve
 * DATABASE_PATH=<tmp>/incomingDocumentMatrixTest.ts.json (bkz. tools/test-local.mjs).
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const configuredPath = process.env.DATABASE_PATH || '';
if (process.env.NODE_ENV !== 'test' || path.basename(configuredPath) !== 'incomingDocumentMatrixTest.ts.json') {
  throw new Error(
    'Bu test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/incomingDocumentMatrixTest.ts.json ile çalıştırılabilir.'
  );
}

// XML deposu geçici klasöre taşınır — depo köküne dosya yazılmaz.
if (!process.env.ISBEY_DATA_DIR) {
  process.env.ISBEY_DATA_DIR = path.join(path.dirname(configuredPath), 'incoming-matrix-data');
}

import { storage } from '../db/storage';
import { IncomingInvoiceService } from '../services/incomingInvoiceService';
import { IncomingDespatchService } from '../services/incomingDespatchService';
import { DocumentConversionService } from '../services/documentConversionService';
import { parseUblDocument } from '../services/ubl/ublParser';
import { createIncomingTransferCards, inspectIncomingTransfer } from '../services/incomingBulkTransfer';
import { transferIncomingItem } from '../services/invoiceTransferOperations';
import { matchLine, discountPercentForLine } from '../services/ubl/incomingDocumentMapper';
import { ProviderFactory } from '../services/providers/providerFactory';
import { IncomingDocumentError } from '../errors/incomingDocumentError';
import type { Product, Customer, Tenant } from '../db/schema';
import { faturaXml, irsaliyeXml, cokSatirliBelge, satirNet, satirKdv } from './fixtures/ublFixtureBuilder';

// ── Koşum düzeneği ──────────────────────────────────────────────────────────
const tests: Array<{ name: string; fn: () => void | Promise<void> }> = [];
function test(name: string, fn: () => void | Promise<void>) { tests.push({ name, fn }); }

const tenantId = 'tnt-matrix';
const SATICI_VKN = '5556667778';
const ALICI_VKN = '9998887776';

const tenant = {
  id: tenantId, name: 'Matris Firma', title: 'MATRİS FİRMA A.Ş.',
  taxNumber: ALICI_VKN, taxOffice: 'Merkez VD', city: 'İstanbul', district: 'Merkez',
} as unknown as Tenant;

const tedarikci = {
  id: 'cust-matris-tedarikci', tenantId, code: '320.00001', title: 'MATRİS TEDARİKÇİ A.Ş.',
  taxNumber: SATICI_VKN, taxOffice: 'Karşıyaka VD', city: 'İzmir', district: 'Karşıyaka',
  type: 'SUPPLIER', balance: 0, totalDebit: 0, totalCredit: 0, active: true,
} as unknown as Customer;

/**
 * Eşleşecek tek ürün kartı.
 *
 * ⚠️ Stok, HAREKETLE kurulur (bkz. `kurulum`): `recalculateBalances` ürün
 * stoğunu stok hareketlerinden yeniden hesaplar; yalnız alan yazmak testi
 * yanıltır (bu tuzak ilk koşuda gerçekten ölçüldü).
 */
const prdEslesen = {
  id: 'prd-matris-1', tenantId, code: 'MTX-100', name: 'Matris Eşleşen Ürün', unit: 'Adet',
  purchasePrice: 10, salePrice: 20, vatRate: 20,
  currentStock: 50, stock: 50, criticalStock: 0,
  warehouseId: 'wh-default', active: true,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
} as unknown as Product;

/** Taklit sağlayıcı — ağa ÇIKMAZ, yalnız verilen XML'i geri verir. */
class TaklitSaglayici {
  public readonly providerId = 'MATRIS_TAKLIT';
  public readonly name = 'Matris Taklit (test)';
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

function saglayiciKur(belgeler: any[]): () => void {
  const ayar = (storage.getState().tenantEinvoiceSettings || []).find(s => s.tenantId === tenantId)!;
  const onceki = ayar.providerId;
  ProviderFactory.registerProvider(new TaklitSaglayici(belgeler) as any);
  ayar.providerId = 'MATRIS_TAKLIT';
  return () => { ayar.providerId = onceki; };
}

const liste = (
  uuid: string, no: string, xmlContent: string,
  documentKind: 'INVOICE' | 'DESPATCH' = 'INVOICE', appType = 1
) => ({
  uuid, invoiceNo: no, supplierVkn: SATICI_VKN, supplierTitle: tedarikci.title,
  issueDate: '2026-09-20', subTotal: 0, vatAmount: 0, grandTotal: 0,
  currency: 'TRY', xmlContent, documentKind, appType,
});

/** Diskteki TAZE hâl — kalıcılığı kanıtlamanın tek yolu (bellek yanıltabilir). */
function disktenOku(): any {
  return JSON.parse(fs.readFileSync(path.resolve(process.cwd(), configuredPath), 'utf8'));
}

/** İz bırakmama kanıtı: fatura / stok hareketi / cari hareket sayıları. */
function izSayilari(): string {
  const d = disktenOku();
  return JSON.stringify({
    fatura: (d.invoices || []).filter((i: any) => i.tenantId === tenantId).length,
    stokHareket: (d.stockMovements || []).filter((m: any) => m.tenantId === tenantId).length,
    cariHareket: (d.currentTransactions || []).filter((t: any) => t.tenantId === tenantId).length,
    hesapHareket: (d.accountTransactions || []).filter((t: any) => t.tenantId === tenantId).length,
  });
}

function kurulum() {
  const db = storage.getState();
  db.products = (db.products || []).filter(p => p.tenantId !== tenantId);
  db.customers = (db.customers || []).filter(c => c.tenantId !== tenantId);
  db.invoices = (db.invoices || []).filter(i => i.tenantId !== tenantId);
  db.waybills = (db.waybills || []).filter(w => w.tenantId !== tenantId);
  db.stockMovements = (db.stockMovements || []).filter(m => m.tenantId !== tenantId);
  db.accountTransactions = (db.accountTransactions || []).filter(t => t.tenantId !== tenantId);
  db.currentTransactions = (db.currentTransactions || []).filter(t => t.tenantId !== tenantId);
  db.incomingInvoices = (db.incomingInvoices || []).filter(i => i.tenantId !== tenantId);
  db.incomingDespatches = (db.incomingDespatches || []).filter(d => d.tenantId !== tenantId);
  db.productSupplierMappings = (db.productSupplierMappings || []).filter(m => m.tenantId !== tenantId);
  db.tenants = (db.tenants || []).filter(t => t.id !== tenantId);
  db.tenantEinvoiceSettings = (db.tenantEinvoiceSettings || []).filter(s => s.tenantId !== tenantId);
  db.warehouses = (db.warehouses || []).filter(w => w.tenantId !== tenantId);

  db.tenants.push(tenant as any);

  // 2026-10-19 GÜVENLİK GERİLEMESİ: Gelen belge onayı artık stok girişini
  // SAHİPLİKLİ bir depoya yazar; depo yoksa açık hata verir
  // (`WAREHOUSE_ID_REQUIRED`). Bu fikstürde depo TANIMLI DEĞİLDİ — eskiden
  // kod `warehouses[0]?.id || 'wh-default'` fallback'iyle var olmayan bir
  // kimliğe yazıyordu ve testler o hatayı ÖRTÜYORDU. Firma deposu eklendi.
  db.warehouses.push({
    id: `wh-${tenantId}`, tenantId, name: 'Matris Merkez Depo', code: 'MTX-DEP',
    isDefault: true, createdAt: '2026-01-01T00:00:00.000Z',
  } as any);
  db.customers.push(tedarikci);
  db.products.push(prdEslesen);
  db.stockMovements.push({
    id: 'sm-matris-acilis', tenantId, productId: prdEslesen.id, productCode: prdEslesen.code,
    productName: prdEslesen.name, warehouseId: 'wh-default', documentNo: 'AÇILIŞ',
    documentType: 'OPENING', movementType: 'PURCHASE', quantity: 50, direction: 'IN',
    unitPrice: 10, totalAmount: 500, currency: 'TRY', date: '2026-01-01',
    userId: 'usr-test', createdBy: 'Test', createdAt: '2026-01-01T00:00:00.000Z',
  } as any);
  db.tenantEinvoiceSettings.push({
    id: `eis-${tenantId}`, tenantId, providerId: 'HIZLI_TEKNOLOJI',
    environment: 'TEST', senderIdentifier: ALICI_VKN, status: 'ACTIVE',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  } as any);
  storage.save();
}

/** Belgeyi senkronlar ve kaydı döner. */
async function senkronlaVeAl(uuid: string, xml: string, no: string, kind: 'INVOICE' | 'DESPATCH' = 'INVOICE', appType = 1) {
  const geriAl = saglayiciKur([liste(uuid, no, xml, kind, appType)]);
  try {
    if (kind === 'DESPATCH') await IncomingDespatchService.syncIncomingDespatches(tenantId);
    else await IncomingInvoiceService.syncIncomingInvoices(tenantId);
  } finally { geriAl(); }
  const kayit = kind === 'DESPATCH'
    ? (storage.getState().incomingDespatches || []).find(d => d.uuid === uuid)
    : (storage.getState().incomingInvoices || []).find(i => i.uuid === uuid);
  assert.ok(kayit, `belge senkronize olmalı: ${uuid}`);
  return kayit!;
}

const U = (n: number) => `aaaaaaaa-bbbb-cccc-dddd-${String(n).padStart(12, '0')}`;

test('Toplu aktarım planı tutar değişiminde geri alınır ve tekrar aktarımı engeller', async () => {
  const uuid = U(82), number = 'MTX-BULK-1';
  const xml = faturaXml({
    uuid, belgeNo: number, saticiVkn: SATICI_VKN, saticiUnvan: tedarikci.title,
    aliciVkn: ALICI_VKN, aliciUnvan: tenant.title,
    satirlar: [{ no: '1', ad: prdEslesen.name, kod: prdEslesen.code, miktar: 1, fiyat: 100, kdv: 20 }],
  }).replace('>ALIS</cbc:InvoiceTypeCode>', '>SATIS</cbc:InvoiceTypeCode>');
  const record = await senkronlaVeAl(uuid, xml, number);
  const before = izSayilari();
  const preview = inspectIncomingTransfer(tenantId, record);
  assert.equal(preview.state, 'ready', preview.issue);
  assert.ok(preview.transfer);
  assert.equal(preview.computed, 120);
  assert.equal(izSayilari(), before);
  await assert.rejects(() => IncomingInvoiceService.approveAndConvert(record.id, tenantId, 'usr-test', 'Test',
    { ...preview.transfer!.decisions, expectedGrandTotalCents: 11999 }), /önizlemeden farklı/);
  assert.equal(izSayilari(), before);
  const item = { id: record.id, revision: preview.revision! };
  const actor = { id: 'usr-test', name: 'Test' };
  const access = { supplier: true, product: true };
  assert.equal((await transferIncomingItem(tenantId, actor, { ...item, revision: '0'.repeat(64) }, access)).outcome, 'review');
  const processed = await transferIncomingItem(tenantId, actor, item, access);
  assert.equal(processed.outcome, 'imported');
  assert.equal(storage.getState().invoices.find(invoice => invoice.invoiceNo === processed.invoiceNo)?.grandTotal, 120);
  const count = izSayilari();
  assert.equal((await transferIncomingItem(tenantId, actor, item, access)).outcome, 'done');
  assert.equal(izSayilari(), count);
  const updated = storage.getState().incomingInvoices!.find(row => row.id === record.id)!;
  assert.equal(inspectIncomingTransfer(tenantId, updated).state, 'done');
});

test('Toplu döviz aktarımı XML kurunu kullanır ve iki belgede aynı cari ile stok kartını açar', async () => {
  const rows = [];
  const rate = '<cac:PricingExchangeRate><cbc:SourceCurrencyCode>USD</cbc:SourceCurrencyCode><cbc:TargetCurrencyCode>TRY</cbc:TargetCurrencyCode><cbc:CalculationRate>40</cbc:CalculationRate></cac:PricingExchangeRate>';
  for (const serial of [83, 84, 85]) {
    const uuid = U(serial), number = `MTX-BULK-${serial}`;
    const xml = faturaXml({
      uuid, belgeNo: number, paraBirimi: 'USD', saticiVkn: '2223334445', saticiUnvan: 'Yeni Tedarikçi',
      aliciVkn: ALICI_VKN, aliciUnvan: tenant.title,
      satirlar: [{ no: '1', ad: 'Yeni stok kalemi', miktar: 1, fiyat: 100, kdv: 20 }],
    }).replace('>ALIS</cbc:InvoiceTypeCode>', '>SATIS</cbc:InvoiceTypeCode>')
      .replace('</cac:AccountingCustomerParty>', '</cac:AccountingCustomerParty>' + (serial === 85 ? '' : rate));
    rows.push(await senkronlaVeAl(uuid, xml, number));
  }
  assert.match(inspectIncomingTransfer(tenantId, rows[0]).issue, /Tedarikçi/);
  const permissions = { supplier: true, product: true };
  assert.match(inspectIncomingTransfer(tenantId, rows[2], permissions).issue, /XML kuru/);
  const initial = rows.slice(0, 2).map(row => inspectIncomingTransfer(tenantId, row, permissions));
  for (const proposal of initial) {
    assert.equal(proposal.state, 'ready', proposal.issue);
    assert.equal(proposal.exchangeRate, 40);
    assert.equal(proposal.declaredTry, 4800);
    assert.equal(proposal.newSupplier, 'Yeni Tedarikçi');
    assert.equal(proposal.newProducts.length, 1);
  }
  const cashCount = storage.getState().cashTransactions.length;
  const registers = storage.getState().cashRegisters.length;
  const commit = (index: number, invalid = false) => storage.runTransactionForTenant(tenantId, async draft => {
    const record = draft.incomingInvoices!.find(row => row.id === rows[index].id)!;
    const proposal = inspectIncomingTransfer(tenantId, record, permissions);
    assert.equal(proposal.revision, initial[index].revision);
    assert.ok(proposal.transfer);
    createIncomingTransferCards(draft, tenantId, proposal.transfer, 'usr-test', 'Test');
    const decisions = { ...proposal.transfer.decisions };
    if (invalid) decisions.expectedGrandTotalCents--;
    return IncomingInvoiceService.approveAndConvert(record.id, tenantId, 'usr-test', 'Test', decisions);
  });
  await assert.rejects(() => commit(0, true), /önizlemeden farklı/);
  assert.ok(!storage.getState().customers.some(c => c.id === initial[0].transfer!.decisions.supplierId));
  const first = await commit(0), second = await commit(1);
  assert.equal(first.customerId, second.customerId);
  assert.equal(first.items[0].productId, second.items[0].productId);
  assert.equal(first.grandTotal, 4800);
  assert.equal(second.grandTotal, 4800);
  assert.equal(storage.getState().cashTransactions.length, cashCount);
  assert.equal(storage.getState().cashRegisters.length, registers);
});

test('Toplu alış aktarımı eşleşmeyen cariyi ve ürünü listeler, doğrulanan kartları kullanır', async () => {
  const customer = { ...tedarikci, id: 'bulk-manual-customer', taxNumber: '', code: '320.00991', title: 'Mevcut cari' };
  const foreignProduct = { ...prdEslesen, id: 'bulk-foreign-product', tenantId: 'other-tenant' };
  const wrongUnit = { ...prdEslesen, id: 'bulk-unit-product', code: 'MTX-KG', unit: 'Kg' };
  storage.update(db => { db.customers.push(customer); db.products.push(foreignProduct, wrongUnit); });
  const uuid = U(86), number = 'MTX-BULK-MANUAL';
  const xml = faturaXml({
    uuid, belgeNo: number, saticiVkn: '2223334446', saticiUnvan: 'Dış Kaynak Tedarikçi',
    aliciVkn: ALICI_VKN, aliciUnvan: tenant.title,
    satirlar: [{ no: '1', ad: 'Dış Kaynak Ürün', kod: 'EXT-100', miktar: 2, fiyat: 50, kdv: 20 }],
  }).replace('>ALIS</cbc:InvoiceTypeCode>', '>SATIS</cbc:InvoiceTypeCode>');
  const record = await senkronlaVeAl(uuid, xml, number);
  const before = izSayilari();
  const access = { supplier: false, product: false, matchCustomer: true, matchProduct: true };
  const pending = inspectIncomingTransfer(tenantId, record, access);
  assert.equal(pending.state, 'review');
  assert.equal(pending.matching.party?.taxNumber, '2223334446');
  assert.deepEqual(pending.matching.lines.map(line => [line.lineNo, line.code]), [['1', 'EXT-100']]);
  const match = (productId: string, customerId = customer.id) => ({ customerId, lines: [{ lineNo: '1', productId }] });
  for (const invalid of [match(foreignProduct.id), match(wrongUnit.id), match(prdEslesen.id, tedarikci.id)]) {
    assert.equal(inspectIncomingTransfer(tenantId, record, access, invalid).state, 'review');
  }
  const matches = match(prdEslesen.id);
  assert.equal(inspectIncomingTransfer(tenantId, record, { ...access, matchProduct: false }, matches).state, 'review');
  const approved = inspectIncomingTransfer(tenantId, record, access, matches);
  assert.equal(approved.state, 'ready', approved.issue);
  assert.equal(izSayilari(), before);
  const item = { id: record.id, revision: approved.revision!, matches };
  const actor = { id: 'usr-test', name: 'Test' };
  assert.equal((await transferIncomingItem(tenantId, actor, { ...item, matches: match(wrongUnit.id) }, access)).outcome, 'review');
  assert.equal(izSayilari(), before);
  const processed = await transferIncomingItem(tenantId, actor, item, access);
  assert.equal(processed.outcome, 'imported', processed.message);
  const saved = storage.getState().invoices.find(invoice => invoice.invoiceNo === processed.invoiceNo);
  assert.equal(saved?.customerId, customer.id);
  assert.equal(saved?.items[0].productId, prdEslesen.id);
  assert.equal(saved?.grandTotal, 120);
  assert.equal(storage.getState().stockMovements.find(move => move.documentNo === processed.invoiceNo)?.productId, prdEslesen.id);
  assert.equal(storage.getState().customers.find(card => card.id === customer.id)?.taxNumber, '');
});

test('Toplu aktarım: %0 KDV hizmet faturası 351 koduyla içe aktarılır', async () => {
  const uuid = U(87), number = 'MTX-ZERO-351';
  const xml = faturaXml({
    uuid, belgeNo: number, saticiVkn: SATICI_VKN, saticiUnvan: tedarikci.title,
    aliciVkn: ALICI_VKN, aliciUnvan: tenant.title,
    satirlar: [{ no: '1', ad: prdEslesen.name, kod: prdEslesen.code, miktar: 1, fiyat: 100, kdv: 0 }],
  }).replace('>ALIS</cbc:InvoiceTypeCode>', '>SATIS</cbc:InvoiceTypeCode>')
    .replaceAll('<cac:TaxCategory>', '<cac:TaxCategory><cbc:TaxExemptionReasonCode>351</cbc:TaxExemptionReasonCode>');
  const record = await senkronlaVeAl(uuid, xml, number);
  assert.equal(record.items[0].vatExemptionReasonCode, '351', 'eşitleme 351 kodunu saklamalı');
  const preview = inspectIncomingTransfer(tenantId, record, { supplier: true, product: true });
  assert.equal(preview.state, 'ready', preview.issue);
  assert.equal(preview.computed, 100);
  const processed = await transferIncomingItem(tenantId, { id: 'usr-test', name: 'Test' },
    { id: record.id, revision: preview.revision! }, { supplier: true, product: true });
  assert.equal(processed.outcome, 'imported', processed.message);
  const saved = storage.getState().invoices.find(i => i.invoiceNo === processed.invoiceNo)!;
  assert.equal(saved.grandTotal, 100);
  assert.equal(saved.items[0].vatRate, 0);
  assert.equal(saved.items[0].exemptionReasonCode, '351', 'alış satırı 351 kodunu taşımalı');
});

test('Toplu aktarım: tevkifatlı fatura tevkifat düşülerek içe aktarılır', async () => {
  const uuid = U(88), number = 'MTX-TVK-601';
  const lineWithholding = '<cac:WithholdingTaxTotal><cbc:TaxAmount currencyID="TRY">8.00</cbc:TaxAmount>'
    + '<cac:TaxSubtotal><cbc:TaxableAmount currencyID="TRY">20.00</cbc:TaxableAmount><cbc:TaxAmount currencyID="TRY">8.00</cbc:TaxAmount>'
    + '<cbc:Percent>40</cbc:Percent><cac:TaxCategory><cac:TaxScheme><cbc:Name>KDV Tevkifatı</cbc:Name>'
    + '<cbc:TaxTypeCode>601</cbc:TaxTypeCode></cac:TaxScheme></cac:TaxCategory></cac:TaxSubtotal></cac:WithholdingTaxTotal>';
  const xml = faturaXml({
    uuid, belgeNo: number, saticiVkn: SATICI_VKN, saticiUnvan: tedarikci.title,
    aliciVkn: ALICI_VKN, aliciUnvan: tenant.title,
    satirlar: [{ no: '1', ad: prdEslesen.name, kod: prdEslesen.code, miktar: 1, fiyat: 100, kdv: 20 }],
  }).replace('>ALIS</cbc:InvoiceTypeCode>', '>TEVKIFAT</cbc:InvoiceTypeCode>')
    .replace('<cac:Item>', lineWithholding + '<cac:Item>')
    .replace('<cbc:PayableAmount currencyID="TRY">120.00</cbc:PayableAmount>', '<cbc:PayableAmount currencyID="TRY">112.00</cbc:PayableAmount>');
  const record = await senkronlaVeAl(uuid, xml, number);
  assert.equal(record.items[0].withholdingCode, '601', 'eşitleme tevkifat kodunu saklamalı');
  assert.equal(record.items[0].withholdingAmount, 8);
  const preview = inspectIncomingTransfer(tenantId, record, { supplier: true, product: true });
  assert.equal(preview.state, 'ready', preview.issue);
  assert.equal(preview.computed, 112, 'ödenecek = net + KDV − tevkifat');
  const processed = await transferIncomingItem(tenantId, { id: 'usr-test', name: 'Test' },
    { id: record.id, revision: preview.revision! }, { supplier: true, product: true });
  assert.equal(processed.outcome, 'imported', processed.message);
  const saved = storage.getState().invoices.find(i => i.invoiceNo === processed.invoiceNo)!;
  assert.equal(saved.grandTotal, 112);
  assert.equal(saved.invoiceCategory, 'TEVKIFAT');
  assert.equal(saved.items[0].withholdingCode, '601');
  assert.equal(saved.items[0].vatAmount, 20);
});

test('Toplu aktarım: ÖTV li fatura ÖTV siyle içe aktarılır', async () => {
  const uuid = U(89), number = 'MTX-OTV-1';
  const xml = faturaXml({
    uuid, belgeNo: number, saticiVkn: SATICI_VKN, saticiUnvan: tedarikci.title,
    aliciVkn: ALICI_VKN, aliciUnvan: tenant.title,
    satirlar: [{
      no: '1', ad: prdEslesen.name, kod: prdEslesen.code, miktar: 1, fiyat: 100, kdv: 20,
      digerVergi: { ad: 'Özel Tüketim Vergisi', kod: '0071', oran: 15, tutar: 15 },
    }],
  }).replace('>ALIS</cbc:InvoiceTypeCode>', '>SATIS</cbc:InvoiceTypeCode>')
    // Tedarikçi KDV yi ÖTV dahil matrahtan hesaplamış: (100+15)×%20 = 23.
    .replaceAll('<cbc:TaxAmount currencyID="TRY">20.00</cbc:TaxAmount>', '<cbc:TaxAmount currencyID="TRY">23.00</cbc:TaxAmount>')
    .replace('<cbc:PayableAmount currencyID="TRY">135.00</cbc:PayableAmount>', '<cbc:PayableAmount currencyID="TRY">138.00</cbc:PayableAmount>');
  const record = await senkronlaVeAl(uuid, xml, number);
  assert.equal(record.items[0].otvAmount, 15, 'eşitleme satır ÖTV sini saklamalı');
  assert.equal(record.items[0].otvRate, 15);
  const preview = inspectIncomingTransfer(tenantId, record, { supplier: true, product: true });
  assert.equal(preview.state, 'ready', preview.issue);
  assert.equal(preview.computed, 138, 'ödenecek = net + ÖTV + KDV');
  const processed = await transferIncomingItem(tenantId, { id: 'usr-test', name: 'Test' },
    { id: record.id, revision: preview.revision! }, { supplier: true, product: true });
  assert.equal(processed.outcome, 'imported', processed.message);
  const saved = storage.getState().invoices.find(i => i.invoiceNo === processed.invoiceNo)!;
  assert.equal(saved.grandTotal, 138);
  assert.equal(saved.items[0].otvRate, 15);
  assert.equal(saved.items[0].otvAmount, 15);
  assert.equal(saved.items[0].vatAmount, 23);
});

test('Şahıs tedarikçisinin adı ve soyadı XML Person alanından okunur', () => {
  const xml = faturaXml({
    uuid: U(81), belgeNo: 'MTX-PERSON-1', saticiVkn: SATICI_VKN, saticiUnvan: 'Ticari Ünvan',
    aliciVkn: ALICI_VKN, aliciUnvan: tenant.title,
    satirlar: [{ no: '1', ad: 'Kalem', kod: 'MTX-100', miktar: 1, fiyat: 10, kdv: 20 }],
  });
  const person = '<cac:Person><cbc:FirstName> Ayşe </cbc:FirstName><cbc:FamilyName> Yılmaz </cbc:FamilyName></cac:Person>';
  assert.equal(parseUblDocument(xml.replace('</cac:PartyName>', '</cac:PartyName>' + person)).supplier.title, 'Ticari Ünvan');
  assert.equal(parseUblDocument(xml.replace(/<cac:PartyName>[\s\S]*?<\/cac:PartyName>/, person)).supplier.title, 'Ayşe Yılmaz');
});

// ════════════════════════════════════════════════════════════════════════════
// A — TEK SATIRLIK FATURA
// ════════════════════════════════════════════════════════════════════════════

test('A) tek satırlık fatura: kalem, KDV ve tutar birebir okunur', async () => {
  const xml = faturaXml({
    uuid: U(1), belgeNo: 'MTX-A-1', saticiVkn: SATICI_VKN, saticiUnvan: tedarikci.title,
    aliciVkn: ALICI_VKN, aliciUnvan: tenant.title,
    satirlar: [{ no: '1', ad: 'Tek Kalem', kod: 'MTX-100', miktar: 3, fiyat: 100, kdv: 20 }],
  });

  const kayit = await senkronlaVeAl(U(1), xml, 'MTX-A-1');
  assert.equal(kayit.status, 'RECEIVED', `okunabilir olmalı: ${JSON.stringify(kayit.parseErrors)}`);
  assert.equal(kayit.items.length, 1, 'tek kalem okunmalı');
  assert.equal(kayit.items[0].quantity, 3);
  assert.equal(kayit.items[0].unitPrice, 100);
  assert.equal(kayit.items[0].vatRate, 20);
  assert.equal(kayit.items[0].lineTotal, 300);
  assert.equal(kayit.subTotal, 300);
  assert.equal(kayit.vatAmount, 60);
  assert.equal(kayit.grandTotal, 360);
  // Belgenin kendi bildirdiği tutarla uyuşmalı → uyarı OLMAMALI.
  assert.equal(kayit.parseWarnings, undefined, `uyarı olmamalı: ${JSON.stringify(kayit.parseWarnings)}`);
  assert.equal(kayit.supplierTaxNumber, SATICI_VKN, 'tedarikçi VKN belgeden gelmeli');
  assert.ok(kayit.xmlStoragePath, 'XML diske saklanmalı (detay/Görsel/XML sekmeleri bunu kullanır)');
});

// ════════════════════════════════════════════════════════════════════════════
// B — 10 SATIR, C — 100 SATIR
// ════════════════════════════════════════════════════════════════════════════

test('B) 10 satırlık fatura: tüm kalemler eksiksiz okunur', async () => {
  const xml = cokSatirliBelge(U(2), 'MTX-B-10', 10, {
    saticiVkn: SATICI_VKN, saticiUnvan: tedarikci.title, aliciVkn: ALICI_VKN, aliciUnvan: tenant.title,
  });
  const kayit = await senkronlaVeAl(U(2), xml, 'MTX-B-10');

  assert.equal(kayit.status, 'RECEIVED');
  assert.equal(kayit.items.length, 10, 'on kalemin hepsi okunmalı');
  // Kalem tutarları: Σ i×10 (i=1..10) = 550; KDV %20 → 110; toplam 660.
  assert.equal(kayit.subTotal, 550);
  assert.equal(kayit.vatAmount, 110);
  assert.equal(kayit.grandTotal, 660);
  assert.equal(kayit.parseWarnings, undefined);
});

test('C) 100 satırlık fatura: hacimde kayıp ve uydurma yok', async () => {
  const xml = cokSatirliBelge(U(3), 'MTX-C-100', 100, {
    saticiVkn: SATICI_VKN, saticiUnvan: tedarikci.title, aliciVkn: ALICI_VKN, aliciUnvan: tenant.title,
  });
  const kayit = await senkronlaVeAl(U(3), xml, 'MTX-C-100');

  assert.equal(kayit.items.length, 100, 'yüz kalemin hepsi okunmalı (kırpma/sessiz düşürme yok)');
  // Σ i×10 (i=1..100) = 50500; KDV %20 → 10100; toplam 60600.
  assert.equal(kayit.subTotal, 50500);
  assert.equal(kayit.vatAmount, 10100);
  assert.equal(kayit.grandTotal, 60600);
  // Sıra numaraları korunmalı — kaydırma olursa eşleştirme yanlış satıra gider.
  assert.equal(kayit.items[0].name, 'KALEM-1 ürünü');
  assert.equal(kayit.items[99].name, 'KALEM-100 ürünü');
  assert.equal(kayit.parseWarnings, undefined);
});

test('C2) 100 satırlık belgede toplu eşleştirme sayaçları tutarlı', () => {
  const kayit = (storage.getState().incomingInvoices || []).find(i => i.uuid === U(3))!;
  const plan = IncomingInvoiceService.getIngestionPlan(kayit.id, tenantId);

  assert.equal(plan.matchSummary!.total, 100);
  assert.equal(plan.lines.length, 100);
  // Hiçbir kalem mevcut karta uymaz → 100 kalem eşleşme bekliyor.
  assert.equal(plan.matchSummary!.matched, 0, 'hiçbir karta uymayan kalem eşleşmiş sayılmamalı');
  assert.equal(plan.matchSummary!.pending, 100);
  assert.equal(plan.matchSummary!.highConfidence, 0);
  assert.ok(
    plan.lines.every(l => l.needsNewProduct),
    'her kalem için kullanıcı kararı gerekli — SESSİZ OTOMATİK EŞLEŞTİRME YOK'
  );
});

// ════════════════════════════════════════════════════════════════════════════
// D — AYNI BELGEDE %1, %10, %20 KDV
// ════════════════════════════════════════════════════════════════════════════

test('D) tek belgede %1 + %10 + %20 KDV: oranlar KARIŞMAZ, toplam doğru', async () => {
  const satirlar = [
    { no: '1', ad: 'Gıda (1%)', kod: 'KDV-1', miktar: 10, fiyat: 100, kdv: 1 },
    { no: '2', ad: 'Tekstil (10%)', kod: 'KDV-10', miktar: 4, fiyat: 250, kdv: 10 },
    { no: '3', ad: 'Elektronik (20%)', kod: 'KDV-20', miktar: 2, fiyat: 500, kdv: 20 },
  ];
  const xml = faturaXml({
    uuid: U(4), belgeNo: 'MTX-D-1', saticiVkn: SATICI_VKN, saticiUnvan: tedarikci.title,
    aliciVkn: ALICI_VKN, aliciUnvan: tenant.title, satirlar,
  });

  const kayit = await senkronlaVeAl(U(4), xml, 'MTX-D-1');
  assert.deepEqual(kayit.items.map((i: any) => i.vatRate), [1, 10, 20], 'her satır KENDİ oranını korumalı');
  // Net: 1000 + 1000 + 1000 = 3000. KDV: 10 + 100 + 200 = 310.
  assert.equal(kayit.subTotal, 3000);
  assert.equal(kayit.vatAmount, 310);
  assert.equal(kayit.grandTotal, 3310);
  // Satır KDV'leri ayrı ayrı doğru olmalı — sabit oran uygulanmadığının kanıtı.
  assert.deepEqual(kayit.items.map((i: any) => i.vatAmount), [10, 100, 200]);
  assert.equal(kayit.parseWarnings, undefined, 'belge kendi tutarıyla tutarlı olmalı');
});

// ════════════════════════════════════════════════════════════════════════════
// E — İSKONTOLU SATIR
// ════════════════════════════════════════════════════════════════════════════

test('E) iskontolu satır: net tutar iskonto SONRASI, çift indirim YOK', async () => {
  // 10 × 100 = 1000 brüt, %10 iskonto = 100 → net 900, KDV %20 = 180.
  const satirlar = [{
    no: '1', ad: 'İskontolu Kalem', kod: 'MTX-100', miktar: 10, fiyat: 100, kdv: 20,
    iskontoTutar: 100, iskontoOran: 10,
  }];
  const xml = faturaXml({
    uuid: U(5), belgeNo: 'MTX-E-1', saticiVkn: SATICI_VKN, saticiUnvan: tedarikci.title,
    aliciVkn: ALICI_VKN, aliciUnvan: tenant.title, satirlar,
  });

  // Fixture'ın kendi beklediği değerler — testin ölçtüğü şeyle aynı kaynaktan.
  assert.equal(satirNet(satirlar[0]), 900);
  assert.equal(satirKdv(satirlar[0]), 180);

  const kayit = await senkronlaVeAl(U(5), xml, 'MTX-E-1');
  assert.equal(kayit.items.length, 1);
  assert.equal(kayit.items[0].lineTotal, 900, 'satır neti İSKONTO SONRASI olmalı (çift indirim yapılmamalı)');
  assert.equal(kayit.items[0].vatAmount, 180, 'KDV net tutar üzerinden hesaplanmalı');
  assert.equal(kayit.subTotal, 900);
  assert.equal(kayit.vatAmount, 180);
  assert.equal(kayit.grandTotal, 1080);
  assert.equal(kayit.parseWarnings, undefined);

  // Çözümleyici iskontoyu ayrıca raporlar (gösterim için) — ama tutarı DÜŞMEZ.
  const doc = parseUblDocument(xml);
  assert.equal(doc.lines[0].discountAmount, 100, 'iskonto tutarı okunmalı');
  assert.equal(doc.lines[0].grossBeforeDiscount, 1000, 'brüt tutar gösterim için türetilmeli');
});

test('E2) iskonto, fatura motoruna YÜZDE olarak geçer (brüt geçilirse borç şişerdi)', () => {
  const doc = parseUblDocument(faturaXml({
    uuid: U(5), belgeNo: 'MTX-E-1', saticiVkn: SATICI_VKN, saticiUnvan: tedarikci.title,
    aliciVkn: ALICI_VKN, aliciUnvan: tenant.title,
    satirlar: [{
      no: '1', ad: 'İskontolu Kalem', kod: 'MTX-100', miktar: 10, fiyat: 100, kdv: 20,
      iskontoTutar: 100, iskontoOran: 10,
    }],
  }));
  const oran = discountPercentForLine(doc.lines[0]);
  assert.equal(oran, 10, 'iskonto yüzdesi belgenin KENDİ tutarlarından türetilmeli');

  // İskontosuz satırda `undefined` dönmeli — 0 yazmak "iskonto var ama sıfır"
  // gibi görünür ve motorun varsayılanını gereksiz yere ezberler.
  const temiz = parseUblDocument(faturaXml({
    uuid: U(5), belgeNo: 'MTX-E-1b', saticiVkn: SATICI_VKN, saticiUnvan: tedarikci.title,
    aliciVkn: ALICI_VKN, aliciUnvan: tenant.title,
    satirlar: [{ no: '1', ad: 'İskontosuz', kod: 'MTX-100', miktar: 1, fiyat: 100, kdv: 20 }],
  }));
  assert.equal(discountPercentForLine(temiz.lines[0]), undefined);
});

// ════════════════════════════════════════════════════════════════════════════
// F — TRY DIŞI PARA BİRİMİ (2026-10-03: kapı → dönüşüm)
//
// ⚠️ ÖLÇÜLEN GERÇEK MUHASEBE RİSKİ: `createInvoice` tutarları ve `currency`
// alanını TRY olarak yazar, kur parametresi ALMAZ (md.3: motor değişmez).
// 1.000 USD'lik belgeyi olduğu gibi geçirmek "1.000 TL" yazardı.
//
// ÇÖZÜM: belge okunur, kullanıcıya GERÇEK hâliyle gösterilir, kur GERÇEK
// TCMB'den alınır ve tutarlar TL'ye çevrilerek yazılır. Kur UYDURULMAZ (md.1):
// kur yoksa içeri alma YİNE engellenir. Aşağıdaki testler dört şeyi kanıtlar:
//   1. Okuma ve gösterim bozulmadı (para birimi uydurulmaz)
//   2. Plan döviz bilgisini + hedef kasayı taşır
//   3. Gerçek kurla dönüşüm: TL tutar, döviz kasası, orijinal künye korunur
//   4. Kur YOKSA içeri alma durur (sessiz "1 USD = 1 TL" felaketi imkânsız)
// ════════════════════════════════════════════════════════════════════════════

test('F) dövizli fatura: GERÇEK hâliyle gösterilir (para birimi uydurulmaz)', async () => {
  const xml = faturaXml({
    uuid: U(6), belgeNo: 'MTX-F-USD', paraBirimi: 'USD',
    saticiVkn: SATICI_VKN, saticiUnvan: tedarikci.title, aliciVkn: ALICI_VKN, aliciUnvan: tenant.title,
    satirlar: [{ no: '1', ad: 'İthal Kalem', kod: 'MTX-100', miktar: 2, fiyat: 500, kdv: 20 }],
  });

  const kayit = await senkronlaVeAl(U(6), xml, 'MTX-F-USD');
  assert.equal(kayit.status, 'RECEIVED', 'belge OKUNABİLİR olmalı — döviz bir okuma engeli değildir');
  assert.equal(kayit.currency, 'USD', 'para birimi belgeden okunmalı, TRY varsayılmamalı');
  assert.equal(kayit.grandTotal, 1200, 'tutar belgede yazdığı gibi (USD) saklanmalı');

  const plan = IncomingInvoiceService.getIngestionPlan(kayit.id, tenantId);
  // ⚠️ ARTIK ENGEL YOK: kur ile çevrilebilir. Belge eksiksiz görünür.
  assert.equal(plan.blockedReason, undefined, 'döviz artık TOPTAN engel değil; kur ile çevrilir');
  assert.equal(plan.lines.length, 1, 'dövizli belgenin kalemleri de okunmalı');
  assert.equal(plan.totals.computedPayableTotal, 1200, 'belge tutarı USD olarak AYNEN okunur');
  // Kalem birim fiyatı PLANDA belgenin kendi para biriminde kalır; çevrim
  // yalnız ONAY anında yapılır (kullanıcı belgeyi olduğu gibi görmeli).
  assert.equal(plan.lines[0].line.unitPrice, 500, 'kalem fiyatı belgedeki hâliyle gösterilmeli');
});

test('F2) planda döviz bilgisi ve HEDEF KASA bildirilir (kasa henüz yokken)', () => {
  const kayit = (storage.getState().incomingInvoices || []).find(i => i.uuid === U(6))!;
  const plan = IncomingInvoiceService.getIngestionPlan(kayit.id, tenantId);
  const dc = plan.currencyConversion;

  assert.ok(dc, 'dövizli faturada currencyConversion bloğu dolu olmalı');
  assert.equal(dc!.documentCurrency, 'USD');
  assert.equal(dc!.isForeign, true);
  assert.equal(dc!.targetCurrency, 'TRY');
  assert.equal(dc!.documentPayable, 1200, 'belgenin kendi tutarı (USD)');
  // Kasa henüz açılmamış: plan bunu DÜRÜSTÇE söyler, vaat etmez.
  assert.equal(dc!.cashRegister.currency, 'USD');
  assert.equal(dc!.cashRegister.code, 'KAS-USD');
  assert.equal(dc!.cashRegister.exists, false, 'kasa henüz yok — onayda açılacak');
  assert.match(dc!.cashRegister.name, /USD/, 'kasa adı para birimini içermeli');

  // Plan SALT-OKUNUR kalmalı: kasa ÖNİZLEME sırasında OLUŞMAMALI.
  const kasaVar = (storage.getState().cashRegisters || []).some(
    k => k.tenantId === tenantId && k.currency === 'USD'
  );
  assert.equal(kasaVar, false, 'plan açmak kasa AÇMAMALI — salt-okunur sözleşmesi');
});

test('F3) kur YOKSA içeri alma DURUR — sessiz "1 USD = 1 TL" imkânsız', async () => {
  const kayit = (storage.getState().incomingInvoices || []).find(i => i.uuid === U(6))!;
  const onceki = izSayilari();

  // (a) hiç kur gönderilmedi
  await assert.rejects(
    () => IncomingInvoiceService.approveAndConvert(kayit.id, tenantId, 'usr-test', 'Test'),
    (err: any) => {
      assert.equal(err.code, 'INVALID_STATE', 'kur eksikliği bir DURUM hatasıdır (400)');
      assert.match(err.message, /USD/, 'hangi para birimi olduğu söylenmeli');
      assert.match(err.message, /kur/i, 'kurdan söz edilmeli');
      return true;
    },
    'kur verilmeden dövizli belge içeri alınmamalı'
  );

  // (b) 0 / negatif / NaN kur
  for (const kotu of [0, -1, NaN, 'abc']) {
    await assert.rejects(
      () => IncomingInvoiceService.approveAndConvert(kayit.id, tenantId, 'usr-test', 'Test', {
        currencyConversion: { documentCurrency: 'USD', exchangeRate: kotu as number },
      }),
      (err: any) => { assert.equal(err.code, 'INVALID_STATE'); return true; },
      `geçersiz kur (${String(kotu)}) kabul edilmemeli`
    );
  }

  // (c) para birimi uyuşmazlığı: USD belgeye EUR kuru
  await assert.rejects(
    () => IncomingInvoiceService.approveAndConvert(kayit.id, tenantId, 'usr-test', 'Test', {
      currencyConversion: { documentCurrency: 'EUR', exchangeRate: 35 },
    }),
    (err: any) => {
      assert.equal(err.code, 'INVALID_STATE');
      assert.match(err.message, /para birim/i, 'uyuşmazlık AÇIKÇA söylenmeli');
      return true;
    },
    'belge USD iken EUR kuru uygulanmamalı'
  );

  assert.equal(izSayilari(), onceki, 'başarısız denemeler HİÇBİR İZ BIRAKMAMALI');
});

test('F4) gerçek kurla dönüşüm: TL tutar, döviz kasası, orijinal künye korunur', async () => {
  const kayit = (storage.getState().incomingInvoices || []).find(i => i.uuid === U(6))!;
  const evvelkiFatura = izSayilari();

  // 1 USD = 40 TL (test kuru — üretimde TCMB'den gelir, burada SABİT veriyoruz;
  // uydurma değil, testin kendi girdisi).
  const KUR = 40;
  const fatura = await IncomingInvoiceService.approveAndConvert(
    kayit.id, tenantId, 'usr-test', 'Matris Test',
    { currencyConversion: { documentCurrency: 'USD', exchangeRate: KUR, rateDate: '2026-09-20', rateSource: 'TCMB' } }
  );

  // ── Belge USD 1200 → TL 48.000 yazılmalı (KDV %20 ithal kalem, 2×500=1000 net)
  assert.equal(fatura.currency, 'TRY', 'fatura TL olarak yazılır (motor sözleşmesi korunur)');
  assert.equal(fatura.subTotal, 1000 * KUR, "net tutar TL'ye çevrilmeli");
  assert.equal(fatura.grandTotal, 1200 * KUR, "genel toplam TL'ye çevrilmeli");
  // Kalem birim fiyatı çevrilmiş olmalı.
  assert.equal(fatura.items[0].unitPrice, 500 * KUR, "kalem birim fiyatı TL'ye çevrilmeli");
  assert.equal(fatura.items[0].vatRate, 20, 'KDV ORANI çevrilmez — yüzdedir');

  // ── Döviz kasası OTURMALI ve fatura ona bağlı olmalı
  const kasalar = storage.getState().cashRegisters || [];
  const dovizKasasi = kasalar.find(k => k.tenantId === tenantId && k.currency === 'USD');
  assert.ok(dovizKasasi, 'USD kasası ONAY anında açılmalı');
  assert.equal(dovizKasasi!.code, 'KAS-USD');
  assert.equal(dovizKasasi!.isDefault, false, 'döviz kasası VARSAYILAN olmamalı (TRY kasası varsayılan kalır)');
  assert.equal(fatura.cashRegisterId, dovizKasasi!.id, 'fatura döviz kasasına bağlanmalı');

  // ── Orijinal künye notes'ta KORUNMALI: kur kaçtı, kim çevirdi, hangi kasa
  assert.match(fatura.notes || '', /USD/, 'orijinal para birimi notta kalmalı');
  assert.match(fatura.notes || '', /1200\.00 USD/, 'belgenin KENDİ tutarı notta kalmalı');
  assert.match(fatura.notes || '', /1 USD = 40 TL/, 'uygulanan kur notta kalmalı');
  assert.match(fatura.notes || '', /KAS-USD/, 'hangi kasaya gittiği notta kalmalı');

  // ── Cari borç TL ve doğru: tedarikçi borcu 48.000
  const ctx = (storage.getState().currentTransactions || []).find(
    t => t.tenantId === tenantId && t.relatedInvoiceId === fatura.id
  );
  assert.ok(ctx, 'cari hareket yazılmalı');
  assert.equal(ctx!.credit, 1200 * KUR, 'tedarikçi borcu TL karşılığı olmalı');

  // ── İz bıraktı: fatura + stok + cari sayıları arttı
  const sonraki = izSayilari();
  assert.notEqual(sonraki, evvelkiFatura, 'başarılı dönüşüm İZ BIRAKMALI');

  // ── İdempotentlik korunur: aynı belge ikinci kez alınamaz
  await assert.rejects(
    () => IncomingInvoiceService.approveAndConvert(kayit.id, tenantId, 'usr-test', 'Test', {
      currencyConversion: { documentCurrency: 'USD', exchangeRate: KUR },
    }),
    (err: any) => { assert.equal(err.code, 'ALREADY_INGESTED'); return true; },
    'dönüşüm sonrası tekrar deneme 409 vermeli'
  );
});

test('F5) aynı para biriminde İKİNCİ fatura aynı kasayı kullanır (kasa çoğalmaz)', async () => {
  const xml = faturaXml({
    uuid: U(7), belgeNo: 'MTX-F-USD-2', paraBirimi: 'USD',
    saticiVkn: SATICI_VKN, saticiUnvan: tedarikci.title, aliciVkn: ALICI_VKN, aliciUnvan: tenant.title,
    satirlar: [{ no: '1', ad: 'İthal Kalem 2', kod: 'MTX-100', miktar: 1, fiyat: 100, kdv: 20 }],
  });
  const kayit = await senkronlaVeAl(U(7), xml, 'MTX-F-USD-2');

  const oncekiKasaSayisi = (storage.getState().cashRegisters || []).filter(
    k => k.tenantId === tenantId && k.currency === 'USD'
  ).length;
  assert.equal(oncekiKasaSayisi, 1, 'F4 sonrası tek USD kasası olmalı');

  const fatura = await IncomingInvoiceService.approveAndConvert(
    kayit.id, tenantId, 'usr-test', 'Matris Test',
    { currencyConversion: { documentCurrency: 'USD', exchangeRate: 41 } }
  );

  const sonrakiKasalar = (storage.getState().cashRegisters || []).filter(
    k => k.tenantId === tenantId && k.currency === 'USD'
  );
  assert.equal(sonrakiKasalar.length, 1, 'yeni kasa AÇILMAMALI — var olan kullanılmalı');
  assert.equal(fatura.cashRegisterId, sonrakiKasalar[0].id, 'aynı kasaya bağlanmalı');

  // Planda artık kasa MEVCUT olarak görünmeli (exists:true)
  const plan = IncomingInvoiceService.getIngestionPlan(kayit.id, tenantId);
  assert.equal(plan.currencyConversion!.cashRegister.exists, true, 'ikinci belgede kasa mevcut görünmeli');
});

test('Dövizli alış faturası iki kasadan ödenir; fazla ödeme ve mükerrer aktarım kayıt üretmez', async () => {
  const uuid = U(77), number = 'MTX-SPLIT-USD';
  const xml = faturaXml({ uuid, belgeNo: number, paraBirimi: 'USD', saticiVkn: SATICI_VKN, saticiUnvan: tedarikci.title,
    aliciVkn: ALICI_VKN, aliciUnvan: tenant.title, satirlar: [{ no: '1', ad: 'İthal Kalem', kod: 'MTX-100', miktar: 1, fiyat: 100, kdv: 20 }] });
  const kayit = await senkronlaVeAl(uuid, xml, number);
  const usd = storage.getState().cashRegisters.find(c => c.tenantId === tenantId && c.currency === 'USD')!;
  const tl = { ...usd, id: 'matrix-split-try', code: 'SPLIT-TRY', currency: 'TRY', name: 'TL kasa' };
  storage.update(db => db.cashRegisters.push(tl));
  const snapshot = () => JSON.stringify(storage.getState());
  const before = snapshot();
  const convert = (amount: number, second = tl.id) => IncomingInvoiceService.approveAndConvert(kayit.id, tenantId, 'usr-test', 'Matris Test', {
    currencyConversion: { documentCurrency: 'USD', exchangeRate: 40 },
    splitCashPayments: [{ cashRegisterId: usd.id, amount: 50 }, { cashRegisterId: second, amount }],
  });
  await assert.rejects(() => convert(2800.01), /toplamını aşamaz/);
  await assert.rejects(() => convert(60, usd.id), /farklı kasa/);
  await assert.rejects(() => convert(60, 'başka-kasa'), /erişiminiz yok/);
  assert.equal(snapshot(), before);
  const invoice = await convert(1800);
  assert.equal(invoice.grandTotal, 4800); assert.equal(invoice.paidAmount, 3800); assert.equal(invoice.paymentStatus, 'PARTIAL');
  const state = storage.getState();
  const cash = state.cashTransactions.filter(t => t.relatedDocumentId === invoice.id);
  assert.deepEqual(cash.map(t => [t.cashRegisterId, t.currency, t.amount, t.direction]), [[usd.id, 'USD', 50, 'OUT'], [tl.id, 'TRY', 1800, 'OUT']]);
  const ledger = state.currentTransactions.filter(t => t.relatedInvoiceId === invoice.id);
  assert.deepEqual(ledger.map(t => [t.documentType, t.debit, t.credit]), [['PURCHASE_INVOICE', 0, 4800], ['PAYMENT', 2000, 0], ['PAYMENT', 1800, 0]]);
  assert.equal(state.stockMovements.filter(t => t.documentId === invoice.id).length, 1);
  const after = snapshot();
  await assert.rejects(() => convert(1800), /zaten/);
  assert.equal(snapshot(), after);
});

test('F6) TL faturada döviz bilgisi ÜRETİLMEZ ve akış değişmez', async () => {
  const xml = faturaXml({
    uuid: U(8), belgeNo: 'MTX-F-TRY', paraBirimi: 'TRY',
    saticiVkn: SATICI_VKN, saticiUnvan: tedarikci.title, aliciVkn: ALICI_VKN, aliciUnvan: tenant.title,
    satirlar: [{ no: '1', ad: 'Yerli Kalem', kod: 'MTX-100', miktar: 1, fiyat: 100, kdv: 20 }],
  });
  const kayit = await senkronlaVeAl(U(8), xml, 'MTX-F-TRY');
  const plan = IncomingInvoiceService.getIngestionPlan(kayit.id, tenantId);
  assert.equal(plan.currencyConversion, undefined, 'TL belgede döviz bloğu OLMAMALI');
  assert.equal(plan.blockedReason, undefined);

  // TL akışı: kur GÖNDERİLMEDEN içeri alınabilmeli (eski davranış korunur).
  const fatura = await IncomingInvoiceService.approveAndConvert(kayit.id, tenantId, 'usr-test', 'Test');
  assert.equal(fatura.grandTotal, 120);
  assert.equal(fatura.currency, 'TRY');
});


// ════════════════════════════════════════════════════════════════════════════
// K — TRANSACTION ORTASINDA HATA → TAM GERİ ALMA
//
// ⚠️ ÖLÇÜM YÖNTEMİ: `runTransaction` yalnız BAŞARILI olduğunda `this.db`'yi
// yeni klonla değiştirir (bkz. storage.ts). Hata fırlatıldığında `this.db`
// atanmaz ve klon diske yazılmaz. Bu yüzden `createInvoice`'ı monkey-patch ile
// patlatıp DİSKTE iz kalmadığını göstermek, geri almayı dışarıdan kanıtlar.
// ════════════════════════════════════════════════════════════════════════════

test('K) onay ortasında hata: TAM GERİ ALMA — yarım kayıt kalmaz', async () => {
  const xml = faturaXml({
    uuid: U(20), belgeNo: 'MTX-K-1', saticiVkn: SATICI_VKN, saticiUnvan: tedarikci.title,
    aliciVkn: ALICI_VKN, aliciUnvan: tenant.title,
    satirlar: [
      { no: '1', ad: 'Kalem 1', kod: 'MTX-100', miktar: 2, fiyat: 100, kdv: 20 },
      { no: '2', ad: 'Kalem 2', kod: 'MTX-K-2', miktar: 1, fiyat: 300, kdv: 20 },
    ],
  });
  const kayit = await senkronlaVeAl(U(20), xml, 'MTX-K-1');
  const once = izSayilari();
  const oncekiDisk = JSON.parse(izSayilari());
  const urunSayisiOnce = (disktenOku().products || []).filter((p: any) => p.tenantId === tenantId).length;

  const gercek = DocumentConversionService.createInvoice;
  const patlama = new Error('Matris testi: fatura motoru ortada patladı');
  (DocumentConversionService as any).createInvoice = async () => { throw patlama; };
  try {
    await assert.rejects(
      () => IncomingInvoiceService.approveAndConvert(kayit.id, tenantId, 'usr-test', 'Test'),
      /ortada patladı/,
      'hata YUTULMAMALI — çağırana iletilmeli'
    );
  } finally {
    (DocumentConversionService as any).createInvoice = gercek;
  }

  // ⭐ ASIL İDDİA: diskte hiçbir iz yok.
  assert.equal(izSayilari(), once, 'başarısız onay fatura/stok/cari HİÇBİR ŞEY yazmamalı');
  const disk = disktenOku();
  assert.equal(
    (disk.products || []).filter((p: any) => p.tenantId === tenantId).length,
    urunSayisiOnce,
    'yarıda kalan onay ÜRÜN KARTI da bırakmamalı'
  );
  assert.equal(
    (disk.incomingInvoices || []).find((i: any) => i.uuid === U(20))?.status,
    'RECEIVED',
    'belge durumu RECEIVED kalmalı — yarım dönüşüm işareti yazılmamalı'
  );

  // Geri alma sonrası belge HÂLÂ içeri alınabilir olmalı (sistem kilitlenmemeli).
  const fatura = await IncomingInvoiceService.approveAndConvert(kayit.id, tenantId, 'usr-test', 'Test');
  assert.equal(fatura.grandTotal, 600, 'geri alma sonrası normal onay çalışmalı (2×100 + 300 = 500 + %20)');
  assert.notEqual(izSayilari(), once, 'başarılı onay bu kez YAZMALI');
});

// ════════════════════════════════════════════════════════════════════════════
// O — XXE YÜKÜ REDDEDİLİR
// ════════════════════════════════════════════════════════════════════════════

test('O) XXE yükü: diske YAZILMAZ, çözümlenmez, UNREADABLE olur', async () => {
  const xxe =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<!DOCTYPE Invoice [\n' +
    '  <!ENTITY xxe SYSTEM "file:///etc/passwd">\n' +
    ']>\n' +
    '<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2">' +
    '<cbc:ID>XXE-1</cbc:ID><cbc:UUID>' + U(9) + '</cbc:UUID>' +
    '<cbc:Note>&xxe;</cbc:Note></Invoice>';

  const kayit = await senkronlaVeAl(U(9), xxe, 'XXE-1');
  assert.equal(kayit.status, 'UNREADABLE', 'XXE içeren belge okunabilir sayılmamalı');
  assert.equal(kayit.items.length, 0, 'uydurma kalem ÜRETİLMEMELİ');
  assert.ok(
    (kayit.parseErrors || []).some((e: string) => /XXE|DTD|ENTITY|güvenlik/i.test(e)),
    `güvenlik ihlali nedeni saklanmalı: ${JSON.stringify(kayit.parseErrors)}`
  );

  // ⭐ Ham XML DİSKE HİÇ YAZILMAMIŞ olmalı: zararlı içerik saklanmaz.
  assert.equal(kayit.xmlStoragePath, undefined, 'XXE içeren XML diske YAZILMAMALI');

  // Plan üretilemez ve onay 422 ile reddedilir.
  assert.throws(
    () => IncomingInvoiceService.getIngestionPlan(kayit.id, tenantId),
    (err: any) => err?.code === 'NOT_INGESTIBLE'
  );
  await assert.rejects(
    () => IncomingInvoiceService.approveAndConvert(kayit.id, tenantId, 'usr-test'),
    (err: any) => {
      assert.equal(err.code, 'NOT_INGESTIBLE', 'XXE belgesi NOT_INGESTIBLE ile reddedilmeli');
      return true;
    }
  );
});

test('O2) XXE reddi KALICIDIR: diskteki durum da UNREADABLE', async () => {
  const once = izSayilari();
  const kayit = (storage.getState().incomingInvoices || []).find(i => i.uuid === U(9))!;
  await assert.rejects(() => IncomingInvoiceService.approveAndConvert(kayit.id, tenantId, 'usr-test'));
  assert.equal(izSayilari(), once, 'reddedilen XXE belgesi hiçbir muhasebe kaydı doğurmamalı');

  const diskte = (disktenOku().incomingInvoices || []).find((i: any) => i.uuid === U(9));
  assert.equal(diskte?.status, 'UNREADABLE', 'red kararı DİSKE yazılmalı');
  assert.equal(diskte?.xmlStoragePath, undefined, 'zararlı içerik diskte BULUNMAMALI');
});

// ════════════════════════════════════════════════════════════════════════════
// MATRİS KAPSAMA DENETİMİ
//
// ⚠️ G, H, I, J, L, M, N maddeleri bu dosyada TEKRAR YAZILMAZ; kendi
// dosyalarında koşarlar (yukarıdaki başlık notu). Ancak "başka dosyada
// koşuyor" demek, o testin bir gün SESSİZCE SİLİNMESİ riskini taşır — o zaman
// matrisin yarısı kaybolur ve kimse fark etmez. Bu test, kapsanan maddelerin
// hâlâ yerinde olduğunu programatik olarak doğrular.
// ════════════════════════════════════════════════════════════════════════════

test('matris kapsama: kapsanan maddeler (G,H,I,J,L,M,N) diğer dosyalarda HÂLÂ var', () => {
  const kok = path.resolve(process.cwd(), 'server/tests');
  const oku = (ad: string) => fs.readFileSync(path.join(kok, ad), 'utf8');

  const icerikAktarma = oku('incomingDocumentIngestionTest.ts');
  const yetki = oku('incomingDocumentAuthzTest.ts');

  // Her giriş: [madde, dosya, testin adında geçmesi gereken ifade]
  const kapsanan: Array<[string, string, string]> = [
    ['G (aynı ETTN iki kez senkron)', icerikAktarma, 'mükerrer senkron: aynı ETTN ikinci kez eklenmez'],
    ['H (aynı ETTN iki kez onay)', icerikAktarma, 'dönüşüm idempotent: aynı belge ikinci kez dönüştürülemez'],
    ['I (bilinmeyen ürün → kart açılır)', icerikAktarma, 'Eşleşmeyen'],
    ['J (öğrenilen tedarikçi eşleştirmesi)', icerikAktarma, 'öğrenilen eşleştirme: kullanıcı kararı SONRAKİ belgede'],
    ['L (irsaliye → stok girer, cari borç OLUŞMAZ)', icerikAktarma, 'irsaliye onayı: STOK GİRER, CARİ BORÇ OLUŞMAZ'],
    ['M (MUHASEBE yetkisi)', yetki, 'MUHASEBE: gelen fatura listesini GÖREBİLİR'],
    ['N (yetkisiz rol → 403)', yetki, 'SATIS/VIEWER: gelen FATURA ucunda 403'],
  ];

  for (const [madde, kaynak, ifade] of kapsanan) {
    assert.ok(
      kaynak.includes(ifade),
      `${madde} maddesini koşan test BULUNAMADI ("${ifade}"). Kapsama sessizce kaybolmuş olabilir.`
    );
  }

  // En az yetki kuralı (M) yalnız listeyi görmek değildir: admin yetkisi
  // KAZANILMAMASI da ölçülmelidir.
  assert.ok(yetki.includes('ADMIN yetkisi KAZANMAZ'), 'M: muhasebenin admin yetkisi kazanmadığı ölçülmeli');
  assert.ok(yetki.includes('waybills.create YOK'), 'M: waybills.create verilmediği ölçülmeli');
  assert.ok(yetki.includes('products.create YOK'), 'M: products.create verilmediği ölçülmeli');
});

// ── Koşucu ──────────────────────────────────────────────────────────────────

async function main() {
  kurulum();
  let passed = 0;
  let failed = 0;

  for (const { name, fn } of tests) {
    try {
      await fn();
      passed++;
      console.log(`PASS: ${name}`);
    } catch (err: any) {
      failed++;
      console.error(`FAIL: ${name}`);
      console.error(`      ${err?.message || err}`);
    }
  }

  console.log(`\nGelen belge A–O matrisi: ${passed} PASS / ${failed} FAIL`);
  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch(err => {
  console.error('Test düzeneği çöktü:', err);
  process.exitCode = 1;
});
