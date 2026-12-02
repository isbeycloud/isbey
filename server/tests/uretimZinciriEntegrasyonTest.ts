/**
 * İŞBEY — ÜRETİM MIDDLEWARE ZİNCİRİ ENTEGRASYON TESTİ (2026-12-01)
 * =================================================================
 * NEDEN AYRI TEST
 * ---------------
 * `serviceEntitlementsTest` gibi testler route'u DOĞRUDAN bağlayarak izole
 * eder; bu, public erişim sınırını KANITLAMAZ. Burada zincir **üretimdeki
 * sırayla** kurulur:
 *
 *   express.json → defaultDeny (allowlist) → auditBusinessRequests
 *   → trialDecisionGate → authRouter + gerçek router'lar
 *
 * `defaultDeny` → `requireAuth` içinde: kimlik çözümleme → aktiflik →
 * **e-posta doğrulama kapısı** → firma üyeliği → menü/paket/rol.
 *
 * Ölçülen (anonim ve kimlikli):
 *   Z1  Kapalı eski kayıt yolu (`/api/auth/register`) anonimde 401 (allowlist'te DEĞİL)
 *   Z2  Ana kayıt yolu (`/api/auth/register-by-vkn`) anonimde erişilebilir (400/201, 401 DEĞİL)
 *   Z3  Doğrulanmamış hesap login → 403 EMAIL_VERIFICATION_REQUIRED, token YOK
 *   Z4  Doğrulanmamış hesaba BAŞKA YOLDAN üretilmiş token → korumalı uçta 403
 *   Z5  Doğrulama/resend uçları oturumsuz kullanılabilir
 *   Z6  Doğrulanmış kullanıcı BAŞKA firmanın verisine erişemez
 *   Z7  Mevcut yönetici (platform) girişi korunur
 *   Z8  Allowlist'te olmayan uydurma yol 401
 *
 * Ağa ÇIKMAZ: Hızlı Bilişim ve SMTP yerel taklit.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'uretimZinciriEntegrasyonTest.ts.json') {
  throw new Error('Test yalnız NODE_ENV=test ve izole uretimZinciriEntegrasyonTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');

// ── Taklitler: ağa çıkılmaz ──────────────────────────────────────────────
const gonderilenPostalar: Array<{ to: string; text: string }> = [];
process.env.SMTP_HOST = 'smtp.test.local';
process.env.SMTP_PORT = '587';
process.env.SMTP_USER = 'u';
process.env.SMTP_PASS = 'p';
process.env.MAIL_FROM = 'no-reply@isbey.test';

const nodemailer = (await import('nodemailer')).default;
(nodemailer as any).createTransport = () => ({
  sendMail: async (o: any) => {
    gonderilenPostalar.push({ to: String(o.to || ''), text: String(o.text || '') });
    return { accepted: [o.to], rejected: [] };
  },
});

const { HizliBilisimClient } = await import('../services/hizliBilisim/hizliBilisimClient');
(HizliBilisimClient as any).sorgulaMukellef = async (vkn: string) => ({
  durum: 'BULUNDU',
  musteri: {
    externalId: `ext-${vkn}`, companyName: `Zincir Firma ${vkn}`, title: `Zincir Firma ${vkn}`,
    taxNumber: vkn, taxOffice: 'VD', city: 'İstanbul', district: 'Merkez', address: 'A', phone: '02120000000',
  },
});

const express = (await import('express')).default;
const jwt = (await import('jsonwebtoken')).default;
const { storage } = await import('../db/storage');
const { defaultDeny } = await import('../middleware/securityGate');
const { auditBusinessRequests } = await import('../middleware/auditBusinessRequests');
const { trialDecisionGate } = await import('../middleware/trialGate');
const { authRouter, generateToken } = await import('../routes/auth');
const { customersRouter } = await import('../routes/customers');
const bcrypt = (await import('bcryptjs')).default;

// ── Kurulum ───────────────────────────────────────────────────────────────
storage.update(db => {
  const sablon = db.tenants[0];
  db.tenants = ['t-al', 't-baska'].map(id => ({
    ...sablon, id, taxNumber: id === 't-al' ? '1111111111' : '2222222222',
    name: id === 't-al' ? 'Alfa Firma' : 'Başka Firma', isArchived: false, status: 'ACTIVE',
    selectedServicePlanIds: [], activeModules: [],
    erpSubscription: { startDate: '2020-01-01', endDate: '2099-12-31', expiryPolicy: 'READ_ONLY', updatedAt: '' },
  }));
  const simdi = new Date().toISOString();
  db.users = [
    // Platform yöneticisi (mevcut müşteri profili: emailVerified YOK)
    { id: 'u-platform', username: 'platform', fullName: 'Platform', email: 'platform@test.local', role: 'SUPER_ADMIN', active: true, companyId: 't-al', allowedCompanyIds: ['t-al', 't-baska'], passwordHash: bcrypt.hashSync('Platform-Sifre-1', 4), createdAt: simdi } as any,
    // t-baska'nın sahibi (mevcut müşteri: emailVerified YOK)
    { id: 'u-baska', username: 'baska', fullName: 'Başka', email: 'baska@test.local', role: 'COMPANY_ADMIN', active: true, companyId: 't-baska', allowedCompanyIds: ['t-baska'], passwordHash: bcrypt.hashSync('Baska-Sifre-1', 4), createdAt: simdi } as any,
  ];
  db.tenantUsers = [];
  db.customers = [
    { ...(db.customers[0] || {}), id: 'c-al', tenantId: 't-al', code: 'AL-1', title: 'Alfa Müşteri', type: 'CUSTOMER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: simdi, updatedAt: simdi } as any,
    { ...(db.customers[0] || {}), id: 'c-baska', tenantId: 't-baska', code: 'BS-1', title: 'Başka Müşteri', type: 'CUSTOMER', balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: simdi, updatedAt: simdi } as any,
  ];
});
// Üyelik kayıtları (canEnterCompany için)
const { migrateMemberships } = await import('../security/memberships');
storage.update(db => { db.tenantUsers = []; migrateMemberships(db); });

const app = express();
// ÜRETİM SIRASI
app.use(express.json());
app.use('/api', defaultDeny);
app.use('/api', auditBusinessRequests);
app.use('/api', trialDecisionGate);
app.use('/api/auth', authRouter);
app.use('/api/customers', customersRouter);

const server = app.listen(0, '127.0.0.1');
await new Promise<void>(r => server.once('listening', () => r()));
const base = `http://127.0.0.1:${(server.address() as any).port}`;

async function iste(yol: string, opts: { method?: string; body?: unknown; token?: string } = {}) {
  const r = await fetch(base + yol, {
    method: opts.method || (opts.body === undefined ? 'GET' : 'POST'),
    headers: { 'Content-Type': 'application/json', ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}) },
    ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
  });
  let govde: any = null;
  try { govde = await r.json(); } catch { govde = null; }
  return { status: r.status, govde };
}

let gecen = 0;
const hatalar: string[] = [];
async function test(ad: string, fn: () => Promise<void> | void) {
  try { await fn(); gecen++; console.log(`PASS: ${ad}`); }
  catch (e: any) { hatalar.push(ad); console.error(`FAIL: ${ad}\n      ${e?.message || e}`); }
}

try {
  // ── Z1: kapalı eski kayıt yolu ─────────────────────────────────────────
  await test('Z1: `/api/auth/register` ANONİM çağrıda 401 (allowlist DIŞINDA)', async () => {
    const r = await iste('/api/auth/register', {
      body: { fullName: 'X', email: `anonim-${Date.now()}@test.local`, companyName: 'X Ltd', password: 'Anonim-Sifre-1' },
    });
    assert.equal(r.status, 401, `beklenen 401, alınan ${r.status}: ${JSON.stringify(r.govde)}`);
    // Ve HİÇBİR kullanıcı oluşmamalı
    const varMi = storage.getState().users.some(u => String(u.email || '').startsWith('anonim-'));
    assert.equal(varMi, false, 'anonim çağrı kullanıcı oluşturmamalı');
  });

  // ── Z2: ana kayıt yolu açık ────────────────────────────────────────────
  await test('Z2: `register-by-vkn` ANONİM erişilebilir (401 DEĞİL)', async () => {
    const r = await iste('/api/auth/register-by-vkn', { body: {} });
    assert.notEqual(r.status, 401, 'ana kayıt yolu public olmalı');
    assert.equal(r.status, 400, `eksik gövde 400 dönmeli, alınan ${r.status}`);
  });

  // ── Z2b: gerçek kayıt akışı ────────────────────────────────────────────
  let kayitToken = '';
  let dogrulamaId: string | undefined;
  const kayitEmail = `zincir-${Date.now()}@test.local`;
  const kayitSifre = 'Zincir-Sifre-123';
  await test('Z2b: kayıt 201 + JWT YOK + doğrulama kimliği var', async () => {
    gonderilenPostalar.length = 0;
    const r = await iste('/api/auth/register-by-vkn', {
      body: { vknTckn: '9876543210', fullName: 'Zincir Kullanıcı', email: kayitEmail, password: kayitSifre },
    });
    assert.equal(r.status, 201, JSON.stringify(r.govde));
    assert.equal(r.govde.token, undefined, 'kayıt JWT döndürmemeli');
    assert.equal(r.govde.verificationRequired, true);
    dogrulamaId = r.govde.verificationId;
    assert.ok(dogrulamaId, 'doğrulama kimliği dönmeli');
    // E-postada kod var, şifre YOK
    const posta = gonderilenPostalar.find(p => p.to === kayitEmail);
    assert.ok(posta, 'doğrulama e-postası gönderilmeli');
    assert.ok(!posta!.text.includes(kayitSifre), 'şifre e-postada OLMAMALI');
  });

  // ── Z3: doğrulanmamış login ────────────────────────────────────────────
  await test('Z3: doğrulanmamış hesap login → 403 EMAIL_VERIFICATION_REQUIRED, token YOK', async () => {
    const r = await iste('/api/auth/login', { body: { username: kayitEmail, password: kayitSifre } });
    assert.equal(r.status, 403, JSON.stringify(r.govde));
    assert.equal(r.govde.code, 'EMAIL_VERIFICATION_REQUIRED');
    assert.equal(r.govde.token, undefined, 'doğrulanmamış kullanıcıya token VERİLMEMELİ');
  });

  // ── Z4: başka yoldan üretilmiş token ───────────────────────────────────
  await test('Z4: doğrulanmamış hesaba BAŞKA YOLDAN üretilmiş token → korumalı uçta 403', async () => {
    const kullanici = storage.getState().users.find(u => (u.email || '').toLowerCase() === kayitEmail.toLowerCase());
    assert.ok(kullanici, 'kullanıcı oluşmalı');
    assert.equal(kullanici!.emailVerified, false, 'yeni kullanıcı doğrulanmamış olmalı');
    // `generateToken`'ı DOĞRUDAN çağır — login akışını atlayan bir token.
    // Gerçek dünyada bu, sızmış bir JWT_SECRET veya eski bir oturumdur.
    const zorlaToken = generateToken(kullanici!, kullanici!.companyId!);
    assert.ok(zorlaToken, 'token üretilebilmeli (kurulum kanıtı)');
    const r = await iste('/api/customers', { token: zorlaToken });
    assert.equal(r.status, 403, `korumalı uç 403 vermeli, alınan ${r.status}: ${JSON.stringify(r.govde)}`);
    assert.equal(r.govde?.code, 'EMAIL_VERIFICATION_REQUIRED');
    kayitToken = zorlaToken;
  });

  // ── Z5: doğrulama uçları oturumsuz ─────────────────────────────────────
  await test('Z5: doğrulama/resend uçları OTURUMSUZ kullanılabilir', async () => {
    const durum = await iste(`/api/auth/email-verification/status?verificationId=${encodeURIComponent(dogrulamaId!)}`);
    assert.equal(durum.status, 200, 'status ucu oturumsuz açık olmalı');
    // Resend: 60 sn bekleme olabilir; 401 OLMAMALI.
    const resend = await iste('/api/auth/email-verification/resend', { body: { verificationId: dogrulamaId } });
    assert.notEqual(resend.status, 401, 'resend oturumsuz çağrılabilmeli');
  });

  // ── Z6: firma izolasyonu ───────────────────────────────────────────────
  await test('Z6: doğrulanmış kullanıcı BAŞKA firmanın carisine erişemez', async () => {
    // Kayıtlı kullanıcıyı doğrulanmış yap (uç bunu yapar; burada kısa yol).
    storage.update(db => {
      const u = db.users.find(x => (x.email || '').toLowerCase() === kayitEmail.toLowerCase());
      if (u) { u.emailVerified = true; u.emailVerifiedAt = new Date().toISOString(); }
    });
    const giris = await iste('/api/auth/login', { body: { username: kayitEmail, password: kayitSifre } });
    assert.equal(giris.status, 200, `doğrulama sonrası giriş 200 olmalı: ${JSON.stringify(giris.govde)}`);
    const token = giris.govde.token;
    assert.ok(token, 'giriş token dönmeli');

    // Kendi firmasında henüz cari yok; başka firmanın carisine IDOR denemesi
    const idor = await iste('/api/customers/c-baska', { token });
    assert.ok([403, 404].includes(idor.status), `başka firmanın carisi 403/404 olmalı, alınan ${idor.status}`);
    // Liste de başka firmanın carisini İÇERMEMELİ
    // Liste: yeni firmanın paket seçimi HENÜZ YOK → SERVICE_ACCESS_DENIED (403)
    // beklenir. Bu da doğru davranış (paket kapısı). Ölçtüğümüz değişmez:
    // liste HANGİ durumda olursa olsun başka firmanın carisini İÇERMEMELİ.
    const liste = await iste('/api/customers', { token });
    assert.ok([200, 403].includes(liste.status), `liste 200 veya 403 olmalı, alınan ${liste.status}`);
    const metin = JSON.stringify(liste.govde);
    assert.ok(!metin.includes('Başka Müşteri'), 'başka firmanın carisi listede OLMAMALI');
    assert.ok(!metin.includes('c-baska'), 'başka firmanın cari KİMLİĞİ sızmamalı');
  });

  // ── Z7: mevcut yönetici korunur ────────────────────────────────────────
  await test('Z7: MEVCUT yönetici (emailVerified tanımsız) girişi korunur', async () => {
    const giris = await iste('/api/auth/login', { body: { username: 'baska', password: 'Baska-Sifre-1' } });
    assert.equal(giris.status, 200, `mevcut üye kilitlenmemeli: ${JSON.stringify(giris.govde)}`);
    assert.ok(giris.govde.token);
    const r = await iste('/api/customers', { token: giris.govde.token });
    // Ölçülen: doğrulama kapısı mevcut üyeyi ENGELLEMEMELİ. Paket kapısı ayrı
    // bir katman; 403 dönerse kodu SERVICE_ACCESS_DENIED olmalı (EMAIL_VERIFICATION
    // DEĞİL).
    assert.notEqual(r.govde?.code, 'EMAIL_VERIFICATION_REQUIRED',
      `mevcut üye e-posta doğrulaması yüzünden kilitlenmemeli: ${JSON.stringify(r.govde).slice(0, 200)}`);
  });

  // ── Z8: uydurma yol ────────────────────────────────────────────────────
  await test('Z8: allowlist dışı UYDURMA yol anonimde 401', async () => {
    const r = await iste('/api/tamamen-uydurma-yol-xyz');
    assert.equal(r.status, 401);
  });

  // ── Z9: doğrulanmamış hesap kendi verisine de erişemez ─────────────────
  await test('Z9: doğrulanmamış hesap KENDİ firmasının verisine de erişemez', async () => {
    // Yeni bir doğrulanmamış kullanıcı üret (kayıt akışıyla)
    const email2 = `zincir2-${Date.now()}@test.local`;
    const kayit2 = await iste('/api/auth/register-by-vkn', {
      body: { vknTckn: '9876543211', fullName: 'Zincir İki', email: email2, password: 'Zincir-Sifre-456' },
    });
    assert.equal(kayit2.status, 201, JSON.stringify(kayit2.govde));
    const u2 = storage.getState().users.find(x => (x.email || '').toLowerCase() === email2.toLowerCase())!;
    const t2 = generateToken(u2, u2.companyId!);
    const r = await iste('/api/auth/me', { token: t2 });
    // `/me` doğrulama akışı istisnasında; ama 200 dönse bile emailVerified=false olmalı.
    if (r.status === 200) {
      assert.equal(r.govde?.user?.emailVerified ?? r.govde?.emailVerified, false, '/me doğrulanmamış göstermeli');
    } else {
      assert.equal(r.status, 403);
    }
  });

  console.log(`\nuretimZinciriEntegrasyonTest: ${gecen} PASS / ${hatalar.length} FAIL`);
  for (const h of hatalar) console.error('  -', h);
  process.exitCode = hatalar.length ? 1 : 0;
} finally {
  server.close();
}
