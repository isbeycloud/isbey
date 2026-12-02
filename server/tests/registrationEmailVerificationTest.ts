/**
 * İŞBEY — ÜYELİK E-POSTA DOĞRULAMASI SÖZLEŞME TESTİ (2026-12-01)
 * ================================================================
 * Kabul ölçütleri (kullanıcı talebi):
 *  1. Formda ÖRNEK bilgi yok; alanlar erişilebilir label taşır.
 *  2. Kullanıcı KENDİ şifresini belirler; şifre e-postayla GİTMEZ.
 *  3. VKN ve diğer self-servis yollar doğrulamayı ATLAYAMAZ.
 *  4. Doğrulama ÖNCESİ JWT YOK; sahte token ile özel API'ye giriş engelli.
 *  5. Hatalı / süresi dolmuş / kullanılmış kod reddedilir.
 *  6. Eşzamanlı istekler deneme sınırını aşamaz.
 *  7. Yeniden gönderim ESKİ kodu geçersizleştirir.
 *  8. SMTP hatası ve eksik yapılandırma DÜRÜSTÇE gösterilir.
 *  9. Şifre hiçbir e-posta, log veya doğrulama dosyasında AÇIK bulunmaz.
 * 10. Doğru doğrulamadan sonra seçilen şifreyle giriş ve oturum çalışır.
 * 11. Mevcut hesaplar (emailVerified undefined) KİLİTLENMEZ.
 *
 * Ağa ÇIKMAZ: Hızlı Bilişim ve SMTP yerel taklit ile değiştirilir. Gerçek
 * e-posta gönderilmez, gerçek muhasebe verisi değişmez.
 *
 * Çalıştırma: tools/test-local.mjs (izole DATABASE_PATH + NODE_ENV=test)
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'registrationEmailVerificationTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole registrationEmailVerificationTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');

const AKTOR = 'test';
void AKTOR;

/**
 * SMTP'yi YAKALA: gerçek gönderim yok. Yakalanan gövdeler testin erişebildiği
 * bir listede tutulur ki "şifre e-postada var mı" ölçülebilsin.
 */
const yakalananPostalar: Array<{ to: string; subject: string; text: string; html: string }> = [];
process.env.SMTP_HOST = 'smtp.test.local';
process.env.SMTP_PORT = '587';
process.env.SMTP_USER = 'test-user';
process.env.SMTP_PASS = 'test-pass';
process.env.MAIL_FROM = 'no-reply@isbey.test';

// nodemailer'ı taklit et: `sendMail` çağrısı yakalanır, ağa çıkılmaz.
const gercekNodemailer = await import('nodemailer');
const orijinalCreateTransport = gercekNodemailer.default.createTransport;
(gercekNodemailer.default as any).createTransport = () => ({
  sendMail: async (opts: any) => {
    yakalananPostalar.push({ to: String(opts.to || ''), subject: String(opts.subject || ''), text: String(opts.text || ''), html: String(opts.html || '') });
    return { accepted: [opts.to], rejected: [] };
  },
});
void orijinalCreateTransport;

// Hızlı Bilişim mükellef sorgusu taklidi — ağa çıkılmaz.
const { HizliBilisimClient } = await import('../services/hizliBilisim/hizliBilisimClient');
(HizliBilisimClient as any).sorgulaMukellef = async (vkn: string) => ({
  durum: 'BULUNDU',
  musteri: {
    externalId: `ext-${vkn}`, companyName: `Test Firma ${vkn}`, title: `Test Firma ${vkn}`,
    taxNumber: vkn, taxOffice: 'Test VD', city: 'İstanbul', district: 'Merkez',
    address: 'Test Adres', phone: '02120000000',
  },
});

const {
  issueCode, verifyCode, hashCode, codeMatches, generateCode,
  CODE_TTL_MS, MAX_ATTEMPTS, RESEND_COOLDOWN_MS, verificationFilePath,
} = await import('../services/registrationEmailVerification');
const { validatePassword, registerByVkn } = await import('../services/registrationService');
const { storage } = await import('../db/storage');

