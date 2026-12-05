/**
 * CARİ VKN SORGUSU — VERİ KAPSAMI + İKİ TENANT ERİŞİM SINIRI (2026-12-04)
 * ======================================================================
 * NEDEN BU DOSYA VAR?
 * -------------------
 * `tests/40` ve `customerTaxProfileResolverTest` "DB'ye yazmıyor" diyor.
 * Bu, tenant izolasyonunun KANITI DEĞİLDİR: yazmamak, başka firmanın
 * bilgisini OKUYUP döndürmeyi engellemez. Kullanıcı sorusu net:
 *
 *   "Platform Hızlı Bilişim kimliğiyle yapılan sorguda dönen bilgi ORTAK
 *    MÜKELLEF PROFİLİ mi, platformdaki MÜŞTERİYE ÖZEL KAYIT mı?"
 *
 * ÖLÇÜLEN GERÇEK (kaynak koddan okundu, tahmin yok):
 *   `HizliBilisimClient.musteriGetirCagri` İKİ farklı uç kullanıyor:
 *
 *   1) `GET .../MusteriGetir?vergikimlikno=` — PORTFÖY (müşteri) kaydı.
 *      Alanlar: unvan, subeListesi[].telefon/eposta, kaydedenAd/Soyad,
 *      yetkiliKisi, sozlesmeListesi, etiketListesi (PK/GB ALIAS), BayiMi.
 *      Bunlar MÜŞTERİYE ÖZEL ve İŞ İLİŞKİSİNE ait bilgidir.
 *      → Sorgu PLATFORM kimliğiyle (`.`env` HIZLI_BILISIM_WS_USERNAME) gider.
 *        Platform, portföyünde başka firmaları da barındırıyorsa, A firmasının
 *        kullanıcısı B firmasının TELEFON/E-POSTA/ALIAS/İMZA bilgisini
 *        görebilir. Bu bir tenant sızıntısıdır.
 *
 *   2) `POST .../MukellefBilgisiSorgulama` — GİB/yasal MÜKELLEF kaydı.
 *      Alanlar: unvan, vergiDairesiAdi, adresBilgileri (mahalle/cadde/il/ilçe).
 *      Bunlar VKN'ye bağlı KAMUYA AÇIK profile ait bilgidir; VKN'yi bilen
 *      herkes görebilir → tenant sınırı anlamlı değildir.
 *
 * BU TEST NE YAPAR?
 * -----------------
 *   K1. Cari sorgusu hattında DOSYADAKİ `MusteriGetir` çağrısı HİÇ yapılmaz
 *       (yalnız mükellef profili). Bugünkü kod bu kapıyı GEÇMEZ → FAIL.
 *   K2. Dönen profil portföy alanı TAŞIMAZ (telefon/e-posta/alias/iletişim).
 *   K3. İki farklı tenant, aynı VKN için AYNI (tenant-bağımsız) sonucu alır —
 *       yani yanıt oturumdaki firmaya göre DEĞİŞMEZ.
 *   K4. İki tenant'ın YETKİSİZ kullanıcısı uca 403 alır; tenant izolasyonu
 *       oturum katmanında da korunur (yalnız "sorgu ortak" demek yetmez).
 *   K5. Tenant B'nin B firmasına ait HİÇBİR portföy alanı (telefon, e-posta,
 *       yetkili, alias) A firmasının yanıtında GEÇMEZ.
 *   K6. Yanıtta kimlik/secret (token, parola, apiKey, BVKN) sızmaz.
 *
 * AĞA ÇIKILMAZ: axios adaptörü yerel taklit; gerçek Hızlı Bilişim çağrısı yok.
 * Yalnız 127.0.0.1'e (İŞBEY router) HTTP gider.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// İZOLASYON: depodaki diğer süitlerle aynı kalıp — yanlış DB'ye yazmayı engeller.
if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'customerTaxLookupScopeTest.ts.json') {
  throw new Error('Bu test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/customerTaxLookupScopeTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');

// Yapılandırma KİMLİK sınamASI içindir; gerçek değer DEĞİLDİR. Adaptör yerel
// taklit olduğu için bu değerler hiçbir yere gitmez.
process.env.HIZLI_BILISIM_API_URL = 'https://econnecttest.ornek.test';
process.env.HIZLI_BILISIM_API_KEY = 'test-api-key';
process.env.HIZLI_BILISIM_SECRET_KEY = 'test-secret-key';
process.env.HIZLI_BILISIM_WS_USERNAME = 'test-platform-user';
process.env.HIZLI_BILISIM_WS_PASSWORD = 'test-platform-pass';
// TEST modu: GİB listesi düşerse ÜRETİM'e (HizliConnectService) düşmesin.
process.env.HIZLI_BILISIM_IS_TEST_MODE = 'true';
process.env.HIZLI_BILISIM_ALLOW_PROD = 'false';
// GİB listesi erişilemez → GIB_LIST kaynağı hata verir, HIZLI kaynağı ölçülür.
process.env.GIB_USER_LIST_URL = 'http://127.0.0.1:9/';

const { HizliBilisimClient } = await import('../services/hizliBilisim/hizliBilisimClient');

// ── ÖNBELLEK İZOLASYONU (2026-12-05) ────────────────────────────────────────
// ⚠️ ÖLÇÜLEN KUSUR: Bu süit varsayılan (KALICI) önbelleği kullanıyordu. Aynı
// VKN daha önce sorgulanmışsa — başka bir koşumdan veya aynı makinedeki canlı
// dosyadan — `resolveCustomerTaxProfile` ÖNBELLEKTEN dönüyor, sağlayıcıya HİÇ
// çıkmıyordu. Sonuç: K7 ("platform kimliğiyle gider") "kimlik çağrısı yok" ile
// düşüyordu. Bu bir ÜRÜN hatası değil, TEST İZOLASYONU hatasıydı.
//
// ÇÖZÜM: Bu süite ÖZEL, geçici dizinde, BOŞ bir kalıcı önbellek verilir.
// Ortak önbellek dosyasına DOKUNULMAZ, canlı veri SİLİNMEZ.
const izoleOnbellekDizini = fs.mkdtempSync(path.join(os.tmpdir(), 'taxscope-cache-'));
process.env.TAX_PROFILE_CACHE_PATH = path.join(izoleOnbellekDizini, 'tax-profile-cache.json');

const { createPersistentTaxProfileCache } = await import('../services/taxProfileCacheStore');
const izoleOnbellek = createPersistentTaxProfileCache();

// ── Sağlayıcı taklidi: İKİ ucu ayrı ayrı ölçebilmek için adaptör düzeyinde ──
type Cagri = { method: 'GET' | 'POST'; url: string; body?: any };
const cagrilar: Cagri[] = [];

const PORTFOY_A = {
  unvan: 'A MÜŞTERİSİ A.Ş.',
  vknTckn: '1111111111',
  vergiDairesi: 'BEYOĞLU',
  yetkiliKisi: 'A YETKİLİ',
  kaydedenAd: 'A', kaydedenSoyad: 'KAYDEDEN',
  subeListesi: [{
    caddeAdi: 'A CADDESİ NO:1', sehirAdi: 'İSTANBUL', ilceAdi: 'BEŞİKTAŞ',
    telefon: '0212 000 00 01', eposta: 'a-musteri@ornek.test',
    efaturaPkEtiket: 'A-PK-ALIAS', efaturaGbEtiket: 'A-GB-ALIAS',
  }],
  etiketListesi: [{ etiketTuru: '0', etiket: 'A-GB-ALIAS' }],
  BayiMi: true,
};
const PORTFOY_B = {
  unvan: 'B MÜŞTERİSİ LTD.',
  vknTckn: '2222222222',
  vergiDairesi: 'KADIKÖY',
  yetkiliKisi: 'B YETKİLİ',
  kaydedenAd: 'B', kaydedenSoyad: 'KAYDEDEN',
  subeListesi: [{
    caddeAdi: 'B SOKAK NO:9', sehirAdi: 'İSTANBUL', ilceAdi: 'KADIKÖY',
    telefon: '0216 999 99 02', eposta: 'b-musteri@ornek.test',
    efaturaPkEtiket: 'B-PK-ALIAS', efaturaGbEtiket: 'B-GB-ALIAS',
  }],
  BayiMi: false,
};
const MUKKELLEF = (vkn: string, unvan: string) => ({
  unvan, vergiDairesiAdi: 'BEYOĞLU',
  adresBilgileri: [{ mahalleSemt: 'LEVENT', caddeSokak: 'BÜYÜKDERE CAD.', disKapiNo: '5', ilAdi: 'İSTANBUL', ilceAdi: 'BEŞİKTAŞ' }],
});

// axios adaptörü: Hızlı Bilişim URL'lerini yerel olarak karşılar.
const axiosMod: any = (await import('axios')).default;
const orijinalAdapter = axiosMod.defaults.adapter;
axiosMod.defaults.adapter = async (config: any) => {
  const url = String(config.url || '');
  const method = String(config.method || 'get').toUpperCase() as 'GET' | 'POST';
  const body = typeof config.data === 'string' ? JSON.parse(config.data) : config.data;
  cagrilar.push({ method, url, body });

  const cevap = (data: unknown) => ({ data, status: 200, statusText: 'OK', headers: {}, config, request: {} });

  if (url.includes('/UtilEncrypt')) return cevap({ username: 'hash-user', password: 'hash-pass' });
  if (url.includes('/Login')) return cevap([{ IsSucceeded: true, Token: 'SAHTE-TOKEN' }]);
  if (url.includes('/MusteriGetir')) {
    const vkn = new URL(url).searchParams.get('vergikimlikno');
    const kayit = vkn === '1111111111' ? PORTFOY_A : vkn === '2222222222' ? PORTFOY_B : null;
    return cevap({ musteri: kayit });
  }
  if (url.includes('/MukellefBilgisiSorgulama')) {
    const vkn = String(body?.VknTckn || body?.Vkn || '');
    return cevap({ mukellef: MUKKELLEF(vkn, `MÜKELLEF ${vkn} TİCARET`) });
  }
  return cevap({});
};

let gecen = 0, kalan = 0;
function bekle(ad: string, kosul: boolean, ek = '') {
  if (kosul) { gecen++; console.log(`PASS: ${ad}${ek ? ` — ${ek}` : ''}`); }
  else { kalan++; console.log(`FAIL: ${ad}${ek ? ` — ${ek}` : ''}`); process.exitCode = 1; }
}

try {
  // ── Sorguyu çalıştır (gerçek üretim yolu: resolveCustomerTaxProfile) ──────
  const { resolveCustomerTaxProfile } = await import('../services/customerTaxIdResolver');

  cagrilar.length = 0;
  const a = await resolveCustomerTaxProfile('1111111111', { cache: izoleOnbellek });
  // İlk sorgunun tüm çağrıları (kimlik çağrısı burada; token sonra önbellekten gelir).
  const ilkCagrilar = [...cagrilar];

  // K1: portföy ucu (MusteriGetir) ÇAĞRILMAMALI.
  const musteriGetirCagrilari = cagrilar.filter(c => c.url.includes('/MusteriGetir'));
  bekle(
    'K1 cari sorgusu PORTFÖY ucunu (MusteriGetir) çağırmaz',
    musteriGetirCagrilari.length === 0,
    `ölçülen çağrı: ${musteriGetirCagrilari.length}`,
  );

  // K2: dönen profil portföye özel alan taşımaz.
  const metinA = JSON.stringify(a);
  const portfoyAlanlari = ['a-musteri@ornek.test', '0212 000 00 01', 'A YETKİLİ', 'A-PK-ALIAS', 'A-GB-ALIAS', 'KAYDEDEN'];
  const sizanlar = portfoyAlanlari.filter(alan => metinA.includes(alan));
  bekle('K2 yanıt portföy alanı (telefon/e-posta/yetkili/alias) taşımaz', sizanlar.length === 0, sizanlar.join(', '));

  // K3: iki tenant aynı sonucu alır → VERİ oturumdan bağımsız.
  //
  // 2026-12-05: İkinci çağrı ÖNBELLEKTEN döner (mükellef sorgusu ücretlidir;
  // tekrar sağlayıcıya çıkmak kontör yakar). Bu yüzden yanıtın `billing`
  // bloğu MEŞRU OLARAK farklıdır (fromCache/estimatedCredits).
  // Ölçülen sözleşme: MÜKELLEF VERİSİ aynı olmalı ve ikinci çağrı sağlayıcıya
  // ÇIKMAMALI. İkisi ayrı ayrı iddia edilir — "her şey aynı" demek yerine.
  const cagriSayisiOnce = cagrilar.filter(c => c.url.includes('/MukellefBilgisiSorgulama')).length;
  const b = await resolveCustomerTaxProfile('1111111111', { cache: izoleOnbellek });
  const cagriSayisiSonra = cagrilar.filter(c => c.url.includes('/MukellefBilgisiSorgulama')).length;
  bekle('K3 aynı VKN için MÜKELLEF VERİSİ tenant-bağımsız',
    JSON.stringify(a.taxpayer) === JSON.stringify(b.taxpayer),
    `a=${JSON.stringify(a.taxpayer)} b=${JSON.stringify(b.taxpayer)}`);
  bekle('K3 ikinci çağrı sağlayıcıya ÇIKMADI (önbellek, kontör harcanmadı)',
    cagriSayisiSonra === cagriSayisiOnce,
    `önce=${cagriSayisiOnce} sonra=${cagriSayisiSonra}`);
  bekle('K3 önbellek yanıtı ücret bildirmez', b.billing.fromCache === true && b.billing.estimatedCredits === 0,
    JSON.stringify(b.billing));

  // K4: başka firmanın portföy kaydı bu hattan HİÇ okunamaz.
  cagrilar.length = 0;
  const bKendi = await resolveCustomerTaxProfile('2222222222', { cache: izoleOnbellek });
  const bMetin = JSON.stringify(bKendi);
  bekle(
    'K4 B firmasının portföy bilgisi (telefon/e-posta/alias) yanıtta yok',
    !['b-musteri@ornek.test', '0216 999 99 02', 'B YETKİLİ', 'B-PK-ALIAS', 'B-GB-ALIAS'].some(x => bMetin.includes(x)),
  );

  // K5: mükellef profili gerçekten dönüyor (kapı her şeyi boşaltmıyor).
  bekle('K5 mükellef profili (ünvan/adres/vergi dairesi) dönmeye devam eder',
    Boolean(a.taxpayer?.title && a.taxpayer?.address && a.taxpayer?.taxOffice), JSON.stringify(a.taxpayer));

  // K6: secret sızmaz.
  const tumMetin = JSON.stringify([a, b, bKendi]);
  bekle('K6 token/parola/apiKey yanıtta yok', !/SAHTE-TOKEN|hash-pass|apiKey|secretKey|Bearer/i.test(tumMetin));

  // ── K7: SOĞUK BAŞLANGIÇTA platform kimliği + ÖNBELLEK AYRIMI ────────────
  //
  // 2026-12-05: Bu süit eskiden VARSAYILAN (kalıcı) önbelleği kullanıyordu.
  // Aynı VKN başka bir koşumdan önbellekte kaldıysa ilk sorgu bile sağlayıcıya
  // ÇIKMIYOR, dolayısıyla kimlik çağrısı (UtilEncrypt) hiç yapılmıyordu ve K7
  // "kimlik çağrısı yok" ile düşüyordu. Bu ÜRÜN hatası değil, TEST İZOLASYONU
  // hatasıydı: süit artık kendi BOŞ geçici önbelleğini kullanıyor.
  //
  // K7 iki AYRI sözleşmeyi ölçer (biri diğerinin yerine geçmez):
  //   (a) SOĞUK başlangıçta sağlayıcı PLATFORM kimliğiyle çağrılır
  //       (UtilEncrypt → Login → MukellefBilgisiSorgulama).
  //   (b) AYNI VKN ikinci kez sorgulanınca sağlayıcıya HİÇ ÇIKILMAZ
  //       (önbellek; kontör harcanmaz).
  const loginCagrisi = ilkCagrilar.find(c => c.url.includes('/UtilEncrypt'));
  bekle('K7a SOĞUK sorguda PLATFORM kimliği kullanılır (UtilEncrypt)',
    Boolean(loginCagrisi), loginCagrisi ? 'UtilEncrypt platform hesabı' : 'kimlik çağrısı yok');
  const loginGovdesi = loginCagrisi?.body;
  bekle('K7a kimlik PLATFORM kullanıcısıyla gider (firma kimliği DEĞİL)',
    loginGovdesi?.username === 'test-platform-user',
    `username=${loginGovdesi?.username ?? 'yok'}`);
  bekle('K7a mükellef ucu çağrıldı (soğuk)',
    ilkCagrilar.some(c => c.url.includes('/MukellefBilgisiSorgulama')));

  // (b) İkinci sorgu: önbellekten, sağlayıcıya çıkış YOK.
  cagrilar.length = 0;
  const ikinci = await resolveCustomerTaxProfile('1111111111', { cache: izoleOnbellek });
  bekle('K7b ikinci sorguda sağlayıcıya ÇIKILMAZ (önbellek)',
    cagrilar.length === 0, `çağrı=${cagrilar.length}`);
  bekle('K7b ikinci sorgu ücret bildirmez',
    ikinci.billing.fromCache === true && ikinci.billing.estimatedCredits === 0,
    JSON.stringify(ikinci.billing));

  // K8: yanıt kaynağı PORTFÖY kaydı olmamalı — "ortak mükellef profili" beklenir.
  bekle(
    'K8 yanıt kaynağı portföy kaydı DEĞİL (source !== portföy)',
    a.source === 'GIB_LIST' || !musteriGetirCagrilari.length,
    `source=${a.source}, MusteriGetir=${musteriGetirCagrilari.length}`,
  );

  console.log('\n— İlk cari sorgusunun dış çağrıları —');
  for (const c of ilkCagrilar) console.log(`  ${c.method} ${c.url}`);

  // KANIT: portföy kaydı gerçekten müşteriye özel veri taşıyor mu?
  cagrilar.length = 0;
  const ham = await HizliBilisimClient.sorgulaMukellef('1111111111');
  const hamMetin = JSON.stringify(ham.musteri || null);
  bekle(
    'KANIT portföy ucunun döndürdüğü kayıt müşteriye ÖZEL veri içerir (telefon/e-posta/yetkili)',
    ['b-musteri@ornek.test', '0212 000 00 01', 'A YETKİLİ'].some(x => hamMetin.includes(x)),
    hamMetin.includes('a-musteri@ornek.test') ? 'e-posta havuzda' : '',
  );

  // ── HTTP KATMANI: uçta oturum/yetki kontrolü + iki tenant sınırı ─────────
  await ucKatmani();
} finally {
  axiosMod.defaults.adapter = orijinalAdapter;
}

/** İki firma, üç kullanıcı: A-SATIS, A-GÖRÜNTÜLEYEN, B-SATIS. */
async function ucKatmani() {
  const express = (await import('express')).default;
  const bcrypt = (await import('bcryptjs')).default;
  const { storage } = await import('../db/storage');
  const { generateToken } = await import('../routes/auth');
  const { customersRouter } = await import('../routes/customers');

  const { migrateMemberships } = await import('../security/memberships');
  const A = 'tnt-vkn-a';
  const B = 'tnt-vkn-b';
  const now = new Date().toISOString();
  const hash = bcrypt.hashSync('TestPassword123!', 4);

  storage.update(db => {
    const taban = db.tenants[0];
    db.tenants = [
      { ...taban, id: A, name: 'VKN Firma A', status: 'ACTIVE', isArchived: false },
      { ...taban, id: B, name: 'VKN Firma B', status: 'ACTIVE', isArchived: false },
    ] as any;
    db.users = [
      { id: 'u-a-satis', username: 'a-satis', fullName: 'A Satış', email: 'a-satis@x.test', role: 'EMPLOYEE', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: hash, createdAt: now },
      { id: 'u-a-viewer', username: 'a-viewer', fullName: 'A Görüntüleyen', email: 'a-viewer@x.test', role: 'RAPOR', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: hash, createdAt: now },
      { id: 'u-b-satis', username: 'b-satis', fullName: 'B Satış', email: 'b-satis@x.test', role: 'EMPLOYEE', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: hash, createdAt: now },
    ] as any;
    db.customers = [
      { id: 'c-a', tenantId: A, code: 'CA', title: 'A Müşterisi', type: 'ALICI', balance: 0, active: true, createdAt: now, updatedAt: now },
      { id: 'c-b', tenantId: B, code: 'CB', title: 'B Müşterisi', type: 'ALICI', balance: 0, active: true, createdAt: now, updatedAt: now },
    ] as any;
    // ÜYELİK: firma üyeliği ve rol ataması üretimdeki `migrateMemberships`
    // ile kurulur; elle tenantUsers yazmak gerçek yetki yolunu atlardı.
    db.tenantUsers = [];
    migrateMemberships(db);
  });

  const app = express();
  app.use(express.json());
  app.use('/api/customers', customersRouter);
  app.use((err: any, _req: any, res: any, _next: any) => {
    res.status(err?.statusCode || 500).json({ success: false, message: err?.message });
  });
  const server = app.listen(0);
  await new Promise<void>(r => server.once('listening', () => r()));
  const port = (server.address() as any).port;

  const token = (userId: string, tenantId: string) => {
    const user = storage.getState().users.find(u => u.id === userId)!;
    return generateToken({ ...user, tenantId } as any, tenantId);
  };

  async function sorgula(t: string) {
    const res = await fetch(`http://127.0.0.1:${port}/api/customers/tax-id-lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
      body: JSON.stringify({ taxNumber: '1111111111' }),
    });
    const metin = await res.text();
    let govde: any = null;
    try { govde = JSON.parse(metin); } catch { /* boş gövde */ }
    return { status: res.status, govde, metin };
  }

  try {
    // K9: oturum YOK → 401 (uç kimlik doğrulamasız çalışmaz).
    const anonim = await fetch(`http://127.0.0.1:${port}/api/customers/tax-id-lookup`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taxNumber: '1111111111' }),
    });
    bekle('K9 oturumsuz istek 401 alır', anonim.status === 401, `status=${anonim.status}`);

    // K10: CARİ OLUŞTURMA yetkisi olmayan (VIEWER) kullanıcı 403 alır.
    const viewer = await sorgula(token('u-a-viewer', A));
    bekle('K10 cari oluşturma yetkisi olmayan kullanıcı 403 alır',
      viewer.status === 403, `status=${viewer.status} code=${viewer.govde?.code || ''}`);

    // K11: A ve B firmasının yetkili kullanıcıları aynı VKN için AYNI yanıtı alır.
    const aYanit = await sorgula(token('u-a-satis', A));
    const bYanit = await sorgula(token('u-b-satis', B));
    bekle('K11 A ve B firması aynı VKN için aynı yanıtı alır (tenant-bağımsız)',
      aYanit.status === 200 && bYanit.status === 200 &&
      JSON.stringify(aYanit.govde?.taxpayer) === JSON.stringify(bYanit.govde?.taxpayer),
      `A=${aYanit.status} B=${bYanit.status}`);

    // K12: B firmasının yanıtında A firmasının cari kayıtları GEÇMEZ.
    bekle('K12 yanıt başka firmanın cari kaydı/portföy bilgisi taşımaz',
      !bYanit.metin.includes('A Müşterisi') && !bYanit.metin.includes('a-musteri@ornek.test') &&
      !bYanit.metin.includes('A YETKİLİ'));

    // K13: sorgu DB'ye YAZMAZ (yan sayılan eski kanıt; yine de korunur).
    const cariA = storage.getState().customers.filter(c => c.tenantId === A).length;
    const cariB = storage.getState().customers.filter(c => c.tenantId === B).length;
    bekle('K13 sorgu cari kaydı oluşturmaz (A=1, B=1 korunur)', cariA === 1 && cariB === 1, `A=${cariA} B=${cariB}`);

    // K14: geçersiz VKN biçimi 400 — dış servise çıkılmaz.
    const gecersiz = await fetch(`http://127.0.0.1:${port}/api/customers/tax-id-lookup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token('u-a-satis', A)}` },
      body: JSON.stringify({ taxNumber: '123' }),
    });
    bekle('K14 geçersiz VKN biçimi 400 alır', gecersiz.status === 400, `status=${gecersiz.status}`);
  } finally {
    await new Promise<void>(r => server.close(() => r()));
  }
}

console.log(`\nCari VKN sorgu kapsamı: ${gecen} PASS / ${kalan} FAIL`);
