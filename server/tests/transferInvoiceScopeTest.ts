/**
 * FATURA AKTARIMI — KAPSAM SINIRLARI (2026-12-07)
 * ===============================================
 * CANLI NOT: "Bu sürüm AÇIK HESAP TL ALIŞ ve SATIŞ faturalarını kapsıyor."
 *
 * Bu bir KAPSAM İDDİASIDIR; sınırların gerçekten UYGULANDIĞI ölçülmelidir.
 * Desteklenmeyen bir belge sessizce yanlış yazılırsa kullanıcı bunu ancak
 * muhasebe tutmayınca fark eder.
 *
 *  K1  SATIŞ faturası → yazılır, tip SALES.
 *  K2  ALIŞ faturası → yazılır, tip PURCHASE, cari CREDIT (borcumuz artar).
 *  K3  TRY dışı fatura (USD) → HAZIR DEĞİL (açık mesaj), yazılmaz.
 *  K4  Vadeli (açık hesap) fatura → yazılır; ÖDEME durumu açık kalır.
 *  K5  Peşin/ödenmiş fatura → bu sürümde HAZIR DEĞİL (tahsilat mahsubu ayrı iş).
 *  K6  İADE belgesi → bu sürümde HAZIR DEĞİL (yalnız alış/satış).
 *  K7  Açık hesap olmayan (ödeme tipi belirsiz) → varsayım YAPILMAZ.
 *
 * AĞA ÇIKMAZ; sentetik veri; e-belge GÖNDERİLMEZ.
 */