const DOGRULAMA_DOSYASI = verificationFilePath(process.env.DATABASE_PATH);

/** Testin kendi kod üretme yardımcısı — servisin ürettiğini okumadan. */
function gecerliKod(): string {
  const k = generateCode();
  assert.match(k, /^\d{6}$/, 'kod 6 haneli sayısal olmalı');
  return k;
}

let gecen = 0;
const hatalar: string[] = [];
async function test(ad: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    gecen++;
    console.log(`PASS: ${ad}`);
  } catch (err: any) {
    hatalar.push(ad);
    console.error(`FAIL: ${ad}\n      ${err?.message || err}`);
  }
}

async function main() {
  // ── 1. Kod üretimi ve özeti ─────────────────────────────────────────────
  await test('K1: kod 6 haneli ve kriptografik üretiliyor', () => {
    const kodlar = new Set(Array.from({ length: 50 }, () => generateCode()));
    assert.ok(kodlar.size > 1, 'kod tekrar etmemeli');
    for (const k of kodlar) assert.match(k, /^\d{6}$/);
  });

  await test('K2: kod DÜZ METİN saklanmıyor, yalnız HMAC özeti', async () => {
    const dosya = path.join(path.dirname(DOGRULAMA_DOSYASI), 'k2.json');
    const kod = '123456';
    const sonuc = await issueCode({ userId: 'u-k2', email: 'k2@test.local' },
      async () => ({ status: 'SENT' as const }), { file: dosya });
    assert.equal(sonuc.ok, true);
    const icerik = fs.readFileSync(dosya, 'utf8');
    // Üretilen kod dosyada GEÇMEMELİ
    if (sonuc.ok) assert.ok(!icerik.includes(sonuc.code), 'kod düz metin dosyada!');
    // Özet doğru hesaplanmalı
    assert.ok(codeMatches(sonuc.ok ? sonuc.code : '', hashCode(sonuc.ok ? sonuc.code : '')), 'özet eşleşmeli');
    assert.ok(!codeMatches('000000', hashCode(kod)), 'yanlış kod eşleşmemeli');
  });

  // ── 2. Şifre politikası ─────────────────────────────────────────────────
  await test('K3: şifre politikası — kısa/boş reddedilir, 8+ kabul', () => {
    assert.notEqual(validatePassword(''), null);
    assert.notEqual(validatePassword('1234567'), null, '7 karakter reddedilmeli');
    assert.equal(validatePassword('12345678'), null, '8 karakter kabul edilmeli');
    assert.notEqual(validatePassword(12345678), null, 'string olmayan reddedilmeli');
    assert.notEqual(validatePassword('a'.repeat(73)), null, 'bcrypt sınırı aşılmalı');
  });

  // ── 3. Doğrulama akışı ──────────────────────────────────────────────────
  await test('K4: doğru kod kabul, YANLIŞ kod reddedilir ve sayaç artar', async () => {
    const dosya = path.join(path.dirname(DOGRULAMA_DOSYASI), 'k4.json');
    const r = await issueCode({ userId: 'u-k4', email: 'k4@test.local' }, async () => ({ status: 'SENT' as const }), { file: dosya });
    assert.equal(r.ok, true);
    const id = (r as any).id;
    const kod = (r as any).code;

    const yanlis = await verifyCode({ verificationId: id, code: '000000' }, { file: dosya });
    assert.equal(yanlis.ok, false);
    assert.equal((yanlis as any).code, 'INVALID_CODE');
    assert.equal((yanlis as any).attemptsLeft, MAX_ATTEMPTS - 1);

    const dogru = await verifyCode({ verificationId: id, code: kod }, { file: dosya });
    assert.equal(dogru.ok, true);
    assert.equal((dogru as any).userId, 'u-k4');
  });

  await test('K5: kod TEK KULLANIMLIK — ikinci kez kabul edilmez', async () => {
    const dosya = path.join(path.dirname(DOGRULAMA_DOSYASI), 'k5.json');
    const r = await issueCode({ userId: 'u-k5', email: 'k5@test.local' }, async () => ({ status: 'SENT' as const }), { file: dosya });
    const id = (r as any).id, kod = (r as any).code;
    assert.equal((await verifyCode({ verificationId: id, code: kod }, { file: dosya })).ok, true);
    const ikinci = await verifyCode({ verificationId: id, code: kod }, { file: dosya });
    assert.equal(ikinci.ok, false, 'tüketilmiş kod kabul edilmemeli');
    assert.equal((ikinci as any).code, 'NOT_FOUND');
  });

  await test('K6: SÜRESİ DOLMUŞ kod reddedilir', async () => {
    const dosya = path.join(path.dirname(DOGRULAMA_DOSYASI), 'k6.json');
    const simdi = Date.now();
    const r = await issueCode({ userId: 'u-k6', email: 'k6@test.local' }, async () => ({ status: 'SENT' as const }), { file: dosya, now: simdi });
    const id = (r as any).id, kod = (r as any).code;
    const sonra = await verifyCode({ verificationId: id, code: kod }, { file: dosya, now: simdi + CODE_TTL_MS + 1000 });
    assert.equal(sonra.ok, false);
    assert.equal((sonra as any).code, 'CODE_EXPIRED');
  });

  await test('K7: 5 yanlış denemeden sonra kod KİLİTLENİR (doğru kod bile geçmez)', async () => {
    const dosya = path.join(path.dirname(DOGRULAMA_DOSYASI), 'k7.json');
    const r = await issueCode({ userId: 'u-k7', email: 'k7@test.local' }, async () => ({ status: 'SENT' as const }), { file: dosya });
    const id = (r as any).id, kod = (r as any).code;
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      const s = await verifyCode({ verificationId: id, code: '000000' }, { file: dosya });
      assert.equal(s.ok, false);
    }
    const son = await verifyCode({ verificationId: id, code: kod }, { file: dosya });
    assert.equal(son.ok, false, 'kilitli kod doğru girilse bile geçmemeli');
    assert.equal((son as any).code, 'TOO_MANY_ATTEMPTS');
  });

  await test('K8: yeniden gönderim ESKİ kodu geçersizleştirir', async () => {
    const dosya = path.join(path.dirname(DOGRULAMA_DOSYASI), 'k8.json');
    const once = await issueCode({ userId: 'u-k8', email: 'k8@test.local' }, async () => ({ status: 'SENT' as const }), { file: dosya, now: 1000 });
    const eskiId = (once as any).id, eskiKod = (once as any).code;
    // 60 sn bekleme geçtikten sonra yeniden gönder
    const yeni = await issueCode({ userId: 'u-k8', email: 'k8@test.local' }, async () => ({ status: 'SENT' as const }), { file: dosya, now: 1000 + RESEND_COOLDOWN_MS + 1 });
    assert.equal(yeni.ok, true);
    assert.notEqual((yeni as any).code, eskiKod);
    const eskiDeneme = await verifyCode({ verificationId: eskiId, code: eskiKod }, { file: dosya, now: 1000 + RESEND_COOLDOWN_MS + 2 });
    assert.equal(eskiDeneme.ok, false, `eski kod geçersizleşmeli (durum=${JSON.stringify(eskiDeneme)})`);
    const yeniDeneme = await verifyCode({ verificationId: (yeni as any).id, code: (yeni as any).code }, { file: dosya, now: 1000 + RESEND_COOLDOWN_MS + 2 });
    assert.equal(yeniDeneme.ok, true);
  });

  await test('K9: 60 sn içinde yeniden gönderim ENGELLENİR (429)', async () => {
    const dosya = path.join(path.dirname(DOGRULAMA_DOSYASI), 'k9.json');
    const simdi = Date.now();
    await issueCode({ userId: 'u-k9', email: 'k9@test.local' }, async () => ({ status: 'SENT' as const }), { file: dosya, now: simdi });
    const ikinci = await issueCode({ userId: 'u-k9', email: 'k9@test.local' }, async () => ({ status: 'SENT' as const }), { file: dosya, now: simdi + 5000 });
    assert.equal(ikinci.ok, false);
    assert.equal((ikinci as any).code, 'RESEND_COOLDOWN');
    assert.ok((ikinci as any).retryAfterSeconds > 0);
  });

  await test('K10: GÖNDERİM UÇUŞTAYKEN ikinci kod üretilmez (çift gönderim yok)', async () => {
    // ── NEDEN YARIŞ GEREKLİ ────────────────────────────────────────────
    // `send` bir `await` noktasıdır; ikinci istek bu sırada gelirse ilk kayıt
    // dosyaya yazılmış olmalıdır. 2026-12-01'de ölçülen kusur tam buydu: kayıt
    // gönderimden SONRA yazılıyordu, ikinci istek dosyada kayıt görmüyor ve
    // İKİNCİ KODU üretiyordu (kullanıcıya iki e-posta). Bu test o kusuru ölçer.
    //
    // NOT: Bu senaryoda `withLock` kritik DEĞİLDİR (kayıt zaten gönderimden
    // önce yazılıyor); kilit kaldırıldığında da geçer. Kilidin kendi kanıtı
    // K10b'dedir — orada sayaç yarışı ölçülür.
    //
    // Kurulum: `send` bir bariyerde bekler; ikinci `issueCode` çağrısı o
    // bekleme sırasında başlar. Kilit doğruysa ikinci çağrı bekleme süresini
    // GÖRÜR (429). Kilit yoksa iki kod birden üretilir.
    const dosya = path.join(path.dirname(DOGRULAMA_DOSYASI), 'k10b.json');
    try { fs.unlinkSync(dosya); } catch { /* yoksa sorun değil */ }

    let birak: (() => void) | undefined;
    const bariyer = new Promise<void>(solve => { birak = solve; });
    let sendBasladi = false;

    const birinci = issueCode({ userId: 'u-k10b', email: 'k10b@test.local' }, async () => {
      sendBasladi = true;
      await bariyer;                        // ikinci çağrı bu sırada gelir
      return { status: 'SENT' as const };
    }, { file: dosya });

    // İlk çağrının `send`e ulaşmasını bekle.
    while (!sendBasladi) await new Promise(r => setTimeout(r, 5));

    // KİLİT TESTİ #1: aynı kullanıcı için ikinci gönderim, birincisi hâlâ
    // uçuşta olduğu hâlde bekleme süresini görmeli.
    const ikinci = await issueCode({ userId: 'u-k10b', email: 'k10b@test.local' }, async () => ({ status: 'SENT' as const }), { file: dosya });
    assert.equal(ikinci.ok, false, 'uçuştaki gönderim sırasında ikinci kod ÜRETİLMEMELİ');
    assert.equal((ikinci as any).code, 'RESEND_COOLDOWN');

    birak!();
    const ilkSonuc = await birinci;
    assert.equal(ilkSonuc.ok, true);

    // KİLİT TESTİ #2: dosyada TEK aktif kayıt olmalı.
    const kayitlar = JSON.parse(fs.readFileSync(dosya, 'utf8')).records.filter((x: any) => !x.consumedAt);
    assert.equal(kayitlar.length, 1, 'tek aktif doğrulama kaydı olmalı');

    const r = ilkSonuc;
    const dosya2 = dosya;
    const id = (r as any).id;
    // 10 paralel yanlış deneme: kilit sayesinde en fazla MAX_ATTEMPTS kadarı sayılır
    const sonuclar = await Promise.all(Array.from({ length: 10 }, () => verifyCode({ verificationId: id, code: '000000' }, { file: dosya2 })));
    // ── KİLİT KANITI (ölçüt dosyadaki GERÇEK sayaç) ──────────────────────
    // Doğru olmayan ölçüt: "kaç yanıt attemptsLeft taşıyor" — sunucu 5. yanlışta
    // da `attemptsLeft: 0` döndüğü için 6 yanıt taşıyabilir ve bu sayı kilidin
    // çalışıp çalışmadığını göstermez. Gerçek değişmez DOSYADAKİ sayaçtır:
    // 10 paralel deneme olsa da sayaç MAX_ATTEMPTS'i AŞAMAZ.
    const kayit = JSON.parse(fs.readFileSync(dosya2, 'utf8')).records.find((x: any) => x.id === id);
    assert.equal(kayit.attempts, MAX_ATTEMPTS, `sayaç ${MAX_ATTEMPTS} olmalı, ölçülen=${kayit.attempts}`);
    // Kilit sonrası gelen istekler "çok fazla deneme" almalı (artık sayılmazlar).
    const kilitli = sonuclar.filter(s => !s.ok && (s as any).code === 'TOO_MANY_ATTEMPTS').length;
    assert.ok(kilitli > 0, 'sınırı aşan istekler TOO_MANY_ATTEMPTS almalı');
    // Ve kilitliyken DOĞRU kod bile geçmemeli (K7 ile aynı değişmez, ayrı kurulum).
    const kilitliDogru = await verifyCode({ verificationId: id, code: (r as any).code }, { file: dosya2 });
    assert.equal(kilitliDogru.ok, false, 'kilitliyken doğru kod geçmemeli');
    assert.equal((kilitliDogru as any).code, 'TOO_MANY_ATTEMPTS');
  });

  // ── 4. Dürüst teslim durumu ─────────────────────────────────────────────
  // ── K10b: SAYAÇ YARIŞI ──────────────────────────────────────────────────
  // Deneme sayacı OKU-DEĞİŞTİR-YAZ ile güncellenir. Kilit olmadan iki eşzamanlı
  // yanlış deneme ikisi de `attempts: 0` okur, ikisi de `1` yazar → bir deneme
  // KAYBOLUR. Kayıp deneme, sınırı fiilen yükseltir (kaba kuvvet penceresi).
  await test('K10b: eşzamanlı yanlış denemeler SAYAÇTA KAYBOLMAZ', async () => {
    const dosya = path.join(path.dirname(DOGRULAMA_DOSYASI), 'k10c.json');
    try { fs.unlinkSync(dosya); } catch { /* yoksa sorun değil */ }
    const r = await issueCode({ userId: 'u-k10c', email: 'k10c@test.local' }, async () => ({ status: 'SENT' as const }), { file: dosya });
    const id = (r as any).id;
    const onceki = JSON.parse(fs.readFileSync(dosya, 'utf8')).records.find((x: any) => x.id === id).attempts;
    // 10 paralel yanlış deneme; kilit varsa sayaç TAM 5 artar.
    await Promise.all(Array.from({ length: 10 }, () => verifyCode({ verificationId: id, code: '000000' }, { file: dosya })));
    const sonraki = JSON.parse(fs.readFileSync(dosya, 'utf8')).records.find((x: any) => x.id === id).attempts;
    assert.equal(sonraki - onceki, MAX_ATTEMPTS,
      `sayaç tam ${MAX_ATTEMPTS} artmalı (kayıp deneme = kaba kuvvet penceresi); artış=${sonraki - onceki}`);
  });

  await test('K11: SMTP hatası "gönderildi" diye RAPORLANMAZ', async () => {
    const dosya = path.join(path.dirname(DOGRULAMA_DOSYASI), 'k11.json');
    const r = await issueCode({ userId: 'u-k11', email: 'k11@test.local' },
      async () => ({ status: 'FAILED' as const, error: 'SMTP bağlantısı kurulamadı' }), { file: dosya });
    assert.equal(r.ok, true, 'kod kaydı yine oluşmalı (yeniden denenebilsin)');
    assert.equal((r as any).delivery, 'FAILED', 'teslim durumu FAILED olmalı');
    assert.equal((r as any).deliveryError, 'SMTP bağlantısı kurulamadı');
  });

  // ── 5. Kayıt akışı: şifre + doğrulama ───────────────────────────────────
  await test('K12: kayıt KENDİ şifresini kullanır, geçici şifre ÜRETMEZ ve JWT DÖNMEZ', async () => {
    yakalananPostalar.length = 0;
    const sifre = 'Müşteri-Sifre-123';
    const sonuc = await registerByVkn({
      vknTckn: '1234567890', fullName: 'Test Yetkili', email: 'kayit-k12@test.local',
      password: sifre,
    });
    assert.equal(sonuc.ok, true, JSON.stringify(sonuc));
    const basarili = sonuc as any;

    // (a) JWT DÖNMEMELİ
    assert.equal(basarili.token, undefined, 'kayıt JWT döndürmemeli');
    // (b) doğrulama kimliği ve teslim durumu DÖNMELİ
    assert.ok(basarili.verificationId, 'verificationId dönmeli');
    assert.ok(['SENT', 'QUEUED', 'FAILED'].includes(basarili.verificationDelivery));
    // (c) kullanıcı emailVerified=false olmalı
    const kullanici = storage.getState().users.find(u => u.email === 'kayit-k12@test.local');
    assert.ok(kullanici, 'kullanıcı oluşmalı');
    assert.equal(kullanici!.emailVerified, false, 'yeni kullanıcı doğrulanmamış olmalı');
    // (d) şifre hash'i KULLANICININ şifresiyle eşleşmeli
    const bcrypt = (await import('bcryptjs')).default;
    assert.ok(bcrypt.compareSync(sifre, kullanici!.passwordHash), 'şifre kullanıcının seçtiği şifre olmalı');
    // (e) HİÇBİR e-postada şifre AÇIK bulunmamalı
    for (const m of yakalananPostalar) {
      assert.ok(!m.text.includes(sifre), 'şifre e-posta metninde!');
      assert.ok(!m.html.includes(sifre), 'şifre e-posta HTML\'inde!');
    }
    assert.ok(yakalananPostalar.length > 0, 'doğrulama e-postası gönderilmiş olmalı');
    // (f) e-posta 6 haneli kod İÇERMELİ
    const kodEslesme = yakalananPostalar[0].text.match(/\b(\d{6})\b/);
    assert.ok(kodEslesme, 'e-posta 6 haneli kod içermeli');
    // (g) doğrulama dosyasında şifre AÇIK bulunmamalı
    const dosya = fs.readFileSync(DOGRULAMA_DOSYASI, 'utf8');
    assert.ok(!dosya.includes(sifre), 'şifre doğrulama dosyasında!');
    assert.ok(!dosya.includes(kodEslesme![1]), 'kod doğrulama dosyasında düz metin!');
  });

  await test('K13: doğrulama ÖNCESİ sahte/geçersiz token özel uca giremez', async () => {
    // JWT üretilmiş olsa bile `requireAuth` emailVerified=false gördüğünde reddeder.
    const { requireAuth } = await import('../middleware/authGuards');
    const jwt = (await import('jsonwebtoken')).default;
    const kullanici = storage.getState().users.find(u => u.email === 'kayit-k12@test.local');
    assert.ok(kullanici);
    const token = jwt.sign({ userId: kullanici!.id, tenantId: kullanici!.companyId }, process.env.JWT_SECRET!, { expiresIn: '5m' });

    // Sahte req/res ile guard'ı doğrudan çağır.
    const req: any = {
      headers: { authorization: `Bearer ${token}` },
      originalUrl: '/api/customers',
      url: '/api/customers',
      user: undefined, userRole: undefined, userPermissions: undefined,
    };
    let status = 0, govde: any = null;
    const res: any = {
      status(s: number) { status = s; return res; },
      json(b: any) { govde = b; return res; },
      sendStatus(s: number) { status = s; return res; },
      setHeader() { return res; },
      locals: {},
    };
    let nextCagrildi = false;
    await new Promise<void>(solve => {
      requireAuth(req, res, () => { nextCagrildi = true; solve(); });
      setTimeout(solve, 50);
    });
    assert.equal(nextCagrildi, false, 'doğrulanmamış kullanıcı özel uca geçmemeli');
    assert.equal(status, 403);
    assert.equal(govde?.code, 'EMAIL_VERIFICATION_REQUIRED');
  });

  await test('K14: doğrulama akışı uçları KİLİTLİ DEĞİL (tavuk-yumurta yok)', async () => {
    const { requireAuth } = await import('../middleware/authGuards');
    const jwt = (await import('jsonwebtoken')).default;
    const kullanici = storage.getState().users.find(u => u.email === 'kayit-k12@test.local')!;
    const token = jwt.sign({ userId: kullanici.id, tenantId: kullanici.companyId }, process.env.JWT_SECRET!, { expiresIn: '5m' });
    const req: any = { headers: { authorization: `Bearer ${token}` }, originalUrl: '/api/auth/email-verification/resend', url: '/api/auth/email-verification/resend' };
    let nextCagrildi = false;
    const res: any = { status() { return res; }, json() { return res; }, setHeader() { return res; }, locals: {} };
    await new Promise<void>(solve => {
      requireAuth(req, res, () => { nextCagrildi = true; solve(); });
      setTimeout(solve, 50);
    });
    assert.equal(nextCagrildi, true, 'doğrulama ucu erişilebilir olmalı');
  });

  await test('K15: ESKİ hesaplar (emailVerified tanımsız) KİLİTLENMEZ', async () => {
    const { requireAuth } = await import('../middleware/authGuards');
    const jwt = (await import('jsonwebtoken')).default;
    // Şemada alanı OLMAYAN bir kullanıcı — mevcut müşteri profili.
    storage.update(db => {
      db.users.push({
        id: 'eski-kullanici', username: 'eski', fullName: 'Eski Müşteri', email: 'eski@test.local',
        role: 'COMPANY_ADMIN', passwordHash: '$2a$10$abcdefghijklmnopqrstuv', active: true,
        companyId: (db.tenants[0] && db.tenants[0].id) || 't-eski',
        createdAt: new Date().toISOString(),
      } as any);
      if (!db.tenants.find(t => t.id === ((db.users[db.users.length - 1] as any).companyId))) {
        db.tenants.push({ id: 't-eski', name: 'Eski Firma', status: 'ACTIVE', createdAt: '2026-01-01' } as any);
      }
    });
    const kullanici = storage.getState().users.find(u => u.id === 'eski-kullanici')!;
    assert.equal(kullanici.emailVerified, undefined, 'kurulum: alan tanımsız olmalı');
    const token = jwt.sign({ userId: kullanici.id, tenantId: kullanici.companyId }, process.env.JWT_SECRET!, { expiresIn: '5m' });
    const req: any = { headers: { authorization: `Bearer ${token}` }, originalUrl: '/api/customers', url: '/api/customers' };
    let durum = 0, govde: any = null, gecti = false;
    const res: any = { status(s: number) { durum = s; return res; }, json(b: any) { govde = b; return res; }, setHeader() { return res; }, locals: {} };
    await new Promise<void>(solve => {
      requireAuth(req, res, () => { gecti = true; solve(); });
      setTimeout(solve, 60);
    });
    // Eski hesap e-posta doğrulaması yüzünden REDDEDİLMEMELİ. Başka bir kapı
    // (üyelik/paket) düşebilir; ölçtüğümüz şey EMAIL_VERIFICATION_REQUIRED
    // OLMAMASI.
    assert.notEqual(govde?.code, 'EMAIL_VERIFICATION_REQUIRED', 'eski hesap kilitlenmemeli');
    void gecti; void durum;
  });

  await test('K16: doğrulama sonrası SEÇİLEN şifreyle giriş yapılabilir', async () => {
    const sifre = 'Müşteri-Sifre-123';
    const kullanici = storage.getState().users.find(u => u.email === 'kayit-k12@test.local')!;
    const bcrypt = (await import('bcryptjs')).default;
    // Kullanıcı doğrulandı olarak işaretlenir (uç bunu yapar; burada servis düzeyi)
    storage.update(db => {
      const u = db.users.find(x => x.id === kullanici.id);
      if (u) { u.emailVerified = true; u.emailVerifiedAt = new Date().toISOString(); }
    });
    const dogrulanmis = storage.getState().users.find(u => u.id === kullanici.id)!;
    assert.equal(dogrulanmis.emailVerified, true);
    assert.ok(bcrypt.compareSync(sifre, dogrulanmis.passwordHash), 'seçilen şifre hâlâ geçerli olmalı');
  });

  // ── 5b. İKİNCİ KAYIT YOLU DA KAPALI OLMALI ─────────────────────────────
  await test('K19: /api/auth/register de doğrulama ATLATAMAZ (arka kapı yok)', async () => {
    const { authRouter } = await import('../routes/auth');
    const express = (await import('express')).default;
    const app = express();
    app.use(express.json());
    app.use('/api/auth', authRouter);
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>(r => server.once('listening', () => r()));
    const port = (server.address() as any).port;
    try {
      yakalananPostalar.length = 0;
      const sifre = 'Ikinci-Yol-Sifre-1';
      const res = await fetch(`http://127.0.0.1:${port}/api/auth/register`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'İkinci Yol', email: 'ikinci-yol@test.local', companyName: 'İkinci Yol Ltd',
          password: sifre,
        }),
      });
      const govde = await res.json() as any;
      assert.equal(res.status, 201, JSON.stringify(govde));
      // (a) JWT DÖNMEMELİ — arka kapının ölçütü bu.
      assert.equal(govde.token, undefined, '/register JWT döndürmemeli (doğrulama atlanıyor)');
      assert.equal(govde.verificationRequired, true, 'doğrulama istemeli');
      // (b) kullanıcı doğrulanmamış işaretlenmeli
      const u = storage.getState().users.find(x => (x.email || '').toLowerCase() === 'ikinci-yol@test.local');
      assert.ok(u, 'kullanıcı oluşmalı');
      assert.equal(u!.emailVerified, false, '/register kullanıcısı da doğrulanmamış olmalı');
      // (c) doğrulama e-postası gitmeli, ŞİFRE içermemeli
      assert.ok(yakalananPostalar.length > 0, 'doğrulama e-postası gönderilmeli');
      for (const m of yakalananPostalar) {
        assert.ok(!m.text.includes(sifre), '/register e-postasında şifre!');
      }
    } finally { server.close(); }
  });

  // ── 6. Doğrulama dosyası güvenliği ──────────────────────────────────────
  await test('K17: doğrulama dosyası ana DB\'den AYRI ve JSON geçerli', () => {
    assert.notEqual(DOGRULAMA_DOSYASI, process.env.DATABASE_PATH, 'ayrı dosya olmalı');
    assert.ok(DOGRULAMA_DOSYASI.endsWith('.emailverification.json'));
    if (fs.existsSync(DOGRULAMA_DOSYASI)) {
      const icerik = JSON.parse(fs.readFileSync(DOGRULAMA_DOSYASI, 'utf8'));
      assert.equal(icerik.version, 1);
      assert.ok(Array.isArray(icerik.records));
    }
  });

  await test('K18: kayıt e-postası ŞİFRE İÇERMEZ, kod içerir (şablon düzeyi)', async () => {
    const { registrationVerificationMail } = await import('../services/mailService');
    const mail = registrationVerificationMail({
      fullName: 'Test', code: '654321', companyName: 'Test Firma', expiresMinutes: 15,
      verifyUrl: 'https://isbey.com.tr/dogrula',
    });
    assert.ok(mail.text.includes('654321'), 'kod e-postada olmalı');
    assert.ok(!/şifre\s*[:=]/i.test(mail.text), 'e-posta şifre alanı içermemeli');
    assert.ok(mail.html.includes('654321'));
  });

  console.log(`\nregistrationEmailVerificationTest: ${gecen} PASS / ${hatalar.length} FAIL`);
  for (const h of hatalar) console.error('  -', h);
  process.exitCode = hatalar.length ? 1 : 0;
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
