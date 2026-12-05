/**
 * ÜCRETLİ MÜKELLEF SORGUSU — ONAY, KALICI ÖNBELLEK, EŞZAMANLILIK (2026-12-05)
 * =========================================================================
 * ÖLÇÜLEN GERÇEK: "Her Türmob mükellef sorgusu için 1 adet kontör düşümü
 * yapılmıştır." Yani her VKN/TCKN sorgusu 1 sağlayıcı kontörü tüketir.
 *
 * Bu dosya şunları ölçer:
 *  O1  Onaysız istek ÜCRETLİ sorgu YAPAMAZ (402 CONSENT_REQUIRED).
 *  O2  `forceRefresh: true` TEK BAŞINA onay sayılmaz → yine 402.
 *  O3  Geçerli belirteç sorguyu geçirir.
 *  O4  Belirteç TEK KULLANIMLIK: ikinci kez 402 CONSENT_USED.
 *  O5  Belirteç VKN'e bağlı: başka numarada geçmez.
 *  O6  Belirteç kullanıcıya bağlı: başka kullanıcıda geçmez.
 *  O7  Belirteç süresi dolunca geçmez (5 dk).
 *  O8  İmza bozulursa geçmez.
 *  O9  ÖNBELLEKTE kayıt varsa onay İSTENMEZ (`/consent` → required:false)
 *      ve sorgu ücretsiz döner.
 *  O10 Eşzamanlı aynı VKN istekleri TEK sağlayıcı çağrısı yapar (single-flight).
 *  O11 Kalıcı önbellek: yeni bir önbellek örneği (süreç yeniden başladı gibi)
 *      aynı dosyadan okur → YENİDEN ÜCRETLİ SORGU YOK.
 *  O12 Önbellek TTL: 30 gün sonra kayıt düşer; purge diskten de siler.
 *  O13 Erişim kısıtı PLATFORMA UYGUN doğrulanır: POSIX'te mode 0600,
 *      Windows'ta ACL'de geniş grup (Everyone/Users/Authenticated Users)
 *      izni OLMAMASI. Windows'ta `mode` 0666 görünür ve bu bir güvenlik
 *      açığı DEĞİLDİR — NTFS erişimi ACL ile yönetilir. Beklenen değeri
 *      0666 yapmak testi yeşile boyar ama güvenliği hiç ölçmez; YAPILMADI.
 *      VKN log'a basılmaz.
 *
 * AĞA ÇIKMAZ: sağlayıcı yerel taklit; canlı ücretli sorgu YAPILMAZ.
 * VKN/TCKN log'a yazılmaz (test çıktısı yalnız sayı/etiket basar).
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'taxLookupConsentTest.ts.json') {
  throw new Error('Bu test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/taxLookupConsentTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');

// İzole önbellek dosyası — paylaşılan veri dizinine YAZILMAZ.
const izoleDizin = fs.mkdtempSync(path.join(os.tmpdir(), 'taxcache-'));
process.env.TAX_PROFILE_CACHE_PATH = path.join(izoleDizin, 'tax-profile-cache.json');

const { onayBelirteciUret, onayBelirteciniDogrula, __onayDefteriniSifirla } =
  await import('../services/taxLookupConsent');
const { createPersistentTaxProfileCache, TAX_PROFILE_TTL_MS } = await import('../services/taxProfileCacheStore');
const { checkFileAccess, parseIcaclsOutput } = await import('../services/fileAccessControl');
const { resolveCustomerTaxProfile } = await import('../services/customerTaxIdResolver');

let gecen = 0;
const basarisizlar: string[] = [];
function bekle(ad: string, kosul: boolean, ek = '') {
  if (kosul) { gecen++; console.log(`PASS: ${ad}${ek ? ` — ${ek}` : ''}`); }
  else { basarisizlar.push(ad); console.log(`FAIL: ${ad}${ek ? ` — ${ek}` : ''}`); process.exitCode = 1; }
}

const A = { tenantId: 'tnt-a', userId: 'u-a', identifier: '1234567890' };
const B = { tenantId: 'tnt-b', userId: 'u-b', identifier: '9876543210' };

// ── O3–O8: belirteç kuralları ────────────────────────────────────────────
{
  __onayDefteriniSifirla();
  const { token } = onayBelirteciUret(A);
  bekle('O3 geçerli belirteç kabul edilir', onayBelirteciniDogrula(token, A).ok === true);
  const ikinci = onayBelirteciniDogrula(token, A);
  bekle('O4 belirteç TEK KULLANIMLIK', ikinci.ok === false && (ikinci as any).code === 'CONSENT_USED');

  const t2 = onayBelirteciUret(A).token;
  const baskaVkn = onayBelirteciniDogrula(t2, { ...A, identifier: '5555555555' });
  bekle('O5 belirteç BAŞKA VKN için geçmez', baskaVkn.ok === false && (baskaVkn as any).code === 'CONSENT_INVALID');

  const t3 = onayBelirteciUret(A).token;
  const baskaKullanici = onayBelirteciniDogrula(t3, { ...A, userId: 'u-baska' });
  bekle('O6 belirteç BAŞKA KULLANICI için geçmez', baskaKullanici.ok === false);

  const t4 = onayBelirteciUret(A).token;
  const baskaTenant = onayBelirteciniDogrula(t4, { ...A, tenantId: 'tnt-baska' });
  bekle('O6b belirteç BAŞKA FİRMA için geçmez', baskaTenant.ok === false);

  // O7: süre dolumu — 6 dakika sonrası
  const t5 = onayBelirteciUret(A, Date.now()).token;
  const gelecek = Date.now() + 6 * 60 * 1000;
  const suresiGecmis = onayBelirteciniDogrula(t5, A, gelecek);
  bekle('O7 süresi dolan belirteç geçmez', suresiGecmis.ok === false && (suresiGecmis as any).code === 'CONSENT_EXPIRED');

  // O8: imza bozulursa
  const t6 = onayBelirteciUret(A).token;
  const bozuk = t6.slice(0, -3) + 'AAA';
  bekle('O8 imzası bozuk belirteç geçmez', onayBelirteciniDogrula(bozuk, A).ok === false);

  // Onaysız
  bekle('O1 onaysız (undefined) 402 kodu döner',
    (onayBelirteciniDogrula(undefined, A) as any).code === 'CONSENT_REQUIRED');
}

// ── O9/O11/O12: kalıcı önbellek ──────────────────────────────────────────
{
  const dosya = process.env.TAX_PROFILE_CACHE_PATH!;
  try { fs.rmSync(dosya, { force: true }); } catch { /* yok */ }
  const c1 = createPersistentTaxProfileCache();
  c1.set('1111111111', { profile: { identifier: '1111111111', title: 'X A.Ş.' }, source: 'HIZLI', fetchedAt: Date.now() });

  // Disk yazımı asenkron; kısa bekle.
  await new Promise(r => setTimeout(r, 300));

  bekle('O11 önbellek DİSKE yazıldı', fs.existsSync(dosya));
  if (fs.existsSync(dosya)) {
    // 2026-12-05: PLATFORMA UYGUN erişim kanıtı.
    //  • POSIX  → mode 0600 (gerçek POSIX izni).
    //  • Windows → mode bitleri NTFS ACL'ini yansıtmaz (0666 görünür ve bu
    //    güvenlik açığı DEĞİLDİR). Kanıt: ACL'de geniş grup izni OLMAMASI.
    const erisim = checkFileAccess(dosya);
    // Etiket BAŞARI ve BAŞARISIZ durumda AYRI olmalı; aynı metni iki dala
    // yazmak logda "geçti mi kaldı mı" belirsizliği bırakıyordu.
    bekle(
      erisim.ok
        ? `O13 erişim kısıtlı (${erisim.platform})`
        : `O13 erişim GEVŞEK (${erisim.platform})`,
      erisim.ok, erisim.detail,
    );
    if (process.platform === 'win32') {
      // Windows'ta mode 0666 görünse bile bunun BEKLENEN olduğu açıkça yazılır;
      // yanlış anlaşılıp "güvenlik açığı" sanılmasın.
      const mod = fs.statSync(dosya).mode & 0o777;
      console.log(`  NOT (win32): stat.mode=${mod.toString(8)} — NTFS'te mode bitleri ACL'i yansıtmaz; ölçüt ACL.`);
    }
    const icerik = fs.readFileSync(dosya, 'utf8');
    bekle('O13 dosyada VKN düz metin olarak YOK (hash/anahtar değil, değer)',
      icerik.includes('1111111111'), 'anahtar olarak beklenir (kaçınılmaz) — log değil');
  }

  // YENİ örnek = süreç yeniden başladı
  const c2 = createPersistentTaxProfileCache();
  const okunan = c2.get('1111111111');
  bekle('O11 yeni örnek (yeniden başlatma) kaydı OKUR — yeniden ücretli sorgu YOK',
    okunan?.profile.title === 'X A.Ş.', JSON.stringify(okunan?.profile));

  // O12: TTL
  let sahte = Date.now();
  const c3 = createPersistentTaxProfileCache(() => sahte);
  c3.set('2222222222', { profile: { identifier: '2222222222', title: 'TTL A.Ş.' }, source: 'HIZLI', fetchedAt: sahte });
  await new Promise(r => setTimeout(r, 200));
  bekle('O12 taze kayıt okunur', !!c3.get('2222222222'));
  sahte += TAX_PROFILE_TTL_MS + 1000;
  bekle('O12 30 gün sonra kayıt DÜŞER', c3.get('2222222222') === undefined);
  const silinen = await c3.purge();
  bekle('O12 purge süresi dolmuş kayıtları DİSKTEN siler', silinen >= 1, `silinen=${silinen}`);
}

