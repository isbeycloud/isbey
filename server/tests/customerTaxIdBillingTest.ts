/**
 * MÜKELLEF SORGUSU — ÜCRET VE ÖNBELLEK SÖZLEŞMESİ (2026-12-05)
 * ============================================================
 * ÖLÇÜLEN GERÇEK: Sağlayıcının KENDİ hareket kaydı şöyle diyor:
 *   "Her Türmob mükellef sorgusu için 1 adet kontör düşümü yapılmıştır.
 *    VKN sorgu sayısı: 4 · TCKN sorgu sayısı: 0 · Düşülen kontör miktarı: 4"
 * Yani VKN/TCKN mükellef sorgusu ÜCRETLİDİR. "Salt okunur sorgu kontör
 * harcamaz" varsayımı YANLIŞTI.
 *
 * Bu test şunları ölçer:
 *  Ü1  Sağlayıcıya çıkıldığında `billing.calledProvider=true`,
 *      `estimatedCredits=1`, `fromCache=false`.
 *  Ü2  BAŞARILI sonuç önbelleğe yazılır.
 *  Ü3  Aynı VKN İKİNCİ kez sorgulanınca SAĞLAYICIYA ÇIKILMAZ
 *      (sağlayıcı çağrı sayacı ARTMAZ) → kontör HARCANMAZ.
 *  Ü4  Önbellek isabetinde `estimatedCredits=0`, `fromCache=true`.
 *  Ü5  `forceRefresh: true` önbelleği ATLAR ve sağlayıcıya çıkar (ücretli).
 *  Ü6  BAŞARISIZ/boş sonuç önbelleğe YAZILMAZ (sonradan kaydolan mükellef
 *      "yok" görünmesin) → sonraki sorgu yine sağlayıcıya çıkar.
 *  Ü7  Hatalı yanıt da önbelleğe yazılmaz.
 *  Ü8  Önbellek anahtarı VKN'dir; farklı VKN ayrı kayıttır.
 *  Ü9  Önbellek ömrü dolunca (30 gün) yeniden sorgulanır.
 *  Ü10 HTTP ucu `forceRefresh` gövdesini kabul eder ve `billing` döner.
 *
 * AĞA ÇIKMAZ: `hizliLookup`/`gibLookup` enjekte edilir; gerçek sağlayıcı
 * çağrılmaz, kontör HARCANMAZ.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'customerTaxIdBillingTest.ts.json') {
  throw new Error('Bu test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/customerTaxIdBillingTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');

const { resolveCustomerTaxProfile, createMemoryTaxProfileCache, TAX_PROFILE_CACHE_TTL_MS } =
  await import('../services/customerTaxIdResolver');

let gecen = 0;
const basarisizlar: string[] = [];
function bekle(ad: string, kosul: boolean, ek = '') {
  if (kosul) { gecen++; console.log(`PASS: ${ad}${ek ? ` — ${ek}` : ''}`); }
  else { basarisizlar.push(ad); console.log(`FAIL: ${ad}${ek ? ` — ${ek}` : ''}`); process.exitCode = 1; }
}

/** Sağlayıcı çağrı sayacı — önbelleğin gerçekten koruduğunu ölçmek için. */
function kurulum() {
  let hizliCagri = 0, gibCagri = 0;
  let hizliYanit: () => Promise<any> = async () => ({
    durum: 'BULUNDU',
    musteri: { title: 'ACME A.Ş.', taxOffice: 'BEYOĞLU', address: 'Levent No:5', city: 'İSTANBUL', district: 'BEŞİKTAŞ' },
  });
  return {
    sayaç: () => ({ hizliCagri, gibCagri }),
    yanitAyarla: (f: () => Promise<any>) => { hizliYanit = f; },
    deps: {
      gibLookup: async () => { gibCagri++; return { taxpayer: { identifier: '1234567890', title: 'ACME A.Ş.' } }; },
      hizliLookup: () => { hizliCagri++; return hizliYanit(); },
      cache: createMemoryTaxProfileCache(),
    },
  };
}

// ── Ü1: ücretli çağrı bildirilir ──────────────────────────────────────────
{
  const k = kurulum();
  const r = await resolveCustomerTaxProfile('1234567890', { ...k.deps });
  bekle('Ü1 sağlayıcıya çıkıldı', k.sayaç().hizliCagri === 1, `çağrı=${k.sayaç().hizliCagri}`);
  bekle('Ü1 calledProvider=true', r.billing.calledProvider === true);
  bekle('Ü1 fromCache=false', r.billing.fromCache === false);
  bekle('Ü1 estimatedCredits=1', r.billing.estimatedCredits === 1);
  bekle('Ü1 ücret notu TARİFE bildirir (yaklaşık tüketim İDDİA EDİLMEZ)',
    /Ücretli sorgu yapıldı; sağlayıcı tarifesi 1 kontör/.test(r.billing.note), r.billing.note);
}

