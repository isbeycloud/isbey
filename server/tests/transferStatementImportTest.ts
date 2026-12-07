/**
 * BANKA EKSTRESİ AKTARIMI — UÇTAN UCA (2026-12-07)
 * ================================================
 * Gerçek `transferRouter` mount edilir; HTTP ile önizleme ve uygulama sınanır.
 * Yazma MEVCUT defterlere gider:
 *   • `bankTransactions` (banka hareketi — bakiye buradan hesaplanır)
 *   • `currentTransactions` (cari fişi — YETKİLİ defter; `recordCustomerVoucher`)
 *
 * Ölçülen iddialar:
 *  E1  Önizleme mutabakatı doğru hesaplar (açılış + giriş − çıkış = kapanış).
 *  E2  Bakiye farkı aktarımı ENGELLEMEZ; fark yanıtta ve denetim kaydında görünür.
 *  E3  Tür kanıtlanamayan satır (`belirsiz`) HAZIR olmaz; sessizce yazılmaz.
 *  E4  Uygulama banka hareketini yazar; bakiye HAREKETLERDEN hesaplanır.
 *  E5  Cari eşleşen giriş → cari ALACAK (tahsilat), çıkış → cari BORÇ (ödeme).
 *  E6  Mükerrer satır (aynı gün/yön/tutar/açıklama) dosyada `duplicate`; yazılmaz.
 *  E7  `include` düzeltmesi mükerreri AÇIKÇA yazar.
 *  E8  Aynı dosya + aynı devir tarihi ikinci kez → 409 DUPLICATE_IMPORT.
 *  E9  Bayat revizyon → 409 REVISION_STALE.
 *  E10 Başka firmanın banka hesabı → 403 (IDOR).
 *  E11 Kullanıcı hesap kapsamı dışındaki hesap → 403.
 *  E12 Devir tarihi yoksa → 400.
 *  E13 Açılış bakiyesi yalnız HAREKETSİZ hesaba yazılır; ikinci kez yazılmaz.
 *  E14 Farklı para birimi satırı seçilen hesaba yazılmaz (hata).
 *  E15 Yazma yetkisi olmayan kullanıcı → 403 (BANK_CREATE).
 *  E16 İş kaydı PARTIAL: bir satır hata alırsa diğerleri yazılır.
 *
 * AĞA ÇIKMAZ. Sentetik veri. Canlı veritabanına DOKUNMAZ.
 */
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'transferStatementImportTest.ts.json') {
  throw new Error('Bu test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/transferStatementImportTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');

const express = (await import('express')).default;
const { storage } = await import('../db/storage');
const { migrateMemberships } = await import('../security/memberships');
const { generateToken } = await import('../routes/auth');
const { transferRouter } = await import('../routes/transfer');
const { bankTypeFor } = await import('../services/transfer/statementImport');

let gecen = 0;
const basarisiz: string[] = [];
function bekle(ad: string, kosul: boolean, ek = '') {
  if (kosul) { gecen++; console.log(`PASS: ${ad}${ek ? ` — ${ek}` : ''}`); }
  else { basarisiz.push(ad); console.log(`FAIL: ${ad}${ek ? ` — ${ek}` : ''}`); process.exitCode = 1; }
}

const A = 'tnt-stm-a';
const B = 'tnt-stm-b';
const now = new Date().toISOString();

storage.update(db => {
  const t = { ...db.tenants[0] };
  db.tenants = [
    { ...t, id: A, name: 'Ekstre A', taxNumber: '9111111111', status: 'ACTIVE', isArchived: false },
    { ...t, id: B, name: 'Ekstre B', taxNumber: '9222222222', status: 'ACTIVE', isArchived: false },
  ] as any;
  db.users = [
    { id: 'u-a', username: 'a', fullName: 'A Kullanıcı', email: 'a@x.test', role: 'COMPANY_ADMIN', active: true,
      companyId: A, allowedCompanyIds: [A], passwordHash: bcrypt.hashSync('x', 4), createdAt: now },
    { id: 'u-b', username: 'b', fullName: 'B Kullanıcı', email: 'b@x.test', role: 'COMPANY_ADMIN', active: true,
      companyId: B, allowedCompanyIds: [B], passwordHash: bcrypt.hashSync('x', 4), createdAt: now },
    { id: 'u-bank', username: 'bank', fullName: 'Banka Operatörü', email: 'bank@x.test', role: 'KASA', active: true,
      companyId: A, allowedCompanyIds: [A], passwordHash: bcrypt.hashSync('x', 4), createdAt: now },
    // Yetkisiz kullanıcı: yalnız görüntüleme.
    { id: 'u-view', username: 'v', fullName: 'V Kullanıcı', email: 'v@x.test', role: 'VIEWER', active: true,
      companyId: A, allowedCompanyIds: [A], passwordHash: bcrypt.hashSync('x', 4), createdAt: now,
      permissionCodes: ['bank.view'] },
  ] as any;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.roles.push({ id: 'test-bank-only', tenantId: A, slug: 'test_bank_only', name: 'Banka Operatörü',
    permissions: ['bank.view', 'bank.create'], isSystem: false } as any);
  db.tenantUsers.find(m => m.userId === 'u-bank')!.roleIds = ['test-bank-only'];
  db.tenantUsers.find(m => m.userId === 'u-bank')!.allowedMenuIds = ['banka'];

  db.bankAccounts = [
    { id: 'ba-a', tenantId: A, companyId: A, bankName: 'ACME BANK', accountName: 'Vadesiz TL', accountNo: '1001',
      branchName: 'Merkez', iban: 'TR330006100519786457841326', currency: 'TRY', openingBalance: 0, balance: 0,
      isDefault: true, active: true, createdAt: now, updatedAt: now },
    { id: 'ba-a2', tenantId: A, companyId: A, bankName: 'ACME BANK', accountName: 'İkinci TL', accountNo: '1002',
      branchName: 'Merkez', iban: 'TR330006100519786457841326', currency: 'TRY', openingBalance: 0, balance: 0,
      isDefault: false, active: true, createdAt: now, updatedAt: now },
    { id: 'ba-a-usd', tenantId: A, companyId: A, bankName: 'ACME BANK', accountName: 'USD Hesap', accountNo: '1003',
      branchName: 'Merkez', iban: '', currency: 'USD', openingBalance: 0, balance: 0,
      isDefault: false, active: true, createdAt: now, updatedAt: now },
    { id: 'ba-b', tenantId: B, companyId: B, bankName: 'BETA BANK', accountName: 'B GİZLİ HESAP', accountNo: '9001',
      branchName: 'Şube', iban: '', currency: 'TRY', openingBalance: 0, balance: 0,
      isDefault: true, active: true, createdAt: now, updatedAt: now },
  ] as any;

  db.customers = [
    { id: 'c-a-1', tenantId: A, companyId: A, code: 'MUST-A', title: 'ACME MÜŞTERİ A.Ş.', taxNumber: '1681136628',
      nationalId: '', taxOffice: 'BEYOĞLU', phone: '', email: '', address: '', city: 'İSTANBUL', district: '',
      iban: 'TR120006100519786457841999', currency: 'TRY', type: 'BOTH', balance: 0, totalDebit: 0, totalCredit: 0,
      active: true, createdAt: now, updatedAt: now },
    { id: 'c-b-1', tenantId: B, companyId: B, code: 'MUST-B', title: 'BETA MÜŞTERİ LTD.', taxNumber: '1234567890',
      nationalId: '', taxOffice: '', phone: '', email: '', address: '', city: '', district: '',
      iban: '', currency: 'TRY', type: 'BOTH', balance: 0, totalDebit: 0, totalCredit: 0,
      active: true, createdAt: now, updatedAt: now },
  ] as any;

  db.bankTransactions = [];
  db.currentTransactions = [];
  db.accountTransactions = [];
  db.transferImportJobs = [];
  db.userScopes = [];
});

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use('/api/transfer', transferRouter);
app.use((err: any, _req: any, res: any, _next: any) => res.status(err?.statusCode || 500).json({ success: false, message: err?.message }));
const server = app.listen(0);
await new Promise<void>(r => server.once('listening', () => r()));
const port = (server.address() as any).port;

const kullanici = (id: string) => storage.getState().users.find((u: any) => u.id === id);
const tokenA = generateToken({ ...kullanici('u-a'), tenantId: A } as any, A);
const tokenB = generateToken({ ...kullanici('u-b'), tenantId: B } as any, B);
const tokenView = generateToken({ ...kullanici('u-view'), tenantId: A } as any, A);
const tokenBank = generateToken({ ...kullanici('u-bank'), tenantId: A } as any, A);

async function post(yol: string, body: unknown, token = tokenA) {
  const r = await fetch(`http://127.0.0.1:${port}${yol}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  return { status: r.status, j: await r.json() };
}

// ── Sentetik ekstre ────────────────────────────────────────────────────────
const BASLIKLAR = ['Tarih', 'Açıklama', 'Referans', 'Borç', 'Alacak', 'Bakiye', 'Karşı Taraf IBAN'];
// Cari eşleme KESİN kanıtla (IBAN) kurulur; ünvan benzerliği yalnız öneridir.
const ESLEME = { date: 0, description: 1, reference: 2, debit: 3, credit: 4, balance: 5, counterpartyIban: 6 };
const MUSTERI_IBAN = 'TR120006100519786457841999';

/** Bakiye sütunu açılış 1.000,00 TL'den başlayıp satırlarla tutarlı ilerler. */
const EKSTRE = [
  ['01.12.2026', 'HAVALE GELEN FATURA NO: FTR2026000001', 'DK-1', '', '1.000,00', '2.000,00', MUSTERI_IBAN],
  ['02.12.2026', 'BANKA MASRAFI', 'DK-2', '25,50', '', '1.974,50', ''],
  ['03.12.2026', 'HAVALE GIDEN TEDARİKÇİ ÖDEMESİ', 'DK-3', '200,00', '', '1.774,50', MUSTERI_IBAN],
  ['04.12.2026', 'POS TAHSİLATI', 'DK-4', '', '774,50', '2.549,00', ''],
];

const govde = (ek: Record<string, unknown> = {}) => ({
  columns: BASLIKLAR, rows: EKSTRE, map: ESLEME,
  bankAccountId: 'ba-a', transferDate: '2026-12-01', currency: 'TRY',
  ...ek,
});

let yazilan = 0;
try {
  // ── E12: devir tarihi zorunlu ──────────────────────────────────────────
  {
    const r = await post('/api/transfer/statement/preview', { ...govde(), transferDate: '' });
    bekle('E12 devir tarihi yoksa 400', r.status === 400 && r.j.code === 'TRANSFER_DATE_REQUIRED', `status=${r.status}`);
  }

  // ── E1: önizleme + mutabakat ───────────────────────────────────────────
  let revizyon = '';
  {
    const r = await post('/api/transfer/statement/preview', govde());
    bekle('E1 önizleme 200', r.status === 200, JSON.stringify(r.j).slice(0, 300));
    const rec = r.j.reconciliation?.[0];
    bekle('E1 açılış = 1.000,00 (ilk satır bakiyesi − etkisi)', rec?.openingMinor === 100000, String(rec?.openingMinor));
    bekle('E1 giriş toplamı = 1.774,50', rec?.inMinor === 177450, String(rec?.inMinor));
    bekle('E1 çıkış toplamı = 225,50', rec?.outMinor === 22550, String(rec?.outMinor));
    bekle('E1 kapanış = 2.549,00', rec?.closingMinor === 254900, String(rec?.closingMinor));
    bekle('E1 mutabakat TUTUYOR (fark 0)', rec?.ok === true && rec?.differenceMinor === 0, String(rec?.differenceMinor));

    // Sınıflandırma: ücret satırı FEE + BANK_FEE
    const ucret = r.j.rows.find((x: any) => x.reference === 'DK-2');
    bekle('E1 masraf satırı FEE/BANK_FEE', ucret.kind === 'FEE' && ucret.bankType === 'BANK_FEE', `${ucret.kind}/${ucret.bankType}`);
    const havale = r.j.rows.find((x: any) => x.reference === 'DK-1');
    bekle('E1 gelen havale TRANSFER_IN/HAVALE_EFT_IN', havale.kind === 'TRANSFER_IN' && havale.bankType === 'HAVALE_EFT_IN');

    // Açılış yazılabilir: hesap boş
    bekle('E1 açılış bakiyesi yazılabilir', r.j.openingBalance.writable === true, r.j.openingBalance.reason);
    bekle('E1 dört satır HAZIR', r.j.counts.ready === 4, JSON.stringify(r.j.counts));
    revizyon = r.j.revision;
  }

  // ── E3: tür kanıtlanamayan satır ───────────────────────────────────────
  {
    // Açıklama BOŞ + borç/alacak kolonları BOŞ → yön yok, tür kanıtı yok.
    const r = await post('/api/transfer/statement/preview', govde({
      rows: [['05.12.2026', '', 'DK-9', '', '', '', '']],
    }));
    const satir = r.j.rows[0];
    bekle('E3 kanıtsız tür UNKNOWN', satir.kind === 'UNKNOWN' && satir.kindConfidence === 'belirsiz', `${satir.kind}/${satir.kindConfidence}`);
    bekle('E3 kanıtsız satır banka türü ÜRETMEZ', satir.bankType === null);
    bekle('E3 kanıtsız satır HAZIR DEĞİL', satir.state === 'error', satir.state);
    bekle('E3 yazılabilir satır yok', r.j.counts.ready === 0);

    // Yalnız yön bilinen satır: tutar/tarih KANITLI → yazılır ama tür İDDİA EDİLMEZ.
    const yon = await post('/api/transfer/statement/preview', govde({
      rows: [['05.12.2026', 'BİLİNMEYEN İŞLEM', 'DK-10', '', '100,00', '', '']],
    }));
    const yonSatir = yon.j.rows[0];
    bekle('E3 yalnız yön → tür ÖNERİ', yonSatir.kindConfidence === 'öneri', yonSatir.kindConfidence);
    bekle('E3 öneri türü HAVALE/EFT iddia etmez', yonSatir.bankType === 'TRANSFER_IN', String(yonSatir.bankType));
  }

  // ── E14: farklı para birimi satırı ─────────────────────────────────────
  {
    const r = await post('/api/transfer/statement/preview', govde({
      bankAccountId: 'ba-a-usd',
      rows: [['05.12.2026', 'HAVALE GELEN', 'DK-7', '', '100,00', '', '']],
    }));
    bekle('E14 USD hesabına TRY satırı HAZIR DEĞİL', r.j.rows[0].state === 'error', r.j.rows[0].state);
    bekle('E14 sebep açıkça yazılır', r.j.rows[0].messages.some((m: string) => /para birimi/i.test(m)),
      r.j.rows[0].messages.join(' | '));
  }

  // ── E10: başka firmanın hesabı ─────────────────────────────────────────
  {
    const r = await post('/api/transfer/statement/preview', govde({ bankAccountId: 'ba-b' }));
    bekle('E10 A kullanıcısı B hesabına 403', r.status === 403 && r.j.code === 'BANK_ACCOUNT_FORBIDDEN', `status=${r.status}`);
  }

  // ── E11: kapsam dışı hesap ─────────────────────────────────────────────
  {
    storage.update(db => {
      db.userScopes = [{ id: 'sc-1', userId: 'u-a', tenantId: A, bankAccountIds: ['ba-a2'], cashRegisterIds: [] }] as any;
    });
    const r = await post('/api/transfer/statement/preview', govde());
    bekle('E11 kapsam dışı hesap 403', r.status === 403 && r.j.code === 'BANK_ACCOUNT_FORBIDDEN', `status=${r.status}`);
    storage.update(db => { db.userScopes = []; });
  }

  // ── E9: bayat revizyon ─────────────────────────────────────────────────
  {
    const r = await post('/api/transfer/statement/apply', govde({ revision: 'bayat-revizyon' }));
    bekle('E9 bayat revizyon 409 REVISION_STALE', r.status === 409 && r.j.code === 'REVISION_STALE', `status=${r.status} code=${r.j.code}`);
    bekle('E9 hiçbir hareket yazılmadı', (storage.getState().bankTransactions || []).filter((t: any) => t.tenantId === A).length === 0);
  }

  // ── E15: yazma yetkisi yok ─────────────────────────────────────────────
  {
    const onizleme = await post('/api/transfer/statement/preview', govde());
    const r = await post('/api/transfer/statement/apply', govde({ revision: onizleme.j.revision }), tokenView);
    bekle('E15 BANK_CREATE yoksa 403', r.status === 403, `status=${r.status} code=${r.j.code}`);
  }

  // ── E4/E5: uygulama ────────────────────────────────────────────────────
  {
    const r = await post('/api/transfer/statement/apply', govde({ revision: revizyon }));
    bekle('E4 uygulama 200', r.status === 200, JSON.stringify(r.j).slice(0, 400));
    bekle('E4 dört hareket yazıldı', r.j.written?.length === 4, JSON.stringify(r.j.written));
    yazilan = r.j.written?.length || 0;

    const hareketler = (storage.getState().bankTransactions || []).filter((t: any) => t.tenantId === A && t.bankAccountId === 'ba-a');
    bekle('E4 banka hareketleri DİSKTE', hareketler.length === 4, String(hareketler.length));
    bekle('E4 hareketlerin türü eşlenmiş', hareketler.map((t: any) => t.type).sort().join(',')
      === ['BANK_FEE', 'HAVALE_EFT_IN', 'HAVALE_EFT_OUT', 'POS_COLLECTION'].sort().join(','),
      hareketler.map((t: any) => t.type).join(','));

    const hesap = (storage.getState().bankAccounts || []).find((b: any) => b.id === 'ba-a');
    // Bakiye HAREKETLERDEN hesaplanır: 1000 − 25,50 − 200 + 774,50 = 1.549,00
    bekle('E4 hesap bakiyesi hareketlerden hesaplandı (1.549,00)', hesap?.balance === 1549, String(hesap?.balance));

    // E5: cari fişi
    const fisek = (storage.getState().currentTransactions || []).filter((t: any) => t.tenantId === A);
    const alacak = fisek.find((t: any) => t.documentType === 'CREDIT_VOUCHER');
    const borc = fisek.find((t: any) => t.documentType === 'DEBIT_VOUCHER');
    bekle('E5 gelen havale için cari ALACAK fişi', !!alacak && Number(alacak.credit) > 0 && Number(alacak.debit) === 0,
      alacak ? `credit=${alacak.credit} debit=${alacak.debit}` : 'fiş yok');
    bekle('E5 giden havale için cari BORÇ fişi', !!borc && Number(borc.debit) > 0 && Number(borc.credit) === 0,
      borc ? `debit=${borc.debit} credit=${borc.credit}` : 'fiş yok');
    bekle('E5 fişler CARI MÜŞTERİYE bağlı', fisek.every((t: any) => t.customerId === 'c-a-1'),
      fisek.map((t: any) => t.customerId).join(','));

    const musteri = (storage.getState().customers || []).find((c: any) => c.id === 'c-a-1');
    // Yalnız IBAN'ı eşleşen iki satır fiş üretir: 1.000,00 alacak + 200,00 borç.
    // POS satırının karşı tarafı YOK → cari fişi yazılmaz (kanıt yok, tahmin yok).
    // Bakiye = borç − alacak = 200 − 1.000 = −800,00
    bekle('E5 cari bakiye yetkili defterden güncellendi (−800,00)', musteri?.balance === -800, String(musteri?.balance));
    bekle('E5 karşı tarafı olmayan POS satırı cari fişi ÜRETMEZ',
      fisek.length === 2, `${fisek.length} fiş`);

    bekle('E4 ücret satırı için CARİ FİŞİ YOK (komisyon cari borcu değildir)',
      !fisek.some((t: any) => Number(t.credit) === 25.5 || Number(t.debit) === 25.5));
  }

  // ── E13: açılış bakiyesi ───────────────────────────────────────────────
  {
    const onizleme = await post('/api/transfer/statement/preview', govde({ writeOpeningBalance: true }));
    bekle('E13 hesapta hareket VARKEN açılış yazılamaz', onizleme.j.openingBalance.writable === false, onizleme.j.openingBalance.reason);
  }

  // ── E6: mükerrer satır ─────────────────────────────────────────────────
  {
    const r = await post('/api/transfer/statement/preview', govde({ transferDate: '2026-12-02' }));
    bekle('E6 aynı hareketler önizlemede MÜKERRER', r.j.counts.duplicate === 4, JSON.stringify(r.j.counts));
    bekle('E6 mükerrer satır HAZIR değil', r.j.counts.ready === 0);
    bekle('E6 mükerrer sebebi açık', r.j.rows[0].messages.some((m: string) => /zaten kayıtlı/.test(m)), r.j.rows[0].messages.join(' | '));

    // E7: `include` ile AÇIKÇA yaz
    const dahil = await post('/api/transfer/statement/preview', govde({
      transferDate: '2026-12-02', overrides: [{ line: 1, include: true }],
    }));
    bekle('E7 include ile satır HAZIR olur', dahil.j.rows[0].state === 'ready', dahil.j.rows[0].state);
    const uygula = await post('/api/transfer/statement/apply', govde({
      transferDate: '2026-12-02', revision: dahil.j.revision, overrides: [{ line: 1, include: true }],
    }));
    bekle('E7 include satırı yazıldı', uygula.j.written?.length === 1, JSON.stringify(uygula.j.written));
    bekle('E7 açıkça istenen mükerrer yazıldı', (storage.getState().bankTransactions || [])
      .filter((t: any) => t.tenantId === A && t.bankAccountId === 'ba-a').length === 5);
  }

  // ── E8: aynı dosya ikinci kez ──────────────────────────────────────────
  {
    const onizleme = await post('/api/transfer/statement/preview', govde());
    const r = await post('/api/transfer/statement/apply', govde({ revision: onizleme.j.revision, fileHash: 'a'.repeat(64) }));
    bekle('E8 aynı dosya + aynı tarih → 409 DUPLICATE_IMPORT',
      r.status === 409 && r.j.code === 'DUPLICATE_IMPORT', `status=${r.status} code=${r.j.code}`);
    const hareketSayisi = (storage.getState().bankTransactions || []).filter((t: any) => t.tenantId === A).length;
    bekle('E8 ikinci kez yazılmadı', hareketSayisi === 5, String(hareketSayisi));
  }

  // ── E13b: açılış bakiyesi boş hesaba yazılır ───────────────────────────
  {
    storage.update(db => {
      db.bankTransactions = (db.bankTransactions || []).filter((t: any) => t.bankAccountId !== 'ba-a2');
    });
    const onizleme = await post('/api/transfer/statement/preview', govde({ bankAccountId: 'ba-a2', writeOpeningBalance: true }));
    bekle('E13b boş hesapta açılış yazılabilir', onizleme.j.openingBalance.writable === true, onizleme.j.openingBalance.reason);
    bekle('E13b açılış = 1.000,00', onizleme.j.openingBalance.minor === 100000, String(onizleme.j.openingBalance.minor));
    const uygula = await post('/api/transfer/statement/apply', govde({
      bankAccountId: 'ba-a2', writeOpeningBalance: true, revision: onizleme.j.revision,
    }));
    bekle('E13b açılış hareketi yazıldı', uygula.j.opening?.minor === 100000, JSON.stringify(uygula.j.opening));
    const hesap = (storage.getState().bankAccounts || []).find((b: any) => b.id === 'ba-a2');
    bekle('E13b açılış + satırlar bakiyeye yansıdı (2.549,00)', hesap?.balance === 2549, String(hesap?.balance));
  }

  // ── E2: bakiye farkı aktarımı engellemez ───────────────────────────────
  {
    // İki satır: ikinci satırın bakiyesi, kendi etkisiyle ÇELİŞİR (51,00 fark).
    const bozuk = [
      ['10.12.2026', 'HAVALE GELEN FATURA NO: FTR2026000009', 'DK-20', '', '500,00', '3.049,00', ''],
      ['10.12.2026', 'HAVALE GELEN FATURA NO: FTR2026000010', 'DK-21', '', '100,00', '3.200,00', ''],
    ];
    const onizleme = await post('/api/transfer/statement/preview', govde({
      bankAccountId: 'ba-a2', rows: bozuk, transferDate: '2026-12-10',
    }));
    const rec = onizleme.j.reconciliation?.[0];
    bekle('E2 bakiye farkı tespit edildi', (rec?.differenceMinor ?? 0) !== 0, String(rec?.differenceMinor));
    bekle('E2 fark kullanıcıya YAZIYLA bildirilir', onizleme.j.warnings.some((w: string) => /fark/i.test(w)),
      onizleme.j.warnings.join(' | '));
    bekle('E2 fark olsa da satırlar HAZIR', onizleme.j.counts.ready === 2, JSON.stringify(onizleme.j.counts));

    const uygula = await post('/api/transfer/statement/apply', govde({
      bankAccountId: 'ba-a2', rows: bozuk, transferDate: '2026-12-10', revision: onizleme.j.revision,
    }));
    bekle('E2 fark olsa da aktarım YAPILIR', uygula.status === 200 && uygula.j.written?.length === 2,
      `status=${uygula.status} written=${uygula.j.written?.length}`);
    bekle('E2 fark yanıtta raporlanır', (uygula.j.balanceDifference?.[0]?.differenceMinor ?? 0) !== 0,
      JSON.stringify(uygula.j.balanceDifference));
    const kayit = (storage.getState().auditLogs || []).find((l: any) =>
      l.documentNo === uygula.j.job.id && String(l.details || '').includes('BAKİYE FARKI 51.00 TRY'));
    bekle('E2 fark DENETİM KAYDINA yazıldı', !!kayit);
  }

  // ── E16: kısmi aktarım ─────────────────────────────────────────────────
  {
    // İkinci satır: geçersiz tarih → hata; birinci satır yazılır.
    const karisik = [
      ['11.12.2026', 'HAVALE GELEN', 'DK-30', '', '120,00', '', ''],
      ['31.02.2026', 'HAVALE GELEN', 'DK-31', '', '80,00', '', ''],
    ];
    const onizleme = await post('/api/transfer/statement/preview', govde({
      bankAccountId: 'ba-a-usd', rows: karisik, transferDate: '2026-12-11', currency: 'USD',
    }));
    bekle('E16 karışık: bir hazır, bir hatalı',
      onizleme.j.counts.ready === 1 && onizleme.j.counts.error === 1, JSON.stringify(onizleme.j.counts));
    const uygula = await post('/api/transfer/statement/apply', govde({
      bankAccountId: 'ba-a-usd', rows: karisik, transferDate: '2026-12-11', currency: 'USD', revision: onizleme.j.revision,
    }));
    bekle('E16 yalnız hazır satır yazıldı', uygula.j.written?.length === 1, JSON.stringify(uygula.j.written));
    bekle('E16 iş PARTIAL değil APPLIED (hata önizlemede yakalandı)', uygula.j.job?.status === 'APPLIED', String(uygula.j.job?.status));
  }

  // ── E10b: B firması kendi verisini görür, A'nınkini görmez ─────────────
  {
    const r = await post('/api/transfer/statement/preview', govde({ bankAccountId: 'ba-a' }), tokenB);
    bekle('E10b B kullanıcısı A hesabına 403', r.status === 403, `status=${r.status}`);

    const kendi = await post('/api/transfer/statement/preview', govde({
      bankAccountId: 'ba-b',
      rows: [['12.12.2026', 'HAVALE GELEN FATURA NO: FTR2026000020', 'DK-40', '', '90,00', '', '']],
    }), tokenB);
    bekle('E10b B kendi hesabına önizleme alabilir', kendi.status === 200, `status=${kendi.status}`);
    bekle('E10b A müşterisi B firmasında EŞLEŞMEZ', kendi.j.rows[0].customerMatched === false,
      String(kendi.j.rows[0].matchedCustomerCode));
  }
  {
    const row = ['13.12.2026', 'HAVALE GELEN', 'DK-REPEAT', '', '125,00', '', MUSTERI_IBAN];
    const requests = await Promise.all(['2026-12-13', '2026-12-14'].map(async transferDate => {
      const body = govde({ rows: [row, row], transferDate });
      const preview = await post('/api/transfer/statement/preview', body);
      bekle('E17 ekstredeki iki aynı hareket onayda korunur',
        preview.j.counts.ready === 2 && preview.j.rows.map((r: any) => r.targetOccurrence).join(',') === '1,2');
      return { ...body, revision: preview.j.revision };
    }));
    const results = await Promise.all(requests.map(body => post('/api/transfer/statement/apply', body)));
    bekle('E17 eşzamanlı iki onayda onaylanan toplam hareket adedi aşılmaz',
      results.reduce((total, response) => total + (response.j.written?.length || 0), 0) === 2 &&
      storage.getState().bankTransactions.filter(t => t.bankAccountId === 'ba-a' && t.referenceNo === 'DK-REPEAT').length === 2,
      results.map(r => r.status).join('/'));
  }
  {
    const body = govde({ bankAccountId: 'ba-a-usd', currency: 'USD', transferDate: '2026-12-15',
      rows: [['15.12.2026', 'HAVALE GELEN', 'DK-FX', '', '125,00', '', MUSTERI_IBAN]] });
    const preview = await post('/api/transfer/statement/preview', body);
    bekle('E18 farklı para birimli cari için fiş önerilmez',
      preview.j.rows[0].state === 'ready' && !preview.j.rows[0].customerMatched &&
      preview.j.rows[0].messages.some((m: string) => m.includes('Cari para birimi TRY')));
    const applied = await post('/api/transfer/statement/apply', { ...body, revision: preview.j.revision });
    bekle('E18 USD banka hareketi kaydedilir ve TRY cari defteri değişmez',
      applied.status === 200 && applied.j.written?.length === 1 && !applied.j.written[0].voucherId);
  }
  {
    const options = await fetch(`http://127.0.0.1:${port}/api/transfer/statement/options`, {
      headers: { Authorization: `Bearer ${tokenBank}` },
    });
    const optionsBody = await options.json();
    bekle('E19 banka operatörü aktarım yapabilir ve cari listesi dönmez',
      options.ok && optionsBody.canWrite === true && optionsBody.customers.length === 0);
    const body = govde({ transferDate: '2026-12-16',
      rows: [['16.12.2026', 'HAVALE GELEN', 'DK-BANK-ONLY', '', '125,00', '', MUSTERI_IBAN]] });
    const preview = await post('/api/transfer/statement/preview', body, tokenBank);
    bekle('E19 açık IBAN eşleşmesi cari fişi yetkisinin yerine geçmez',
      preview.j.rows[0].state === 'ready' && !preview.j.rows[0].canLinkCustomer && !preview.j.rows[0].customerMatched);
    const applied = await post('/api/transfer/statement/apply', { ...body, revision: preview.j.revision }, tokenBank);
    bekle('E19 banka operatörü banka hareketi yazabilir ve cari fişi yazamaz',
      applied.status === 200 && applied.j.written?.length === 1 && !applied.j.written[0].voucherId);
  }
} finally {
  if (yazilan === 0) console.log('UYARI: ilk uygulamada hiç satır yazılmadı — sonraki bloklar bağımsız çalıştı.');
  server.close();
}

// ── Tür eşlemesi (saf fonksiyon) ───────────────────────────────────────
bekle('T1 UNKNOWN türü banka hareketi ÜRETMEZ', bankTypeFor('UNKNOWN', 'IN') === null);
bekle('T2 gelen havale HAVALE_EFT_IN', bankTypeFor('TRANSFER_IN', 'IN') === 'HAVALE_EFT_IN');
bekle('T3 kredi kullanımı INCOME değil (raporlarda kâr gibi görünmez)', bankTypeFor('LOAN_IN', 'IN') !== 'INCOME');
bekle('T4 virman KENDİ hesabına transfer olarak yazılır', bankTypeFor('INTERNAL_TRANSFER', 'OUT') === 'TRANSFER_OUT');

console.log(`\nToplam: ${gecen} PASS / ${basarisiz.length} FAIL`);
if (basarisiz.length) { console.log('Başarısız:', basarisiz.join(', ')); process.exitCode = 1; }
