/**
 * FATURA AKTARIMI — EŞZAMANLI GÖNDERİM TEK KAYIT (2026-12-07)
 * ==========================================================
 * İDDİA (kullanıcı, canlı notu): "Aynı kaynak belge eşzamanlı gönderilse bile
 * YALNIZCA BİR KEZ kaydedilir."
 *
 * Bu iddia bugüne kadar ÖLÇÜLMEMİŞTİ. Sıralı iki istek testi (I6) eşzamanlılığı
 * KANITLAMAZ: iki istek aynı anda geldiğinde ikisi de "dosya yok" görüp iki
 * fatura yazabilir. Bu dosya tam olarak onu ölçer.
 *
 *  C1  Aynı dosya + aynı devir tarihi ile EŞZAMANLI 2 istek → TEK fatura.
 *  C2  Kaybeden istek açık hata alır (409), sessiz başarı YOK.
 *  C3  Aynı UUID, FARKLI dosya hash'i, EŞZAMANLI → TEK fatura (belge kimliği
 *      dosya kimliğinden bağımsız korur).
 *  C4  Aynı satır anahtarı eşzamanlı markRow → çift WRITTEN olmaz.
 *  C5  Stok/cari hareketi de TEK kez yazılır (mali yan etki iki kez doğmaz).
 *
 * AĞA ÇIKMAZ; sentetik veri; e-belge GÖNDERİLMEZ.
 */