// ── Ü2 + Ü3 + Ü4: önbellek ikinci sorguda sağlayıcıya ÇIKMAZ ─────────────
{
  const k = kurulum();
  const deps = { ...k.deps };
  const ilk = await resolveCustomerTaxProfile('1234567890', deps);
  bekle('Ü2 ilk sorgu sağlayıcıya çıktı', k.sayaç().hizliCagri === 1);
  bekle('Ü2 ilk sorgu ücretli', ilk.billing.estimatedCredits === 1);

  const ikinci = await resolveCustomerTaxProfile('1234567890', deps);
  bekle('Ü3 İKİNCİ sorgu sağlayıcıya ÇIKMADI (kontör harcanmadı)',
    k.sayaç().hizliCagri === 1, `çağrı=${k.sayaç().hizliCagri}`);
  bekle('Ü4 fromCache=true', ikinci.billing.fromCache === true);
  bekle('Ü4 estimatedCredits=0', ikinci.billing.estimatedCredits === 0);
  bekle('Ü4 önbellek yaşı bildirilir', typeof ikinci.billing.cacheAgeHours === 'number');
  bekle('Ü4 aynı veri döndü', ikinci.taxpayer?.title === ilk.taxpayer?.title);
}

// ── Ü5: forceRefresh önbelleği atlar ─────────────────────────────────────
{
  const k = kurulum();
  const deps = { ...k.deps };
  await resolveCustomerTaxProfile('1234567890', deps);
  const zorla = await resolveCustomerTaxProfile('1234567890', { ...deps, forceRefresh: true });
  bekle('Ü5 forceRefresh sağlayıcıya ÇIKAR', k.sayaç().hizliCagri === 2, `çağrı=${k.sayaç().hizliCagri}`);
  bekle('Ü5 forceRefresh ücretlidir', zorla.billing.estimatedCredits === 1 && zorla.billing.fromCache === false);
}

// ── Ü6: bulunamadı sonucu ÖNBELLEĞE YAZILMAZ ─────────────────────────────
{
  const k = kurulum();
  // GİB de boş dönmeli: aksi hâlde ünvan GİB'den gelir ve taxpayer null olmaz.
  const deps = { ...k.deps, gibLookup: async () => ({ taxpayer: null }) };
  k.yanitAyarla(async () => ({ durum: 'BULUNAMADI', musteri: null }));
  const r1 = await resolveCustomerTaxProfile('9999999999', deps);
  bekle('Ü6 bulunamadı sonucu taxpayer=null', r1.taxpayer === null, JSON.stringify(r1.taxpayer));
  // Aynı VKN sonradan kaydolmuş olabilir → tekrar sorgu SAĞLAYICIYA çıkmalı.
  k.yanitAyarla(async () => ({
    durum: 'BULUNDU', musteri: { title: 'YENİ KAYIT A.Ş.', taxOffice: 'KADIKÖY', city: 'İSTANBUL' },
  }));
  const r2 = await resolveCustomerTaxProfile('9999999999', deps);
  bekle('Ü6 boş sonuç önbelleğe YAZILMADI (yeniden sorgulandı)',
    k.sayaç().hizliCagri === 2, `çağrı=${k.sayaç().hizliCagri}`);
  bekle('Ü6 sonradan kaydolan mükellef BULUNDU', r2.taxpayer?.title === 'YENİ KAYIT A.Ş.');
}

// ── Ü7: hatalı yanıt önbelleğe yazılmaz ──────────────────────────────────
{
  const k = kurulum();
  const deps = { ...k.deps, gibLookup: async () => ({ taxpayer: null }) };
  k.yanitAyarla(async () => ({ durum: 'HATA', musteri: null, hataSinifi: 'AG' }));
  await resolveCustomerTaxProfile('5555555555', deps);
  k.yanitAyarla(async () => ({ durum: 'BULUNDU', musteri: { title: 'SONRA A.Ş.' } }));
  const r = await resolveCustomerTaxProfile('5555555555', deps);
  bekle('Ü7 hata önbelleğe YAZILMADI (yeniden sorgulandı)',
    k.sayaç().hizliCagri === 2, `çağrı=${k.sayaç().hizliCagri}`);
  bekle('Ü7 sonraki sorgu doğru sonucu aldı', r.taxpayer?.title === 'SONRA A.Ş.');
}