import crypto from 'node:crypto';
import path from 'node:path';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'transferInvoiceScopeTest.ts.json') {
  throw new Error('Bu test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/transferInvoiceScopeTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');

const { planInvoiceImport } = await import('../services/transfer/invoiceImport');
const { storage } = await import('../db/storage');
const { migrateMemberships } = await import('../security/memberships');

let gecen = 0;
const basarisiz: string[] = [];
function bekle(ad: string, kosul: boolean, ek = '') {
  if (kosul) { gecen++; console.log(`PASS: ${ad}${ek ? ` — ${ek}` : ''}`); }
  else { basarisiz.push(ad); console.log(`FAIL: ${ad}${ek ? ` — ${ek}` : ''}`); process.exitCode = 1; }
}

const T = 'tnt-scope';
const now = new Date().toISOString();
storage.update(db => {
  db.tenants = [{ ...db.tenants[0], id: T, name: 'Scope', taxNumber: '9998887776', status: 'ACTIVE', isArchived: false }] as any;
  db.customers = [{
    id: 'c-sc', tenantId: T, companyId: T, code: 'MUST-SC', title: 'SCOPE MÜŞTERİ A.Ş.',
    taxNumber: '1681136628', nationalId: '', taxOffice: '', phone: '', email: '', address: '',
    city: 'İSTANBUL', district: '', currency: 'TRY', type: 'BOTH', balance: 0, totalDebit: 0,
    totalCredit: 0, active: true, createdAt: now, updatedAt: now,
  }] as any;
  db.products = [{
    id: 'p-sc', tenantId: T, code: 'URN-SC', name: 'Ürün SC', unit: 'Adet', vatRate: 20,
    salePrice: 100, purchasePrice: 50, currentStock: 100, warehouseId: 'w-sc', groupId: '',
    criticalStock: 0, active: true, createdAt: now, updatedAt: now,
  }] as any;
  db.invoices = [];
  db.transferImportJobs = [];
});

const satir = (ek: Record<string, unknown> = {}) => ({
  line: 1, uuid: `SC-${Math.random().toString(36).slice(2, 8)}`, documentNo: 'SC-FTR-1',
  date: '01.12.2026', documentType: 'SATIŞ', currency: 'TRY', status: 'AÇIK',
  customerTitle: 'SCOPE MÜŞTERİ A.Ş.', customerTaxId: '1681136628',
  items: [{ productCode: 'URN-SC', quantity: '1', unitPrice: '100', vatRate: '20' }],
  ...ek,
}) as any;

const plan = (row: any) => planInvoiceImport(storage.getState(), T, [row]);

// ── K1: SATIŞ ─────────────────────────────────────────────────────────────
{
  const p = plan(satir());
  bekle('K1 SATIŞ faturası HAZIR', p.rows[0].state === 'ready', JSON.stringify(p.rows[0].messages));
  bekle('K1 satış yönü DEBIT beklenir (müşterinin borcu)',
    p.rows[0].operation === 'SALES_INVOICE', p.rows[0].operation);
}
// ── K2: ALIŞ ──────────────────────────────────────────────────────────────
{
  const p = plan(satir({ documentType: 'ALIŞ' }));
  bekle('K2 ALIŞ faturası HAZIR', p.rows[0].state === 'ready', JSON.stringify(p.rows[0].messages));
  bekle('K2 alış yönü PURCHASE_INVOICE', p.rows[0].operation === 'PURCHASE_INVOICE', p.rows[0].operation);
}
// ── K3: TRY dışı ──────────────────────────────────────────────────────────
{
  const p = plan(satir({ currency: 'USD' }));
  bekle('K3 USD fatura HAZIR DEĞİL', p.rows[0].state !== 'ready', p.rows[0].state);
  bekle('K3 kullanıcıya AÇIK mesaj (sessiz yanlış yazma yok)',
    p.rows[0].messages.some(m => /yalnız TRY/i.test(m)), p.rows[0].messages.join(' | '));
  bekle('K3 USD fatura sayılmaz (ready=0)', p.counts.ready === 0);
  const eksik = plan(satir({ currency: ' ' }));
  bekle('K3 boş para birimi TL kabul edilmez ve açıklanır',
    eksik.rows[0].state === 'error' && eksik.rows[0].messages.some(m => /Para birimi belirtilmemiş/.test(m)));
}
// ── K4/K5: açık hesap vs peşin ────────────────────────────────────────────
{
  const acik = plan(satir({ status: 'AÇIK' }));
  bekle('K4 açık hesap fatura HAZIR', acik.rows[0].state === 'ready', JSON.stringify(acik.rows[0].messages));

  const odenmis = plan(satir({ status: 'ÖDENDİ' }));
  bekle('K5 ödenmiş fatura bu sürümde HAZIR DEĞİL (tahsilat mahsubu ayrı iş)',
    odenmis.rows[0].state !== 'ready', odenmis.rows[0].state);
  bekle('K5 ödenmiş fatura sessizce yazılmaz', odenmis.counts.ready === 0);

  const belirsiz = plan(satir({ status: undefined }));
  bekle('K7 ödeme durumu belirsiz → HAZIR DEĞİL (varsayım yok)',
    belirsiz.rows[0].state === 'error' && belirsiz.rows[0].messages.some(m => /Ödeme durumu belirtilmemiş/.test(m)));

  const aktif = plan(satir({ status: 'AKTİF' }));
  bekle('K7 aktif belge durumu açık hesap kabul edilmez', aktif.rows[0].state === 'error');

  const acikHesap = plan(satir({ status: 'Açık hesap', currency: 'TL' }));
  bekle('K7 Açık hesap ve TL değerleri kabul edilir', acikHesap.rows[0].state === 'ready');
}
// ── K6: iade ──────────────────────────────────────────────────────────────
{
  const iade = plan(satir({ documentType: 'SATIŞ İADE' }));
  bekle('K6 SATIŞ İADE bu sürümde HAZIR DEĞİL', iade.rows[0].state !== 'ready', iade.rows[0].state);
  const alisIade = plan(satir({ documentType: 'ALIŞ İADE' }));
  bekle('K6 ALIŞ İADE bu sürümde HAZIR DEĞİL', alisIade.rows[0].state !== 'ready', alisIade.rows[0].state);
}
// ── Ek: bilinmeyen belge türü ─────────────────────────────────────────────
{
  const p = plan(satir({ documentType: 'PROFORMA' }));
  bekle('Bilinmeyen belge türü (PROFORMA) HAZIR DEĞİL', p.rows[0].state !== 'ready', p.rows[0].state);
}

console.log(`\nFatura aktarımı kapsam sınırları: ${gecen} PASS / ${basarisiz.length} FAIL`);
if (basarisiz.length) console.log('Başarısızlar:\n- ' + basarisiz.join('\n- '));