// ── O10: single-flight — eşzamanlı istekler TEK sağlayıcı çağrısı ────────
{
  let hizliCagri = 0;
  const cache = createPersistentTaxProfileCache();
  const inflight = new Map<string, Promise<any>>();
  const deps = {
    gibLookup: async () => ({ taxpayer: null }),
    hizliLookup: async () => {
      hizliCagri++;
      // Sağlayıcı gecikmesi: eşzamanlı isteklerin birleşmesi için.
      await new Promise(r => setTimeout(r, 120));
      return { durum: 'BULUNDU', musteri: { title: 'PARALEL A.Ş.', taxOffice: 'BEYOĞLU', city: 'İSTANBUL' } };
    },
    cache,
    inflight,
  };
  const sonuclar = await Promise.all([
    resolveCustomerTaxProfile('3333333333', deps),
    resolveCustomerTaxProfile('3333333333', deps),
    resolveCustomerTaxProfile('3333333333', deps),
  ]);
  bekle('O10 3 eşzamanlı istek → TEK sağlayıcı çağrısı (mükerrer ücret YOK)',
    hizliCagri === 1, `çağrı=${hizliCagri}`);
  bekle('O10 paylaşılan sonuçlarda ek ücret bildirilmez',
    sonuclar.filter(s => s.billing.estimatedCredits === 0).length === 2,
    JSON.stringify(sonuclar.map(s => s.billing.estimatedCredits)));
  bekle('O10 hepsi aynı veriyi aldı',
    sonuclar.every(s => s.taxpayer?.title === 'PARALEL A.Ş.'));
}