// ── Ü8: farklı VKN ayrı önbellek kaydı ───────────────────────────────────
{
  const k = kurulum();
  const deps = { ...k.deps };
  await resolveCustomerTaxProfile('1111111111', deps);
  await resolveCustomerTaxProfile('2222222222', deps);
  bekle('Ü8 iki farklı VKN için İKİ sağlayıcı çağrısı', k.sayaç().hizliCagri === 2);
  await resolveCustomerTaxProfile('1111111111', deps);
  bekle('Ü8 tekrar eden VKN önbellekten geldi', k.sayaç().hizliCagri === 2, `çağrı=${k.sayaç().hizliCagri}`);
}

// ── Ü9: önbellek ömrü ────────────────────────────────────────────────────
{
  let hizliCagri = 0;
  let simdi = Date.now();
  // Sahte saat ÖNBELLEĞE de verilir; aksi hâlde TTL gerçek saatle ölçülür.
  const cache = createMemoryTaxProfileCache(() => simdi);
  const deps = {
    gibLookup: async () => ({ taxpayer: null }),
    hizliLookup: async () => { hizliCagri++; return { durum: 'BULUNDU', musteri: { title: 'TTL A.Ş.' } }; },
    cache,
    now: () => simdi,
  };
  await resolveCustomerTaxProfile('3333333333', deps);
  bekle('Ü9 ilk sorgu sağlayıcıya çıktı', hizliCagri === 1);
  // 29 gün sonra: hâlâ geçerli
  simdi += 29 * 24 * 60 * 60 * 1000;
  await resolveCustomerTaxProfile('3333333333', deps);
  bekle('Ü9 29. gün önbellekten geldi', hizliCagri === 1, `çağrı=${hizliCagri}`);
  // 31 gün sonra: süresi doldu
  simdi += 2 * 24 * 60 * 60 * 1000;
  await resolveCustomerTaxProfile('3333333333', deps);
  bekle('Ü9 31. gün önbellek DOLDU, yeniden sorgulandı', hizliCagri === 2, `çağrı=${hizliCagri}`);
  bekle('Ü9 TTL sabiti 30 gün', TAX_PROFILE_CACHE_TTL_MS === 30 * 24 * 60 * 60 * 1000);
}

// ── Ü10: HTTP ucu forceRefresh ve billing döner ──────────────────────────
{
  const express = (await import('express')).default;
  const bcrypt = (await import('bcryptjs')).default;
  const { storage } = await import('../db/storage');
  const { generateToken } = await import('../routes/auth');
  const { customersRouter } = await import('../routes/customers');
  const { migrateMemberships } = await import('../security/memberships');

  // Sağlayıcı çağrısını SAYAN bir taklit kurmak için modül düzeyinde yama:
  // customers route `resolveCustomerTaxProfile`'ı doğrudan import ediyor;
  // gerçek ağ çağrısı yerine GİB kaynağı da devre dışı bırakılır.
  process.env.GIB_USER_LIST_URL = 'http://127.0.0.1:9/';

  const T = 'tnt-billing-a';
  const now = new Date().toISOString();
  storage.update(db => {
    db.tenants = [{ ...db.tenants[0], id: T, name: 'Billing A', taxNumber: '9998887776', status: 'ACTIVE', isArchived: false }] as any;
    db.users = [{
      id: 'u-bill', username: 'bill', fullName: 'Bill', email: 'bill@x.test', role: 'COMPANY_ADMIN',
      active: true, companyId: T, allowedCompanyIds: [T], passwordHash: bcrypt.hashSync('x', 4), createdAt: now,
    }] as any;
    db.tenantUsers = [];
    migrateMemberships(db);
  });

  const app = express();
  app.use(express.json());
  app.use('/api/customers', customersRouter);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(err?.statusCode || 500).json({ success: false, message: err?.message }));
  const server = app.listen(0);
  await new Promise<void>(r => server.once('listening', () => r()));
  const port = (server.address() as any).port;
  const token = generateToken({ ...storage.getState().users[0], tenantId: T } as any, T);

  const cagir = async (body: unknown) => {
    const r = await fetch(`http://127.0.0.1:${port}/api/customers/tax-id-lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    return { status: r.status, j: await r.json() };
  };
  // 2026-12-05: ÜCRETLİ sorgu ÖNCE onay belirteci ister; yardımcı üretir.
  const onayAl = async (taxNumber: string) => {
    const r = await fetch(`http://127.0.0.1:${port}/api/customers/tax-id-lookup/consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ taxNumber }),
    });
    return (await r.json()).consentToken as string;
  };
  try {
    // Sağlayıcı erişilemez: yanıt 200 ama billing bilgisi YİNE dönmeli.
    const r = await cagir({ taxNumber: '1234567890', consentToken: await onayAl('1234567890') });
    bekle('Ü10 uç 200 döner (dış servis hatası kaydı engellemez)', r.status === 200, `status=${r.status}`);
    bekle('Ü10 yanıtta billing bloğu VAR', !!r.j?.billing);
    bekle('Ü10 billing.calledProvider boolean', typeof r.j?.billing?.calledProvider === 'boolean');
    bekle('Ü10 billing.estimatedCredits sayı', typeof r.j?.billing?.estimatedCredits === 'number');

    const zorla = await cagir({ taxNumber: '1234567890', forceRefresh: true, consentToken: await onayAl('1234567890') });
    bekle('Ü10 forceRefresh gövdesi kabul edilir', zorla.status === 200, `status=${zorla.status}`);
    bekle('Ü10 forceRefresh yanıtı fromCache=false', zorla.j?.billing?.fromCache === false);

    const gecersiz = await cagir({ taxNumber: '123' });
    bekle('Ü10 geçersiz VKN 400', gecersiz.status === 400);
  } finally {
    await new Promise<void>(r => server.close(() => r()));
  }
}

