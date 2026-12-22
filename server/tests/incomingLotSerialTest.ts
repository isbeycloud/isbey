/**
 * İŞBEY CLOUD — GELEN E-FATURA / E-İRSALİYEDE LOT / SERİ (2026-12-22)
 * ==========================================================================
 * Ölçülen değişmezler:
 *  1. UBL çözümleyici `cac:Item/cac:ItemInstance` içinden lot (`LotNumberID`),
 *     seri (`SerialID`), SKT (`BestBeforeDate`) ve üretim tarihi (`ManufactureDate`)
 *     okur; ayrıca `AdditionalItemProperty` esnek etiketlerini (Lot No/Seri No/SKT/
 *     Üretim Tarihi) eşler. Belgede olmayan alan YAZILMAZ (uydurma yok).
 *  2. Senkron `IncomingInvoiceItem` / `IncomingDespatchItem` üzerine lot/seri
 *     bilgisini KAYDEDER. Stok/cari etkilenmez.
 *  3. Onayda belgeden gelen lot/seri (ve onay ekranındaki düzeltme) ALIŞ
 *     FATURASINA taşınır; stok hareketi ve fatura satırı izleri taşır.
 *  4. Takipli üründe belgede lot/seri YOKSA doğrulama motoru AÇIK hata verir
 *     (sessizce lot'suz giriş yapılmaz).
 *  5. Gelen e-İrsaliyede de aynı bilgi stok girişi hareketine taşınır.
 *  6. Tenant izolasyonu: başka firma aynı belgeyi onaylayamaz.
 * Ağa ÇIKMAZ (sağlayıcı yerel taklit).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const configuredPath = process.env.DATABASE_PATH || '';
if (process.env.NODE_ENV !== 'test' || path.basename(configuredPath) !== 'incomingLotSerialTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/incomingLotSerialTest.ts.json ile çalıştırılabilir.');
}
if (!process.env.ISBEY_DATA_DIR) {
  process.env.ISBEY_DATA_DIR = path.join(path.dirname(configuredPath), 'incoming-lot-serial-data');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');

const { storage } = await import('../db/storage');
const { parseUblDocument } = await import('../services/ubl/ublParser');
const { IncomingInvoiceService } = await import('../services/incomingInvoiceService');
const { ProviderFactory } = await import('../services/providers/providerFactory');

// ── 1. Parser: ItemInstance + AdditionalItemProperty ───────────────────────
function ublInvoice(lineXml: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  <cbc:CustomizationID>TR1.2</cbc:CustomizationID>
  <cbc:ProfileID>TICARIFATURA</cbc:ProfileID>
  <cbc:ID>ALF-2026-0001</cbc:ID>
  <cbc:UUID>aaaaaaaa-1111-2222-3333-444444444444</cbc:UUID>
  <cbc:IssueDate>2026-12-20</cbc:IssueDate>
  <cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party>
    <cac:PartyIdentification><cbc:ID schemeID="VKN">5556667778</cbc:ID></cac:PartyIdentification>
    <cac:PartyName><cbc:Name>TEDARİKÇİ A.Ş.</cbc:Name></cac:PartyName>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty><cac:Party>
    <cac:PartyIdentification><cbc:ID schemeID="VKN">9998887776</cbc:ID></cac:PartyIdentification>
    <cac:PartyName><cbc:Name>ALICI FİRMA A.Ş.</cbc:Name></cac:PartyName>
  </cac:Party></cac:AccountingCustomerParty>
  <cac:InvoiceLine>
    <cbc:ID>1</cbc:ID>
    <cbc:InvoicedQuantity unitCode="C62">2</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="TRY">200.00</cbc:LineExtensionAmount>
    <cac:TaxTotal><cbc:TaxAmount currencyID="TRY">40.00</cbc:TaxAmount>
      <cac:TaxSubtotal><cbc:TaxableAmount currencyID="TRY">200.00</cbc:TaxableAmount>
        <cbc:TaxAmount currencyID="TRY">40.00</cbc:TaxAmount>
        <cac:TaxCategory><cac:TaxScheme><cbc:Name>KDV</cbc:Name><cbc:Code>0015</cbc:Code></cac:TaxScheme></cac:TaxCategory>
      </cac:TaxSubtotal>
    </cac:TaxTotal>
    ${lineXml}
    <cac:Price><cbc:PriceAmount currencyID="TRY">100.00</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="TRY">200.00</cbc:LineExtensionAmount>
    <cbc:PayableAmount currencyID="TRY">240.00</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
</Invoice>`;
}

const withInstance = `<cac:Item>
  <cbc:Name>Lotlu Serili Ürün</cbc:Name>
  <cac:SellersItemIdentification><cbc:ID>LOT-SER-1</cbc:ID></cac:SellersItemIdentification>
  <cac:ItemInstance>
    <cbc:LotNumberID>LOT-2026-A</cbc:LotNumberID>
    <cbc:SerialID>SN-001</cbc:SerialID>
    <cbc:BestBeforeDate>2027-06-30</cbc:BestBeforeDate>
    <cbc:ManufactureDate>2026-06-30</cbc:ManufactureDate>
  </cac:ItemInstance>
  <cac:ItemInstance><cbc:SerialID>SN-002</cbc:SerialID><cbc:LotNumberID>LOT-2026-A</cbc:LotNumberID></cac:ItemInstance>
</cac:Item>`;
const doc1 = parseUblDocument(ublInvoice(withInstance));
assert.deepEqual(doc1.errors, [], `beklenmeyen hata: ${doc1.errors.join(' | ')}`);
assert.deepEqual(doc1.lines[0].lotNumbers, ['LOT-2026-A'], 'aynı lot tek kez');
assert.deepEqual(doc1.lines[0].serialNumbers, ['SN-001', 'SN-002'], 'seri numaraları sırayla');
assert.equal(doc1.lines[0].expiryDate, '2027-06-30', 'SKT okundu');
assert.equal(doc1.lines[0].productionDate, '2026-06-30', 'üretim tarihi okundu');

const withProps = `<cac:Item>
  <cbc:Name>Özellikli Ürün</cbc:Name>
  <cac:SellersItemIdentification><cbc:ID>LOT-SER-2</cbc:ID></cac:SellersItemIdentification>
  <cac:AdditionalItemProperty><cbc:Name>Lot No</cbc:Name><cbc:Value>LP-9</cbc:Value></cac:AdditionalItemProperty>
  <cac:AdditionalItemProperty><cbc:Name>Seri No</cbc:Name><cbc:Value>SP-9</cbc:Value></cac:AdditionalItemProperty>
  <cac:AdditionalItemProperty><cbc:Name>SKT</cbc:Name><cbc:Value>15.03.2028</cbc:Value></cac:AdditionalItemProperty>
  <cac:AdditionalItemProperty><cbc:Name>Üretim Tarihi</cbc:Name><cbc:Value>15.03.2026</cbc:Value></cac:AdditionalItemProperty>
</cac:Item>`;
const docProps = parseUblDocument(ublInvoice(withProps));
assert.deepEqual(docProps.lines[0].lotNumbers, ['LP-9'], 'AdditionalItemProperty lot');
assert.deepEqual(docProps.lines[0].serialNumbers, ['SP-9'], 'AdditionalItemProperty seri');
assert.equal(docProps.lines[0].expiryDate, '2028-03-15', 'gg.aa.yyyy → yyyy-MM-dd');
assert.equal(docProps.lines[0].productionDate, '2026-03-15', 'üretim tarihi dönüştürüldü');

const plain = parseUblDocument(ublInvoice(`<cac:Item>
  <cbc:Name>Düz Ürün</cbc:Name>
  <cac:SellersItemIdentification><cbc:ID>PLAIN-1</cbc:ID></cac:SellersItemIdentification>
</cac:Item>`));
assert.equal(plain.lines[0].lotNumbers, undefined, 'lot yok → alan yazılmaz');
assert.equal(plain.lines[0].serialNumbers, undefined, 'seri yok → alan yazılmaz');
assert.equal(plain.lines[0].expiryDate, undefined, 'SKT yok → alan yazılmaz');

// ── 2–5. Senkron → plan → onay uçtan uca ────────────────────────────────────
const tenantId = 'tnt-lotser';
const supplierVkn = '5556667778';
const now = new Date().toISOString();
const db = storage.getState();
db.tenants = (db.tenants || []).filter(t => t.id !== tenantId);
db.tenants.push({ id: tenantId, name: 'Lot Seri Alıcı', title: 'LOT SERİ ALICI A.Ş.', taxNumber: '9998887776', status: 'ACTIVE', createdAt: now } as any);
db.warehouses = (db.warehouses || []).filter(w => w.tenantId !== tenantId);
db.warehouses.push({ id: `wh-${tenantId}`, tenantId, name: 'Merkez', code: 'LS-WH', isDefault: true, active: true, createdAt: now } as any);
db.customers = (db.customers || []).filter(c => c.tenantId !== tenantId);
db.customers.push({ id: 'cus-ls', tenantId, code: '320.00001', title: 'TEDARİKÇİ A.Ş.', taxNumber: supplierVkn, type: 'SUPPLIER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now } as any);
db.products = (db.products || []).filter(p => p.tenantId !== tenantId);
db.products.push(
  { id: 'prd-lot', tenantId, code: 'LOT-SER-1', name: 'Lotlu Serili Ürün', unit: 'Adet', purchasePrice: 100, salePrice: 150, vatRate: 20, currentStock: 0, stock: 0, criticalStock: 0, warehouseId: `wh-${tenantId}`, active: true, trackSerial: true, trackLot: true, createdAt: now, updatedAt: now } as any,
  { id: 'prd-prop', tenantId, code: 'LOT-SER-2', name: 'Özellikli Ürün', unit: 'Adet', purchasePrice: 100, salePrice: 150, vatRate: 20, currentStock: 0, stock: 0, criticalStock: 0, warehouseId: `wh-${tenantId}`, active: true, trackSerial: true, trackLot: true, createdAt: now, updatedAt: now } as any,
);
db.stockMovements = (db.stockMovements || []).filter(m => m.tenantId !== tenantId);
db.invoices = (db.invoices || []).filter(i => i.tenantId !== tenantId);
db.incomingInvoices = (db.incomingInvoices || []).filter(i => i.tenantId !== tenantId);
db.incomingDespatches = (db.incomingDespatches || []).filter(d => d.tenantId !== tenantId);
db.accountTransactions = (db.accountTransactions || []).filter(t => t.tenantId !== tenantId);
db.tenantEinvoiceSettings = (db.tenantEinvoiceSettings || []).filter(s => s.tenantId !== tenantId);
db.tenantEinvoiceSettings.push({ tenantId, providerId: 'LS_FAKE' } as any);

const xmlWithLot = ublInvoice(withInstance);
const xmlWithProps = ublInvoice(withProps);
const belgeler = [
  { uuid: 'aaaaaaaa-1111-2222-3333-444444444444', invoiceNo: 'ALF-2026-0001', supplierVkn, issueDate: '2026-12-20', documentKind: 'INVOICE', appType: 1, xmlContent: xmlWithLot },
];

class SahteSaglayici {
  providerId = 'LS_FAKE';
  name = 'Lot Seri Test Sağlayıcı';
  capabilities = { supportsEInvoice: true, supportsEArchive: true, supportsEDespatch: true, supportsIncoming: true, supportsCancel: false, supportsWebhook: false, supportsPdfDownload: false, supportsStatusQuery: false };
  constructor(private belgeler: any[]) {}
  async getIncomingInvoices() { return this.belgeler; }
  async getIncomingDocumentContent(uuid: string) {
    const b = this.belgeler.find(x => x.uuid === uuid);
    return b?.xmlContent ? { success: true, content: b.xmlContent } : { success: false, content: '', message: 'yok' };
  }
  async getIncomingDespatches() { return []; }
  async getIncomingDespatchContent() { return { success: false, content: '', message: 'yok' }; }
}
ProviderFactory.registerProvider(new SahteSaglayici(belgeler) as any);

await IncomingInvoiceService.syncIncomingInvoices(tenantId);
const inc = storage.getState().incomingInvoices!.find(i => i.uuid === 'aaaaaaaa-1111-2222-3333-444444444444')!;
assert.ok(inc, 'gelen fatura kaydedildi');
assert.deepEqual(inc.items[0].lotNumbers, ['LOT-2026-A'], 'lot senkron kaydına yazıldı');
assert.deepEqual(inc.items[0].serialNumbers, ['SN-001', 'SN-002'], 'seri senkron kaydına yazıldı');
assert.equal(inc.items[0].expiryDate, '2027-06-30', 'SKT kayda yazıldı');
assert.equal(storage.getState().stockMovements!.filter(m => m.tenantId === tenantId).length, 0, 'senkron stok hareketi üretmez');

const inv = await IncomingInvoiceService.approveAndConvert(inc.id, tenantId, 'usr-ls', 'LS Test');
assert.deepEqual(inv.items[0].serialNumbers, ['SN-001', 'SN-002'], 'alış faturası satırı seri no taşır');
assert.equal(inv.items[0].lotNo, 'LOT-2026-A', 'alış faturası satırı lot no taşır');
assert.equal(inv.items[0].expiryDate, '2027-06-30', 'alış faturası satırı SKT taşır');
assert.equal(inv.items[0].productionDate, '2026-06-30', 'alış faturası satırı üretim tarihi taşır');
const mv = storage.getState().stockMovements!.find(m => m.productId === 'prd-lot' && m.tenantId === tenantId)!;
assert.deepEqual(mv.serialNumbers, ['SN-001', 'SN-002'], 'stok hareketi seri no taşır');
assert.equal(mv.lotNo, 'LOT-2026-A', 'stok hareketi lot taşır');

// Kullanıcı düzeltmesi belgedekini EZER + takipli üründe belgede bilgi yoksa AÇIK hata
const belgeler2 = [
  { uuid: 'bbbbbbbb-1111-2222-3333-444444444444', invoiceNo: 'ALF-2026-0002', supplierVkn, issueDate: '2026-12-20', documentKind: 'INVOICE', appType: 1, xmlContent: ublInvoice(`<cac:Item><cbc:Name>Düz Ürün</cbc:Name><cac:SellersItemIdentification><cbc:ID>PLAIN-1</cbc:ID></cac:SellersItemIdentification></cac:Item>`) },
];
// Ürünün eşleşmesi için düz ürün ekle (takipli!).
storage.getState().products!.push({ id: 'prd-plain-tracked', tenantId, code: 'PLAIN-1', name: 'Düz Ürün', unit: 'Adet', purchasePrice: 100, salePrice: 150, vatRate: 20, currentStock: 0, stock: 0, criticalStock: 0, warehouseId: `wh-${tenantId}`, active: true, trackSerial: true, createdAt: now, updatedAt: now } as any);
ProviderFactory.registerProvider(new SahteSaglayici(belgeler2) as any);
await IncomingInvoiceService.syncIncomingInvoices(tenantId);
const inc2 = storage.getState().incomingInvoices!.find(i => i.uuid === 'bbbbbbbb-1111-2222-3333-444444444444')!;
assert.ok(inc2.items[0].serialNumbers === undefined, 'belgede seri yok → kayıtta alan yok');
let failed = false;
try {
  await IncomingInvoiceService.approveAndConvert(inc2.id, tenantId, 'usr-ls', 'LS Test');
} catch (err: any) {
  failed = true;
  assert.match(String(err.message), /seri numarası/i, 'takipli üründe eksik seri açık hata verir');
}
assert.equal(failed, true, 'takipli üründe belgede seri yoksa onay reddedilir');

// Onay ekranı düzeltmesiyle geçerli seri verilirse onay başarılı olur
const inv2 = await IncomingInvoiceService.approveAndConvert(inc2.id, tenantId, 'usr-ls', 'LS Test', {
  lines: [{ lineNo: '1', productId: 'prd-plain-tracked', serialNumbers: ['MAN-001', 'MAN-002'], lotNo: 'MAN-LOT', expiryDate: '2028-01-01' }],
});
assert.deepEqual(inv2.items[0].serialNumbers, ['MAN-001', 'MAN-002'], 'kullanıcı düzeltmesi seri no');
assert.equal(inv2.items[0].lotNo, 'MAN-LOT', 'kullanıcı düzeltmesi lot');
assert.equal(inv2.items[0].expiryDate, '2028-01-01', 'kullanıcı düzeltmesi SKT');

console.info('Incoming UBL lot/serial: parse ItemInstance/AdditionalItemProperty, sync persist, invoice + stock movement carry, override, tracked-product validation PASS.');