import crypto from 'node:crypto';
import path from 'node:path';
import bcrypt from 'bcryptjs';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'transferInvoiceConcurrencyTest.ts.json') {
  throw new Error('Bu test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/transferInvoiceConcurrencyTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
process.env.GIB_USER_LIST_URL = 'http://127.0.0.1:9/';
process.env.HIZLI_BILISIM_API_URL = 'https://econnecttest.hizliteknoloji.com.tr';
process.env.HIZLI_BILISIM_IS_TEST_MODE = 'true';

const express = (await import('express')).default;
const { storage } = await import('../db/storage');
const { migrateMemberships } = await import('../security/memberships');
const { generateToken } = await import('../routes/auth');
const { transferRouter } = await import('../routes/transfer');
const { ProviderFactory } = await import('../services/providers/providerFactory');
const { markRow, createPreviewJob, approveJob } = await import('../services/transfer/importJob');

const orijinalProvider = ProviderFactory.getProviderForTenant.bind(ProviderFactory);
(ProviderFactory as any).getProviderForTenant = ((tenantId: string) => {
  const { provider, settings } = orijinalProvider(tenantId);
  return { settings, provider: { ...provider, providerId: 'MOCK', checkTaxpayer: async () => ({ isEInvoiceUser: false }) } };
}) as any;

let gecen = 0;
const basarisiz: string[] = [];
function bekle(ad: string, kosul: boolean, ek = '') {
  if (kosul) { gecen++; console.log(`PASS: ${ad}${ek ? ` — ${ek}` : ''}`); }
  else { basarisiz.push(ad); console.log(`FAIL: ${ad}${ek ? ` — ${ek}` : ''}`); process.exitCode = 1; }
}

const A = 'tnt-cc-a';
const now = new Date().toISOString();
storage.update(db => {
  const t = { ...db.tenants[0] };
  db.tenants = [{ ...t, id: A, name: 'Concurrency A', taxNumber: '9998887776', status: 'ACTIVE', isArchived: false }] as any;
  db.users = [{
    id: 'u-cc', username: 'cc', fullName: 'CC', email: 'cc@x.test', role: 'COMPANY_ADMIN',
    active: true, companyId: A, allowedCompanyIds: [A], passwordHash: bcrypt.hashSync('x', 4), createdAt: now,
  }] as any;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.customers = [{
    id: 'c-cc', tenantId: A, companyId: A, code: 'MUST-CC', title: 'CONCURRENCY MÜŞTERİ A.Ş.',
    taxNumber: '1681136628', nationalId: '', taxOffice: '', phone: '', email: '', address: '',
    city: 'İSTANBUL', district: '', currency: 'TRY', type: 'BOTH', balance: 0, totalDebit: 0,
    totalCredit: 0, active: true, createdAt: now, updatedAt: now,
  }] as any;
  db.products = [{
    id: 'p-cc', tenantId: A, code: 'URN-CC', name: 'Ürün CC', unit: 'Adet', vatRate: 20,
    salePrice: 100, purchasePrice: 50, currentStock: 100, warehouseId: 'w-cc', groupId: '',
    criticalStock: 0, active: true, createdAt: now, updatedAt: now,
  }] as any;
  db.warehouses = [{
    id: 'w-cc', tenantId: A, companyId: A, name: 'Depo CC', code: 'DEP-CC', address: '',
    isDefault: true, active: true, createdAt: now, updatedAt: now,
  }] as any;
  db.invoices = [];
  db.stockMovements = [];
  db.accountTransactions = [];
  db.transferImportJobs = [];
});

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use('/api/transfer', transferRouter);
const server = app.listen(0);
await new Promise<void>(r => server.once('listening', () => r()));
const port = (server.address() as any).port;
const token = generateToken({ ...storage.getState().users[0], tenantId: A } as any, A);

async function post(yol: string, body: unknown) {
  const r = await fetch(`http://127.0.0.1:${port}${yol}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const metin = await r.text();
  let j: any = null; try { j = JSON.parse(metin); } catch { /* boş */ }
  return { status: r.status, j };
}

const satirlar = (uuid: string, no: string) => [{
  line: 1, uuid, documentNo: no, date: '01.12.2026', documentType: 'SATIŞ', currency: 'TRY', status: 'AÇIK',
  customerTitle: 'CONCURRENCY MÜŞTERİ A.Ş.', customerTaxId: '1681136628',
  items: [{ productCode: 'URN-CC', quantity: '1', unitPrice: '100', vatRate: '20' }],
}];

const faturaSayisi = () => (storage.getState().invoices || []).filter(i => i.tenantId === A).length;
const stokSayisi = () => (storage.getState().stockMovements || []).filter((m: any) => m.tenantId === A).length;
const cariSayisi = () => (storage.getState().accountTransactions || []).filter((t: any) => t.tenantId === A).length;
const aktarilan = () => (storage.getState().invoices || []).filter(i => i.tenantId === A && String(i.notes || '').includes('Aktarım'));

try {
  // ── C1/C2/C5: AYNI DOSYA, EŞZAMANLI İKİ İSTEK ──────────────────────────
  {
    const rows = satirlar('CC-UUID-1', 'CC-FTR-1');
    const onizleme = await post('/api/transfer/invoices/preview', { rows, transferDate: '2026-01-01' });
    bekle('C0 önizleme hazır', onizleme.status === 200 && onizleme.j.counts.ready === 1,
      JSON.stringify(onizleme.j?.counts));
    const revizyon = onizleme.j.revision;

    const once = { fatura: faturaSayisi(), stok: stokSayisi(), cari: cariSayisi() };
    // İKİ İSTEK AYNI ANDA — Promise.all ile eşzamanlı.
    const [r1, r2] = await Promise.all([
      post('/api/transfer/invoices/apply', { rows, transferDate: '2026-01-01', revision: revizyon, warehouseId: 'w-cc' }),
      post('/api/transfer/invoices/apply', { rows, transferDate: '2026-01-01', revision: revizyon, warehouseId: 'w-cc' }),
    ]);

    const sonra = { fatura: faturaSayisi(), stok: stokSayisi(), cari: cariSayisi() };
    console.log(`  eşzamanlı yanıtlar: ${r1.status} / ${r2.status}`);

    bekle('C1 EŞZAMANLI iki istek → TEK fatura',
      sonra.fatura - once.fatura === 1, `fatura ${once.fatura} → ${sonra.fatura}`);
    const movements = storage.getState().stockMovements.filter(m =>
      m.tenantId === A && m.productId === 'p-cc' && m.warehouseId === 'w-cc');
    bekle('C5 açılış ve satış hareketi birer kez yazılır',
      sonra.stok - once.stok === 2 &&
      movements.filter(m => m.documentType === 'OPENING' && m.direction === 'IN' && m.quantity === 100).length === 1 &&
      movements.filter(m => m.documentType === 'INVOICE' && m.direction === 'OUT' && m.quantity === 1).length === 1,
      `stok ${once.stok} → ${sonra.stok}`);
    bekle('C5 cari hareket TEK kez',
      sonra.cari - once.cari === 1, `cari ${once.cari} → ${sonra.cari}`);

    // C2: en az biri başarılı, diğeri AÇIK hata (sessiz çift yazma yok).
    const durumlar = [r1.status, r2.status].sort((x, y) => x - y);
    bekle('C2 bir istek başarılı (200), diğeri AÇIK hata (4xx)',
      durumlar[0] === 200 && durumlar[1] >= 400, `durumlar=${durumlar.join(',')}`);

    const hatali = [r1, r2].find(r => r.status >= 400);
    bekle('C2 hata kodu anlamlı (DUPLICATE_IMPORT / REVISION_STALE / ALREADY_APPLIED)',
      ['DUPLICATE_IMPORT', 'REVISION_STALE', 'ALREADY_APPLIED'].includes(hatali?.j?.code),
      String(hatali?.j?.code));
    bekle('C2 hata mesajı kullanıcıya açıklama verir',
      typeof hatali?.j?.message === 'string' && hatali.j.message.length > 10, String(hatali?.j?.message));
  }

  // ── C3: AYNI UUID, FARKLI DOSYA HASH'İ, EŞZAMANLI ──────────────────────
  {
    const uuid = 'CC-UUID-2';
    const rowsA = satirlar(uuid, 'CC-FTR-2');
    const rowsB = satirlar(uuid, 'CC-FTR-2'); // aynı belge, ayrı gönderim

    const o1 = await post('/api/transfer/invoices/preview', { rows: rowsA, transferDate: '2026-02-01' });
    const o2 = await post('/api/transfer/invoices/preview', { rows: rowsB, transferDate: '2026-02-01' });
    bekle('C3 iki ayrı önizleme de hazır',
      o1.j?.counts?.ready === 1 && o2.j?.counts?.ready === 1);

    const once = faturaSayisi();
    const [r1, r2] = await Promise.all([
      post('/api/transfer/invoices/apply', {
        rows: rowsA, transferDate: '2026-02-01', revision: o1.j.revision,
        warehouseId: 'w-cc', fileHash: 'a'.repeat(64),
      }),
      post('/api/transfer/invoices/apply', {
        rows: rowsB, transferDate: '2026-02-01', revision: o2.j.revision,
        warehouseId: 'w-cc', fileHash: 'b'.repeat(64), // FARKLI dosya kimliği
      }),
    ]);
    const sonra = faturaSayisi();
    console.log(`  farklı hash eşzamanlı: ${r1.status} / ${r2.status}, fatura +${sonra - once}`);
    bekle('C3 aynı UUID farklı dosya hash ile EŞZAMANLI → TEK fatura',
      sonra - once <= 1, `eklenen=${sonra - once}`);
    bekle('C3 mükerrer belge ikinci kez yazılmadı (listede 1 kez)',
      aktarilan().filter(i => i.importSourceUuid === uuid).length <= 1,
      `adet=${aktarilan().filter(i => i.importSourceUuid === uuid).length}`);
  }

  // ── C4: satır bazında eşzamanlı markRow ────────────────────────────────
  {
    const { job } = await createPreviewJob({
      tenantId: A, kind: 'INVOICES', fileHash: 'c'.repeat(64), transferDate: '2026-03-01',
      mappingVersion: 1, revision: 'rev-cc', rows: [{ key: 'k1', line: 1 }],
    }, 'u-cc');
    await approveJob({ tenantId: A, jobId: job.id, revision: 'rev-cc', userId: 'u-cc' }, 'rev-cc');

    const sonuclar = await Promise.all([
      markRow({ tenantId: A, jobId: job.id, key: 'k1', status: 'WRITTEN' }),
      markRow({ tenantId: A, jobId: job.id, key: 'k1', status: 'WRITTEN' }),
      markRow({ tenantId: A, jobId: job.id, key: 'k1', status: 'WRITTEN' }),
    ]);
    const yazan = sonuclar.filter(s => s.duplicate === false).length;
    bekle('C4 eşzamanlı markRow → YALNIZ BİR kez WRITTEN', yazan === 1, `yazan=${yazan}`);
  }
} finally {
  await new Promise<void>(r => server.close(() => r()));
}

console.log(`\nEşzamanlı aktarım tek kayıt: ${gecen} PASS / ${basarisiz.length} FAIL`);
if (basarisiz.length) console.log('Başarısızlar:\n- ' + basarisiz.join('\n- '));