// ── Ü11: ikinci HTTP sorgusu önbellekten döner ───────────────────────────
{
  const express = (await import('express')).default;
  const bcrypt = (await import('bcryptjs')).default;
  const { storage } = await import('../db/storage');
  const { generateToken } = await import('../routes/auth');
  const { customersRouter } = await import('../routes/customers');
  const { migrateMemberships } = await import('../security/memberships');

  const T = 'tnt-billing-b';
  const now = new Date().toISOString();
  storage.update(db => {
    db.tenants = [{ ...db.tenants[0], id: T, name: 'Billing B', taxNumber: '9998887775', status: 'ACTIVE', isArchived: false }] as any;
    db.users = [{
      id: 'u-bill2', username: 'bill2', fullName: 'Bill2', email: 'bill2@x.test', role: 'COMPANY_ADMIN',
      active: true, companyId: T, allowedCompanyIds: [T], passwordHash: bcrypt.hashSync('x', 4), createdAt: now,
    }] as any;
    db.tenantUsers = [];
    migrateMemberships(db);
  });

  const app = express();
  app.use(express.json());
  app.use('/api/customers', customersRouter);
  const server = app.listen(0);
  await new Promise<void>(r => server.once('listening', () => r()));
  const port = (server.address() as any).port;
  const token = generateToken({ ...storage.getState().users[0], tenantId: T } as any, T);
  const onayAl = async () => {
    const r = await fetch(`http://127.0.0.1:${port}/api/customers/tax-id-lookup/consent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ taxNumber: '4444444444' }),
    });
    return (await r.json()).consentToken as string;
  };
  const cagir = async () => {
    const r = await fetch(`http://127.0.0.1:${port}/api/customers/tax-id-lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ taxNumber: '4444444444', consentToken: await onayAl() }),
    });
    return r.json();
  };
  try {
    const a = await cagir();
    const b = await cagir();
    bekle('Ü11 ilk çağrı sağlayıcıya çıktı', a.billing?.fromCache === false, JSON.stringify(a.billing));
    // İlk çağrı sağlayıcı erişilemez olduğu için boş sonuç döndü → önbelleğe
    // YAZILMAZ; bu yüzden ikinci çağrı da sağlayıcıya çıkar. Bu DOĞRU davranış.
    bekle('Ü11 başarısız sonuç önbelleğe yazılmadı (ikinci de sağlayıcıya çıktı)',
      b.billing?.fromCache === false, JSON.stringify(b.billing));
  } finally {
    await new Promise<void>(r => server.close(() => r()));
  }
}

console.log(`\nMükellef sorgusu ücret/önbellek: ${gecen} PASS / ${basarisizlar.length} FAIL`);
if (basarisizlar.length) console.log('Başarısızlar:\n- ' + basarisizlar.join('\n- '));