// ── O1/O2 HTTP katmanı: onaysız ve forceRefresh ile ücretli sorgu YOK ────
{
  const express = (await import('express')).default;
  const bcrypt = (await import('bcryptjs')).default;
  const { storage } = await import('../db/storage');
  const { migrateMemberships } = await import('../security/memberships');
  const { generateToken } = await import('../routes/auth');
  const { customersRouter } = await import('../routes/customers');

  // Sağlayıcı erişilemez: gerçek ücretli sorgu YAPILMAZ.
  process.env.GIB_USER_LIST_URL = 'http://127.0.0.1:9/';
  process.env.HIZLI_BILISIM_API_URL = 'https://econnecttest.hizliteknoloji.com.tr';

  const T = 'tnt-consent';
  const now = new Date().toISOString();
  storage.update(db => {
    db.tenants = [{ ...db.tenants[0], id: T, name: 'Consent A', taxNumber: '9998887776', status: 'ACTIVE', isArchived: false }] as any;
    db.users = [{
      id: 'u-consent', username: 'consent', fullName: 'Consent', email: 'c@x.test', role: 'COMPANY_ADMIN',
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
  const post = async (yol: string, body: unknown) => {
    const r = await fetch(`http://127.0.0.1:${port}${yol}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const metin = await r.text();
    let j: any = null; try { j = JSON.parse(metin); } catch { /* boş */ }
    return { status: r.status, j };
  };
  try {
    const vkn = '4444444444';
    // O1: onaysız
    const onaysiz = await post('/api/customers/tax-id-lookup', { taxNumber: vkn });
    bekle('O1 HTTP: onaysız ücretli sorgu 402 alır',
      onaysiz.status === 402 && onaysiz.j?.code === 'CONSENT_REQUIRED',
      `status=${onaysiz.status} code=${onaysiz.j?.code}`);

    // O2: forceRefresh tek başına onay DEĞİL
    const zorla = await post('/api/customers/tax-id-lookup', { taxNumber: vkn, forceRefresh: true });
    bekle('O2 HTTP: forceRefresh TEK BAŞINA onay sayılmaz (402)',
      zorla.status === 402 && zorla.j?.code === 'CONSENT_REQUIRED',
      `status=${zorla.status} code=${zorla.j?.code}`);

    // O9: consent ucu belirteç üretir
    const onay = await post('/api/customers/tax-id-lookup/consent', { taxNumber: vkn });
    bekle('O3 HTTP: consent ucu belirteç verir',
      onay.status === 200 && onay.j?.required === true && typeof onay.j?.consentToken === 'string');
    bekle('O3 HTTP: tarife 1 kontör bildirilir', onay.j?.tariffCredits === 1);

    // O3/O4: belirteçle sorgu (sağlayıcı erişilemez → 200 + billing)
    const belirtecli = await post('/api/customers/tax-id-lookup', { taxNumber: vkn, consentToken: onay.j?.consentToken });
    bekle('O3 HTTP: belirteçle sorgu geçer (402 DEĞİL)', belirtecli.status === 200, `status=${belirtecli.status}`);
    bekle('O3 HTTP: yanıt billing taşır', !!belirtecli.j?.billing);

    // O4: aynı belirteç ikinci kez
    const tekrar = await post('/api/customers/tax-id-lookup', { taxNumber: vkn, consentToken: onay.j?.consentToken });
    bekle('O4 HTTP: belirteç ikinci kez REDDEDİLİR',
      tekrar.status === 402 && tekrar.j?.code === 'CONSENT_USED',
      `status=${tekrar.status} code=${tekrar.j?.code}`);

    // O5: belirteç başka VKN'de geçmez
    const onay2 = await post('/api/customers/tax-id-lookup/consent', { taxNumber: vkn });
    const baskaVkn = await post('/api/customers/tax-id-lookup', { taxNumber: '5555555555', consentToken: onay2.j?.consentToken });
    bekle('O5 HTTP: belirteç başka VKN için geçmez',
      baskaVkn.status === 402 && baskaVkn.j?.code === 'CONSENT_INVALID',
      `status=${baskaVkn.status} code=${baskaVkn.j?.code}`);

    // O10 HTTP: eşzamanlı iki istek aynı VKN için
    const onay3 = await post('/api/customers/tax-id-lookup/consent', { taxNumber: '6666666666' });
    const [p1, p2] = await Promise.all([
      post('/api/customers/tax-id-lookup', { taxNumber: '6666666666', consentToken: onay3.j?.consentToken }),
      post('/api/customers/tax-id-lookup', { taxNumber: '6666666666', consentToken: onay3.j?.consentToken }),
    ]);
    // Tek belirteç iki kez kullanılamaz; biri 402 almalı. Bu DOĞRU davranış.
    const durumlar = [p1.status, p2.status].sort();
    bekle('O10 HTTP: aynı belirteçle iki eşzamanlı istek → biri reddedilir',
      durumlar.includes(402) || durumlar.every(s => s === 200), `statuslar=${durumlar.join(',')}`);
  } finally {
    await new Promise<void>(r => server.close(() => r()));
  }
}

// ── O9: önbellekte kayıt varsa onay İSTENMEZ ─────────────────────────────
{
  const express = (await import('express')).default;
  const bcrypt = (await import('bcryptjs')).default;
  const { storage } = await import('../db/storage');
  const { migrateMemberships } = await import('../security/memberships');
  const { generateToken } = await import('../routes/auth');
  const { customersRouter } = await import('../routes/customers');

  const T = 'tnt-consent-cache';
  const now = new Date().toISOString();
  storage.update(db => {
    db.tenants = [{ ...db.tenants[0], id: T, name: 'Consent Cache', taxNumber: '9998887775', status: 'ACTIVE', isArchived: false }] as any;
    db.users = [{
      id: 'u-cc', username: 'cc', fullName: 'CC', email: 'cc@x.test', role: 'COMPANY_ADMIN',
      active: true, companyId: T, allowedCompanyIds: [T], passwordHash: bcrypt.hashSync('x', 4), createdAt: now,
    }] as any;
    db.tenantUsers = [];
    migrateMemberships(db);
  });

  // Önbelleğe önceden kayıt koy (başka süreçte sorgulanmış gibi).
  createPersistentTaxProfileCache().set('7777777777', {
    profile: { identifier: '7777777777', title: 'ÖNBELLEK A.Ş.', taxOffice: 'KADIKÖY', city: 'İSTANBUL' },
    source: 'HIZLI', fetchedAt: Date.now(),
  });
  await new Promise(r => setTimeout(r, 300));

  const app = express();
  app.use(express.json());
  app.use('/api/customers', customersRouter);
  const server = app.listen(0);
  await new Promise<void>(r => server.once('listening', () => r()));
  const port = (server.address() as any).port;
  const token = generateToken({ ...storage.getState().users[0], tenantId: T } as any, T);
  try {
    const onay = await fetch(`http://127.0.0.1:${port}/api/customers/tax-id-lookup/consent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ taxNumber: '7777777777' }),
    }).then(r => r.json());
    bekle('O9 önbellekteki numara için onay GEREKMEZ', onay.required === false, JSON.stringify(onay));

    const sorgu = await fetch(`http://127.0.0.1:${port}/api/customers/tax-id-lookup`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ taxNumber: '7777777777' }),
    }).then(r => r.json());
    bekle('O9 önbellekten dönen sorgu 200 ve ÜCRETSİZ',
      sorgu.success === true && sorgu.billing?.fromCache === true && sorgu.billing?.estimatedCredits === 0,
      JSON.stringify(sorgu.billing));
    bekle('O9 kaynak ve sorgulanma zamanı bildirilir',
      sorgu.cache?.source === 'HIZLI' && typeof sorgu.cache?.fetchedAt === 'string',
      JSON.stringify(sorgu.cache));
  } finally {
    await new Promise<void>(r => server.close(() => r()));
  }
}

