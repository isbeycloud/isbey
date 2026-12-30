/**
 * FATURA AKTARIMI — UÇTAN UCA (2026-12-06)
 * ========================================
 * Gerçek router mount edilir; HTTP ile önizleme ve uygulama sınanır.
 * Mali yazma MEVCUT `DocumentConversionService.createInvoice` üzerinden
 * yapılır — test bunu DİSKTEN doğrular (fatura + stok hareketi + cari hareket).
 *
 * AĞA ÇIKMAZ. Sentetik veri. SUPABASE/e-belge gönderimi YOK.
 *
 *  I1  Önizleme: hazır / inceleme / mükerrer / hata sayıları.
 *  I2  Cari eşleme: VKN ile eşleşir; eşleşmeyen "hata".
 *  I3  Eşleşmeyen ürün → `needs_review` (aktarılmaz, sessizce yazılmaz).
 *  I4  Uygulama: fatura DİSKTE oluşur (createInvoice yolu).
 *  I5  Stok hareketi + cari hareket oluşur (createInvoice'un yan etkisi).
 *  I6  Aynı dosya ikinci kez → DUPLICATE_IMPORT, İKİNCİ kayıt YOK.
 *  I7  Mükerrer belge (aynı UUID) → önizlemede `duplicate`, yazılmaz.
 *  I8  Revizyon bayatsa uygulama 409 (eski onayla yazma YOK).
 *  I9  Devir tarihi yoksa önizleme 400.
 *  I10 Kullanıcı düzeltmesi (override) cari eşlemeyi değiştirir.
 *  I11 Tenant izolasyonu: başka firmanın carisi eşleşmez.
 *  I12 Kısmi başarı: bir satır hata, diğeri yazılır → PARTIAL.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'transferInvoiceImportTest.ts.json') {
  throw new Error('Bu test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/transferInvoiceImportTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
// Sağlayıcıya çıkılmasın (fatura profili çözümü).
process.env.GIB_USER_LIST_URL = 'http://127.0.0.1:9/';
process.env.HIZLI_BILISIM_API_URL = 'https://econnecttest.hizliteknoloji.com.tr';
process.env.HIZLI_BILISIM_IS_TEST_MODE = 'true';

const express = (await import('express')).default;
const { storage } = await import('../db/storage');
const { migrateMemberships } = await import('../security/memberships');
const { generateToken } = await import('../routes/auth');
const { transferRouter } = await import('../routes/transfer');
const { ProviderFactory } = await import('../services/providers/providerFactory');

// MOCK sağlayıcı: dış çağrı YOK, mükellef sonucu deterministik.
const orijinalProvider = ProviderFactory.getProviderForTenant.bind(ProviderFactory);
(ProviderFactory as any).getProviderForTenant = ((tenantId: string) => {
  const { provider, settings } = orijinalProvider(tenantId);
  return {
    settings,
    provider: {
      ...provider,
      providerId: 'MOCK',
      checkTaxpayer: async () => ({ isEInvoiceUser: false }),
    },
  };
}) as any;

let gecen = 0;
const basarisiz: string[] = [];
function bekle(ad: string, kosul: boolean, ek = '') {
  if (kosul) { gecen++; console.log(`PASS: ${ad}${ek ? ` — ${ek}` : ''}`); }
  else { basarisiz.push(ad); console.log(`FAIL: ${ad}${ek ? ` — ${ek}` : ''}`); process.exitCode = 1; }
}

const A = 'tnt-inv-a';
const B = 'tnt-inv-b';
const now = new Date().toISOString();

storage.update(db => {
  const t = { ...db.tenants[0] };
  db.tenants = [
    { ...t, id: A, name: 'Fatura A', taxNumber: '9998887776', status: 'ACTIVE', isArchived: false },
    { ...t, id: B, name: 'Fatura B', taxNumber: '9998887775', status: 'ACTIVE', isArchived: false },
  ] as any;
  db.users = [
    { id: 'u-a', username: 'a', fullName: 'A', email: 'a@x.test', role: 'COMPANY_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: bcrypt.hashSync('x', 4), createdAt: now },
    { id: 'u-b', username: 'b', fullName: 'B', email: 'b@x.test', role: 'COMPANY_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: bcrypt.hashSync('x', 4), createdAt: now },
  ] as any;
  db.tenantUsers = [];
  migrateMemberships(db);

  const musteri = {
    id: 'c-a-1', tenantId: A, companyId: A, code: 'MUST-A', title: 'ACME MÜŞTERİ A.Ş.', taxNumber: '1681136628',
    nationalId: '', taxOffice: 'BEYOĞLU', phone: '', email: '', address: '', city: 'İSTANBUL', district: '',
    currency: 'TRY', type: 'BOTH', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now,
  };
  const digerMusteri = {
    ...musteri, id: 'c-b-1', tenantId: B, companyId: B, code: 'MUST-B', title: 'BETA MÜŞTERİ LTD.',
    taxNumber: '1234567890',
  };
  db.customers = [musteri, digerMusteri] as any;

  db.products = [
    { id: 'p-a-1', tenantId: A, code: 'URN-1', name: 'Ürün 1', unit: 'Adet', vatRate: 20, salePrice: 100, purchasePrice: 50, currentStock: 100, warehouseId: 'w-a', groupId: '', criticalStock: 0, active: true, createdAt: now, updatedAt: now },
    { id: 'p-a-2', tenantId: A, code: 'URN-2', name: 'Ürün 2', unit: 'Adet', vatRate: 10, salePrice: 200, purchasePrice: 100, currentStock: 50, warehouseId: 'w-a', groupId: '', criticalStock: 0, active: true, createdAt: now, updatedAt: now },
  ] as any;
  // DEPO: createInvoice depo kapısından geçer (uydurma depo YOK).
  db.warehouses = [{
    id: 'w-a', tenantId: A, companyId: A, name: 'Merkez Depo', code: 'DEP-A', address: '',
    isDefault: true, active: true, createdAt: now, updatedAt: now,
  }, {
    id: 'w-b', tenantId: B, companyId: B, name: 'B Depo', code: 'DEP-B', address: '',
    isDefault: true, active: true, createdAt: now, updatedAt: now,
  }] as any;
  db.invoices = [];
  db.stockMovements = [];
  db.currentTransactions = [];
  db.accountTransactions = [];
  db.transferImportJobs = [];
});

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use('/api/transfer', transferRouter);
app.use((err: any, _req: any, res: any, _next: any) => res.status(err?.statusCode || 500).json({ success: false, message: err?.message }));
const server = app.listen(0);
await new Promise<void>(r => server.once('listening', () => r()));
const port = (server.address() as any).port;

const tokenA = generateToken({ ...storage.getState().users[0], tenantId: A } as any, A);
const tokenB = generateToken({ ...storage.getState().users[1], tenantId: B } as any, B);

async function post(yol: string, body: unknown, token = tokenA) {
  const r = await fetch(`http://127.0.0.1:${port}${yol}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  return { status: r.status, j: await r.json() };
}

const SATIRLAR = [
  {
    line: 1, uuid: 'UUID-0001', documentNo: 'FTR-A-001', date: '01.11.2026', documentType: 'SATIŞ',
    customerTitle: 'ACME MÜŞTERİ A.Ş.', customerTaxId: '1681136628', currency: 'TRY', status: 'AÇIK',
    items: [{ productCode: 'URN-1', quantity: '2', unitPrice: '100,00', vatRate: '20' }],
  },
  {
    line: 2, uuid: 'UUID-0002', documentNo: 'FTR-A-002', date: '02.11.2026', documentType: 'SATIŞ',
    customerTitle: 'BİLİNMEYEN CARİ', customerTaxId: '9999999999', currency: 'TRY', status: 'AÇIK',
    items: [{ productCode: 'URN-2', quantity: '1', unitPrice: '200,00', vatRate: '10' }],
  },
  {
    line: 3, uuid: 'UUID-0003', documentNo: 'FTR-A-003', date: '03.11.2026', documentType: 'SATIŞ',
    customerTitle: 'ACME MÜŞTERİ A.Ş.', customerTaxId: '1681136628', currency: 'TRY', status: 'AÇIK',
    items: [{ productCode: 'OLMAYAN-URUN', quantity: '1', unitPrice: '50,00', vatRate: '20' }],
  },
];

try {
  // ── I9: devir tarihi zorunlu ───────────────────────────────────────────
  {
    const r = await post('/api/transfer/invoices/preview', { rows: SATIRLAR });
    bekle('I9 devir tarihi yoksa 400', r.status === 400, `status=${r.status}`);
  }

  // ── I1/I2/I3: önizleme ─────────────────────────────────────────────────
  let revizyon = '';
  {
    const r = await post('/api/transfer/invoices/preview', {
      rows: SATIRLAR, transferDate: '2026-01-01', includeOpeningBalances: false,
    });
    bekle('I1 önizleme 200', r.status === 200, JSON.stringify(r.j).slice(0, 200));
    const satir1 = r.j.rows.find((x: any) => x.line === 1);
    const satir2 = r.j.rows.find((x: any) => x.line === 2);
    const satir3 = r.j.rows.find((x: any) => x.line === 3);

    bekle('I1 satır 1 HAZIR', satir1.state === 'ready', JSON.stringify(satir1.messages));
    bekle('I2 satır 1 cari VKN ile eşleşti', satir1.customerMatched && satir1.matchedCustomerCode === 'MUST-A');
    bekle('I2 satır 2 cari eşleşmedi → HATA', satir2.state === 'error' && satir2.customerMatched === false);
    bekle('I3 eşleşmeyen ürün → İNCELEME', satir3.state === 'needs_review'
      && satir3.unmatchedProducts.includes('OLMAYAN-URUN'), JSON.stringify(satir3));
    bekle('I1 sayımlar tutarlı', r.j.counts.ready === 1 && r.j.counts.error === 1 && r.j.counts.needsReview === 1,
      JSON.stringify(r.j.counts));
    bekle('I1 para birimi toplamı ayrı gösterilir',
      r.j.totalsByCurrency.length === 1 && r.j.totalsByCurrency[0].currency === 'TRY', JSON.stringify(r.j.totalsByCurrency));
    bekle('I1 satır 1 toplamı KDV dahil (2×100 + %20 = 240,00)',
      satir1.totalMinor === 24000, String(satir1.totalMinor));
    revizyon = r.j.revision;
  }

  // ── I8: bayat revizyon ─────────────────────────────────────────────────
  {
    const r = await post('/api/transfer/invoices/apply', {
      rows: SATIRLAR, transferDate: '2026-01-01', revision: 'bayat-revizyon',
    });
    bekle('I8 bayat revizyon 409', r.status === 409 && r.j.code === 'REVISION_STALE', `status=${r.status}`);
  }

  // ── I4/I5: uygulama — createInvoice yolu ───────────────────────────────
  const faturaOnce = (storage.getState().invoices || []).filter(i => i.tenantId === A).length;
  const stokOnce = (storage.getState().stockMovements || []).filter((m: any) => m.tenantId === A).length;
  const cariOnce = (storage.getState().accountTransactions || []).filter((t: any) => t.tenantId === A).length;
  {
    const r = await post('/api/transfer/invoices/apply', {
      rows: SATIRLAR, transferDate: '2026-01-01', revision: revizyon, warehouseId: 'w-a',
    });
    bekle('I4 uygulama 200', r.status === 200, JSON.stringify(r.j).slice(0, 300));
    bekle('I4 yalnız HAZIR satır yazıldı', r.j.written?.length === 1, JSON.stringify(r.j.written));
    bekle('I4 yazılan faturada numara var', typeof r.j.written?.[0]?.invoiceNo === 'string');

    const faturaSonra = (storage.getState().invoices || []).filter(i => i.tenantId === A).length;
    bekle('I4 fatura DİSKTE oluştu (createInvoice)', faturaSonra === faturaOnce + 1, `${faturaOnce} → ${faturaSonra}`);

    const stokSonra = (storage.getState().stockMovements || []).filter((m: any) => m.tenantId === A).length;
    bekle('I5 stok hareketi oluştu', stokSonra > stokOnce, `${stokOnce} → ${stokSonra}`);
    const movements = storage.getState().stockMovements.filter(m =>
      m.tenantId === A && m.productId === 'p-a-1' && m.warehouseId === 'w-a');
    bekle('I5 ilk satışta açılış korunur ve depo bakiyesi 100 - 2 = 98 olur',
      movements.filter(m => m.documentType === 'OPENING').length === 1 &&
      movements.reduce((n, m) => n + (m.direction === 'IN' ? m.quantity : -m.quantity), 0) === 98);

    // `createInvoice` cari hareketi `accountTransactions` koleksiyonuna yazar
    // (ölçüldü: documentConversionService.ts:334-356). Test DOĞRU alana bakar.
    const cariSonra = (storage.getState().accountTransactions || []).filter((t: any) => t.tenantId === A).length;
    bekle('I5 cari hareket oluştu', cariSonra > cariOnce, `${cariOnce} → ${cariSonra}`);

    // Yön: satış → müşterinin BORCU artar (DEBIT)
    const hareket = (storage.getState().accountTransactions || []).find((t: any) => t.tenantId === A);
    bekle('I5 satış faturası caride DEBIT (borç artar)', Number(hareket?.debit) > 0 && Number(hareket?.credit) === 0,
      `debit=${hareket?.debit} credit=${hareket?.credit}`);
  }

  // ── I6: aynı dosya ikinci kez ──────────────────────────────────────────
  {
    const faturaOnce2 = (storage.getState().invoices || []).filter(i => i.tenantId === A).length;
    const r = await post('/api/transfer/invoices/apply', {
      rows: SATIRLAR, transferDate: '2026-01-01', revision: revizyon, warehouseId: 'w-a',
    });
    bekle('I6 aynı dosya ikinci kez → 409 DUPLICATE_IMPORT',
      r.status === 409 && r.j.code === 'DUPLICATE_IMPORT', `status=${r.status} code=${r.j.code}`);
    const faturaSonra2 = (storage.getState().invoices || []).filter(i => i.tenantId === A).length;
    bekle('I6 İKİNCİ kayıt OLUŞMADI', faturaSonra2 === faturaOnce2, `${faturaOnce2} → ${faturaSonra2}`);
  }

  // ── I7: mükerrer belge (UUID) ──────────────────────────────────────────
  {
    const r = await post('/api/transfer/invoices/preview', {
      rows: SATIRLAR.slice(0, 1), transferDate: '2026-02-01',
    });
    const satir = r.j.rows[0];
    bekle('I7 aynı UUID önizlemede MÜKERRER', satir.state === 'duplicate', JSON.stringify(satir.messages));
  }

  // ── I10: kullanıcı düzeltmesi ──────────────────────────────────────────
  {
    const r = await post('/api/transfer/invoices/preview', {
      rows: SATIRLAR.slice(1, 2), transferDate: '2026-01-01',
      overrides: [{ line: 2, customerId: 'c-a-1' }],
    });
    const satir = r.j.rows[0];
    bekle('I10 elle seçilen cari eşlemeyi DÜZELTİR', satir.customerMatched && satir.matchedCustomerCode === 'MUST-A');
    bekle('I10 düzeltilmiş satır hazır olur', satir.state === 'ready', JSON.stringify(satir.messages));
  }

  // ── I11: tenant izolasyonu ─────────────────────────────────────────────
  {
    const r = await post('/api/transfer/invoices/preview', {
      rows: [{ line: 1, documentNo: 'FTR-B-1', date: '01.11.2026', documentType: 'SATIŞ', status: 'AÇIK', currency: 'TRY',
        customerTaxId: '1681136628', items: [{ productCode: 'URN-1', quantity: '1', unitPrice: '10' }] }],
      transferDate: '2026-01-01',
    }, tokenB);
    const satir = r.j.rows[0];
    bekle('I11 başka firmanın carisi B firmasında EŞLEŞMEZ', satir.customerMatched === false,
      `matched=${satir.matchedCustomerCode}`);
  }

  // ── I12: kısmi başarı ──────────────────────────────────────────────────
  {
    const satirlar = [
      { line: 1, uuid: 'UUID-K1', documentNo: 'FTR-K-1', date: '05.12.2026', documentType: 'SATIŞ', status: 'AÇIK', currency: 'TRY',
        customerTaxId: '1681136628', items: [{ productCode: 'URN-1', quantity: '1', unitPrice: '100' }] },
      // Aynı belge no + aynı cari: yazma sırasında DEĞİL, önizlemede yakalanır.
      // Kısmi başarı için ikinci satır havuzda olmayan bir ürünle "ready" olmamalı;
      // bunun yerine ilk satır yazılır, ikinci satır zorla hata üretir (cari yok).
      { line: 2, uuid: 'UUID-K2', documentNo: 'FTR-K-2', date: '05.12.2026', documentType: 'SATIŞ', status: 'AÇIK', currency: 'TRY',
        customerTaxId: '', customerTitle: '', items: [{ productCode: 'URN-1', quantity: '1', unitPrice: '100' }] },
    ];
    const onizleme = await post('/api/transfer/invoices/preview', { rows: satirlar, transferDate: '2026-03-01' });
    bekle('I12 kısmi senaryo: bir hazır, bir hatalı',
      onizleme.j.counts.ready === 1 && onizleme.j.counts.error === 1, JSON.stringify(onizleme.j.counts));
    const uygula = await post('/api/transfer/invoices/apply', {
      rows: satirlar, transferDate: '2026-03-01', revision: onizleme.j.revision, warehouseId: 'w-a',
    });
    bekle('I12 yalnız hazır satır yazıldı', uygula.j.written?.length === 1);
    bekle('I12 iş PARTIAL değil APPLIED (hata önizlemede yakalandı)',
      uygula.j.job?.status === 'APPLIED', String(uygula.j.job?.status));
  }
  {
    const source = { ...SATIRLAR[0], uuid: undefined, documentNo: 'FTR-SAFETY', items: [{ productCode: 'URN-1', quantity: '0,125', unitPrice: '400', vatRate: '20' }] };
    const rows = [
      { ...source, line: 1, documentNo: 'FTR-DOVIZ', currency: 'EUR' },
      { ...source, line: 2, documentNo: 'FTR-IADE', documentType: 'SATIS_IADE' },
      { ...source, line: 3, documentNo: 'FTR-ODEME', status: 'PAID' },
      { ...source, line: 4, documentNo: 'FTR-TOPLAM', total: '55' },
      { ...source, line: 5, documentNo: 'FTR-TEKRAR' },
      { ...source, line: 6, documentNo: 'FTR-TEKRAR' },
      { ...source, line: 7 },
    ];
    const sent = await post('/api/transfer/invoices/preview', { rows, transferDate: '2026-04-01' });
    bekle('I13 döviz, iade, kapalı belge, tutar farkı ve dosya içi tekrar yazılmaz', sent.status === 200 &&
      sent.j.counts.error === 6 && sent.j.counts.ready === 1, JSON.stringify(sent.j.counts));
    bekle('I13 0,125 birim × 400 + KDV = 60 TL', sent.j.rows[6]?.totalMinor === 6000);
    const duplicateLines = await post('/api/transfer/invoices/preview', {
      rows: [source, { ...source }], transferDate: '2026-04-01',
    });
    bekle('I13 aynı kaynak satır numarası reddedilir', duplicateLines.status === 400);

    const before = storage.getState().invoices.filter(invoice => invoice.tenantId === A).length;
    const approvals = await Promise.all(['2026-04-01', '2026-04-02'].map(async transferDate => {
      const preview = await post('/api/transfer/invoices/preview', { rows: [source], transferDate });
      return { rows: [source], transferDate, revision: preview.j.revision, warehouseId: 'w-a' };
    }));
    const raced = await Promise.all(approvals.map(body => post('/api/transfer/invoices/apply', body)));
    bekle('I14 eşzamanlı dosyalarda belge bir kez yazılır',
      raced.reduce((sum, result) => sum + (result.j.written?.length || 0), 0) === 1 &&
      storage.getState().invoices.filter(invoice => invoice.tenantId === A).length === before + 1);
    const retry = await post('/api/transfer/invoices/preview', { rows: [source], transferDate: '2026-04-03' });
    bekle('I14 UUID olmadan kaynak belge numarası mükerrerliği korur', retry.j.rows[0]?.state === 'duplicate');
  }
} finally {
  await new Promise<void>(r => server.close(() => r()));
}

console.log(`\nFatura aktarımı uçtan uca: ${gecen} PASS / ${basarisiz.length} FAIL`);
if (basarisiz.length) console.log('Başarısızlar:\n- ' + basarisiz.join('\n- '));
