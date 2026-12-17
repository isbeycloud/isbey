/**
 * İŞBEY CLOUD — SERİ / LOT TAKİBİ TESTİ (2026-12-16 — Logo Cloud uyarlaması)
 * ============================================================================
 * Ölçülen değişmezler:
 *  1. Takipsiz ürün (trackSerial/trackLot yok): seri/lot zorunlu DEĞİL (geriye dönük uyum).
 *  2. Lot takipli: lotNo zorunlu; olmadan hata (LOT_REQUIRED). Seri takipli: adet kadar
 *     benzersiz seri no (SERIAL_REQUIRED / SERIAL_COUNT_MISMATCH / SERIAL_DUPLICATE).
 *  3. Giriş (IN): zaten stokta olan seri no reddedilir (SERIAL_DUPLICATE).
 *     Çıkış (OUT): stokta OLMAYAN seri no reddedilir (SERIAL_NOT_IN_STOCK).
 *  4. Ledger: seri ve lot bakiyeleri hareketlerden türetilir; çıkış seriyi düşer,
 *     lot bakiyesi = giriş − çıkış.
 *  5. Rapor: lot/seri satırları, expired/expiringSoon işaretleri, arama ve expiry filtresi.
 *  6. Tenant izolasyonu: B firması A'nın seri/lotlarını görmez.
 *  7. HTTP: GET /api/v1/products/serial-lot-report auth ister (401), izinle 200, tenant izole.
 *  8. Uçtan uca: takipli ürünle fatura (v1 accounting değil DocumentConversionService)
 *     oluşturma & seri/lot zorunluluğu — servis hata fırlatır.
 * Ağa ÇIKMAZ.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import type { AddressInfo } from 'node:net';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'serialLotServiceTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole serialLotServiceTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.ISBEY_DATA_DIR = path.join(path.dirname(process.env.DATABASE_PATH!), 'seriallot-data');
fs.mkdirSync(process.env.ISBEY_DATA_DIR, { recursive: true });

const { storage } = await import('../db/storage');
const { validateSerialLotLine, cleanSerialLotFields, deriveSerialLotLedger, availableSerialNumbers, buildSerialLotReport } = await import('../services/serialLotService');
const { v1ProductsRouter } = await import('../routes/v1/products');
const { migrateMemberships } = await import('../security/memberships');

const A = 'tnt-sl-a', B = 'tnt-sl-b';

// ── 1-3. Doğrulama kuralları (saf) ──────────────────────────────────────────
const plain = { name: 'Takipsiz', trackSerial: false, trackLot: false } as never;
let r = validateSerialLotLine(plain, { quantity: 5 }, [], 'OUT');
assert.equal(r.ok, true, 'takipsiz üründe seri/lot zorunlu değil');
r = validateSerialLotLine(plain, { quantity: 5, lotNo: 'L1', serialNumbers: ['S1'] }, [], 'OUT');
assert.equal(r.ok, true);
assert.equal(r.normalized.lotNo, 'L1', 'takipsiz üründe verilen lot bilgisi taşınır');
assert.deepEqual(r.normalized.serialNumbers, ['S1']);

const lotOnly = { name: 'Lotlu İlaç', trackSerial: false, trackLot: true } as never;
r = validateSerialLotLine(lotOnly, { quantity: 10 }, [], 'OUT');
assert.equal(r.ok, false);
assert.equal(r.issues[0].code, 'LOT_REQUIRED');
r = validateSerialLotLine(lotOnly, { quantity: 10, lotNo: '  LOT-2026-A  ' }, [], 'OUT');
assert.equal(r.ok, true);
assert.equal(r.normalized.lotNo, 'LOT-2026-A', 'lot no trim edilir');

const serialOnly = { name: 'Seri Cihaz', trackSerial: true, trackLot: false } as never;
r = validateSerialLotLine(serialOnly, { quantity: 2 }, [], 'IN');
assert.equal(r.ok, false); assert.equal(r.issues[0].code, 'SERIAL_REQUIRED');
r = validateSerialLotLine(serialOnly, { quantity: 2, serialNumbers: ['A1'] }, [], 'IN');
assert.equal(r.ok, false); assert.equal(r.issues[0].code, 'SERIAL_COUNT_MISMATCH');
r = validateSerialLotLine(serialOnly, { quantity: 2, serialNumbers: ['A1', 'A1'] }, [], 'IN');
assert.equal(r.ok, false);
assert.ok(r.issues.some(i => i.code === 'SERIAL_DUPLICATE'), 'aynı seri iki kez → SERIAL_DUPLICATE');
r = validateSerialLotLine(serialOnly, { quantity: 2, serialNumbers: ['A1', 'A2'] }, ['A9'], 'IN');
assert.equal(r.ok, true);
assert.deepEqual(r.normalized.serialNumbers, ['A1', 'A2']);
// Giriş: stokta zaten olan seri → red
r = validateSerialLotLine(serialOnly, { quantity: 1, serialNumbers: ['A9'] }, ['A9'], 'IN');
assert.equal(r.ok, false); assert.equal(r.issues[0].code, 'SERIAL_DUPLICATE');
// Çıkış: stokta olmayan seri → red
r = validateSerialLotLine(serialOnly, { quantity: 1, serialNumbers: ['A1'] }, ['A9'], 'OUT');
assert.equal(r.ok, false); assert.equal(r.issues[0].code, 'SERIAL_NOT_IN_STOCK');
r = validateSerialLotLine(serialOnly, { quantity: 1, serialNumbers: ['A9'] }, ['A9'], 'OUT');
assert.equal(r.ok, true);
// Ondalıklı miktar seri takipli üründe red
r = validateSerialLotLine(serialOnly, { quantity: 1.5, serialNumbers: ['A1'] }, [], 'IN');
assert.equal(r.ok, false); assert.equal(r.issues[0].code, 'INVALID_QUANTITY');
// Hereden seri + lot birlikte
const both = { name: 'Seri+Lot', trackSerial: true, trackLot: true } as never;
r = validateSerialLotLine(both, { quantity: 2, serialNumbers: ['X1', 'X2'], lotNo: 'L-9' }, [], 'IN');
assert.equal(r.ok, true);
assert.equal(cleanSerialLotFields({ lotNo: ' L ', serialNumbers: ['a', 'a', '', 'b'], expiryDate: '2027-01-01' }).serialNumbers?.length, 2);

// ── 4-6. Ledger ve Rapor ─────────────────────────────────────────────────────
let seq = 0;
const mv = (o: Record<string, unknown>) => {
  seq += 1;
  return { id: `slmv-${seq}`, tenantId: A, productId: 'p-serial', productCode: 'PS', productName: 'Seri Cihaz', warehouseId: 'wh-1',
    documentNo: `D-${seq}`, documentType: 'INVOICE', movementType: 'PURCHASE', quantity: 1, direction: 'IN', unitPrice: 100, totalAmount: 100,
    date: '2026-03-01', userId: 'u', createdAt: `2026-03-01T00:00:${String(seq).padStart(2, '0')}Z`, ...o } as never;
};
const movements = [
  // Seri takipli ürün: 3 giriş (S1,S2,S3), 1 çıkış (S2 satıldı)
  mv({ id: 's-in-1', productId: 'p-serial', productCode: 'PS', productName: 'Seri Cihaz', serialNumbers: ['S1', 'S2', 'S3'], quantity: 3, unitPrice: 100, documentNo: 'ALI-1', date: '2026-03-01' }),
  mv({ id: 's-out-1', productId: 'p-serial', productCode: 'PS', productName: 'Seri Cihaz', serialNumbers: ['S2'], quantity: 1, direction: 'OUT', movementType: 'SALE', unitPrice: 150, documentNo: 'SAT-1', date: '2026-03-05' }),
  // Lot takipli ürün: 2 lota giriş, birinden çıkış
  mv({ id: 'l-in-1', productId: 'p-lot', productCode: 'PL', productName: 'Lotlu İlaç', lotNo: 'LOT-A', quantity: 10, expiryDate: '2026-03-10', productionDate: '2025-01-01', documentNo: 'ALI-2', date: '2026-03-01' }),
  mv({ id: 'l-in-2', productId: 'p-lot', productCode: 'PL', productName: 'Lotlu İlaç', lotNo: 'LOT-B', quantity: 20, expiryDate: '2027-06-30', documentNo: 'ALI-2', date: '2026-03-01' }),
  mv({ id: 'l-out-1', productId: 'p-lot', productCode: 'PL', productName: 'Lotlu İlaç', lotNo: 'LOT-A', quantity: 4, direction: 'OUT', movementType: 'SALE', documentNo: 'SAT-2', date: '2026-03-04' }),
  // Başka firma (B) verisi — A raporunda görünmemeli
  mv({ id: 'b-in', tenantId: B, productId: 'p-b', productCode: 'PB', productName: 'B Ürün', serialNumbers: ['B-SERI'], quantity: 1, documentNo: 'B-1' }),
  mv({ id: 'b-lot', tenantId: B, productId: 'p-b', productCode: 'PB', productName: 'B Ürün', lotNo: 'B-LOT', quantity: 5, documentNo: 'B-2' }),
];
const ledger = deriveSerialLotLedger(movements as never, A);
assert.deepEqual(availableSerialNumbers(ledger, 'p-serial').sort(), ['S1', 'S3'], 'S2 satıldı → stokta yalnız S1,S3');
const lotsA = ledger.lotsByProduct.get('p-lot')!;
const lotA = lotsA.find(l => l.lotNo === 'LOT-A')!;
assert.equal(lotA.inQuantity, 10); assert.equal(lotA.outQuantity, 4); assert.equal(lotA.balance, 6, 'LOT-A bakiye 10−4=6');
const lotB = lotsA.find(l => l.lotNo === 'LOT-B')!;
assert.equal(lotB.balance, 20);
assert.equal(lotB.expiryDate, '2027-06-30');
assert.equal(lotA.expiryDate, '2026-03-10');
assert.equal(lotA.productionDate, '2025-01-01');

// Rapor için hareketler storage'a yazılır (rapor storage.getState()'ten okur).
storage.update(db => { db.stockMovements = movements as never; });
// Rapor (bugün 2026-03-03: LOT-A 10 Mart'ta dolacak → SOON; LOT-B 2027 → normal)
const report = buildSerialLotReport(storage.getState(), A, { today: '2026-03-03' });
assert.equal(report.lotRows.length, 2);
const rA = report.lotRows.find(x => x.lotNo === 'LOT-A')!;
assert.equal(rA.balance, 6);
assert.equal(rA.expiringSoon, true, 'LOT-A 30 gün içinde dolacak');
assert.equal(rA.expired, undefined);
assert.equal(report.lotRows.find(x => x.lotNo === 'LOT-B')!.expiringSoon, undefined);
assert.deepEqual(report.serialRows.map(s => s.serial).sort(), ['S1', 'S3']);
assert.ok(report.serialRows.every(s => s.serial !== 'S2'), 'satılan seri stokta görünmez');
assert.equal(report.totals.lotCount, 2);
assert.equal(report.totals.lotBalance, 26);
assert.equal(report.totals.serialInStock, 2);
// expired filtresi: bugün 2026-03-15 → LOT-A süresi geçti
const expired = buildSerialLotReport(storage.getState(), A, { today: '2026-03-15', expiry: 'EXPIRED' });
assert.deepEqual(expired.lotRows.map(x => x.lotNo), ['LOT-A']);
assert.equal(expired.totals.expiredLots, 1);
// search filtresi
const searched = buildSerialLotReport(storage.getState(), A, { today: '2026-03-03', search: 'lot-b' });
assert.deepEqual(searched.lotRows.map(x => x.lotNo), ['LOT-B']);
assert.equal(searched.serialRows.length, 0);
const searchedSerial = buildSerialLotReport(storage.getState(), A, { today: '2026-03-03', serial: 's3' });
assert.deepEqual(searchedSerial.serialRows.map(x => x.serial), ['S3']);
// Tenant izolasyonu (saf)
const reportB = buildSerialLotReport(storage.getState(), B, { today: '2026-03-03' });
assert.ok(reportB.lotRows.every(x => x.productCode !== 'PL') && reportB.serialRows.every(x => x.productCode !== 'PS'), 'B, A verisini görmez');
assert.ok(reportB.lotRows.some(x => x.lotNo === 'B-LOT'));

// ── 7. HTTP ─────────────────────────────────────────────────────────────────
storage.update(db => {
  db.tenants = [A, B].map(id => ({ ...db.tenants[0], id, name: id, status: 'ACTIVE', isArchived: false }));
  db.products = [
    { id: 'p-serial', tenantId: A, code: 'PS', name: 'Seri Cihaz', unit: 'Adet', purchasePrice: 100, salePrice: 150, vatRate: 20, currentStock: 2, criticalStock: 1, warehouseId: 'wh-1', active: true, trackSerial: true, trackLot: false, createdAt: '2026-01-01', updatedAt: '2026-01-01' } as never,
    { id: 'p-lot', tenantId: A, code: 'PL', name: 'Lotlu İlaç', unit: 'Kutu', purchasePrice: 50, salePrice: 80, vatRate: 10, currentStock: 26, criticalStock: 5, warehouseId: 'wh-1', active: true, trackSerial: false, trackLot: true, createdAt: '2026-01-01', updatedAt: '2026-01-01' } as never,
  ];
  db.stockMovements = movements as never;
  db.warehouses = [{ id: 'wh-1', tenantId: A, name: 'Merkez', code: 'WH1', isDefault: true } as never];
  db.customers = [{ id: 'c-1', tenantId: A, code: 'C1', title: 'Müşteri 1', type: 'CUSTOMER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: '2026-01-01', updatedAt: '2026-01-01' } as never];
  db.users = [
    { id: 'sl-admin', username: 'sl-admin', fullName: 'SL Admin', email: 'a@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: '2026-01-01' },
    { id: 'sl-rapor', username: 'sl-rapor', fullName: 'SL Rapor', email: 'r@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: 'x', createdAt: '2026-01-01' },
    { id: 'sl-beta', username: 'sl-beta', fullName: 'SL Beta', email: 'b@x.test', role: 'SUPER_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: 'x', createdAt: '2026-01-01' },
  ] as never;
  db.tenantUsers = [];
  migrateMemberships(db);
});
const app = express();
app.use(express.json());
app.use('/api/v1/products', v1ProductsRouter);
const server = app.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const tok = (id: string, t: string) => jwt.sign({ userId: id, tenantId: t }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const adminTok = tok('sl-admin', A), raporTok = tok('sl-rapor', A), betaTok = tok('sl-beta', B);
try {
  assert.equal((await fetch(`${origin}/api/v1/products/serial-lot-report`)).status, 401, 'token yok → 401');
  let res = await fetch(`${origin}/api/v1/products/serial-lot-report?today=2026-03-03`, { headers: { Authorization: `Bearer ${adminTok}` } });
  assert.equal(res.status, 200);
  let body = await res.json();
  assert.equal(body.success, true);
  assert.equal(body.lotRows.length, 2);
  assert.equal(body.serialRows.length, 2);
  // RAPOR rolü de okur (products.view)
  res = await fetch(`${origin}/api/v1/products/serial-lot-report?today=2026-03-03`, { headers: { Authorization: `Bearer ${raporTok}` } });
  assert.equal(res.status, 200);
  // Geçersiz expiry → 400
  res = await fetch(`${origin}/api/v1/products/serial-lot-report?expiry=WRONG`, { headers: { Authorization: `Bearer ${adminTok}` } });
  assert.equal(res.status, 400);
  res = await fetch(`${origin}/api/v1/products/serial-lot-report?today=03-03-2026`, { headers: { Authorization: `Bearer ${adminTok}` } });
  assert.equal(res.status, 400);
  // Tenant izolasyonu (HTTP): B, A'nın lotunu görmez
  res = await fetch(`${origin}/api/v1/products/serial-lot-report?today=2026-03-03`, { headers: { Authorization: `Bearer ${betaTok}` } });
  body = await res.json();
  assert.ok(body.lotRows.every((x: { lotNo: string }) => x.lotNo !== 'LOT-A' && x.lotNo !== 'LOT-B'), 'B, A lotlarını göremez');
  assert.ok(body.serialRows.every((x: { productCode: string }) => x.productCode !== 'PS'));
  // Uçtan uca: seri takipli ürün faturası seri zorunlu (servis doğrulaması) — createInvoiceCore
  const { DocumentConversionService } = await import('../services/documentConversionService');
  await assert.rejects(
    () => DocumentConversionService.createInvoice({
      tenantId: A, type: 'SALES', customerId: 'c-1', warehouseId: 'wh-1', userId: 'sl-admin',
      items: [{ productId: 'p-serial', quantity: 1, unitPrice: 150 }],
    } as never),
    /seri numarası|Seri numarası/i,
    'seri takipli ürün satışında seri no olmadan fatura kesilemez',
  );
  console.log('Serial/lot service: policy validation, serial uniqueness/stock checks, lot balances, report filters, tenant isolation and HTTP authz PASS.');
} finally {
  await new Promise<void>(resolve => server.close(() => resolve()));
}