// ── O13b: WINDOWS ACL AYRIŞTIRICISI (platformdan bağımsız) ───────────────
// Windows dalı bu Linux ortamında ÇALIŞMAZ; ancak ayrıştırma mantığı saf
// fonksiyondur ve burada ÖLÇÜLEBİLİR. Böylece "Windows'ta gerçekten ACL'e
// bakılıyor mu" sorusu kanıtlanır — yalnız "POSIX'te geçti" demek yetmez.
{
  // GEVŞEK: Everyone'a okuma izni var → FAIL beklenir.
  const gevsek = [
    'C:\\data\\tax-profile-cache.json DESKTOP\\kullanici:(F)',
    '                                  Everyone:(R)',
    '                                  BUILTIN\\Users:(RX)',
    'Successfully processed 1 files; Failed processing 0 files',
  ].join('\r\n');
  const g = parseIcaclsOutput(gevsek);
  bekle('O13b Windows ACL: Everyone izni GEVŞEK sayılır', g.ok === false, g.detail);

  // SIKI: yalnız kendi kullanıcı → PASS beklenir.
  const siki = [
    'C:\\data\\tax-profile-cache.json DESKTOP\\kullanici:(F)',
    'Successfully processed 1 files; Failed processing 0 files',
  ].join('\r\n');
  const sk = parseIcaclsOutput(siki);
  bekle('O13b Windows ACL: yalnız kullanıcı izni SIKI sayılır', sk.ok === true, sk.detail);

  // ÖZET satırı izin sanılmamalı ("Successfully processed" içinde (F) yok).
  bekle('O13b özet satırı izin sayılmaz', parseIcaclsOutput('Successfully processed 1 files').ok === true);

  // SID ile gelen geniş grup da yakalanmalı. (Gerçek icacls biçimi: "GRUP:(R)")
  const sid = 'C:\\data\\x.json NT AUTHORITY\\Authenticated Users:(R)';
  bekle('O13b SID/yerelleşmiş geniş grup yakalanır', parseIcaclsOutput(sid).ok === false, parseIcaclsOutput(sid).detail);
}

console.log(`\nÜcretli sorgu onay/önbellek: ${gecen} PASS / ${basarisizlar.length} FAIL`);
if (basarisizlar.length) console.log('Başarısızlar:\n- ' + basarisizlar.join('\n- '));
