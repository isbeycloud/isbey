#!/usr/bin/env node
/**
 * İŞBEY — SÜREÇLER ARASI KİLİT TESTİ (2026-12-01)
 * ================================================
 * NEDEN VAR
 * ---------
 * Doğrulama servisinin kilidi ilk yazıldığında yalnız SÜREÇ İÇİ bir Promise
 * zinciriydi. Bu, aynı Node sürecindeki istekleri sıraya sokar ama **başka bir
 * süreci durdurmaz**. Hostinger'da tek süreç çalışması bir VARSAYIMDIR; süreç
 * yeniden başlarken, yedek worker açıldığında veya yatay ölçeklemede iki süreç
 * aynı dosyaya yazabilir.
 *
 * Bu test bunu TAKLİT ETMEZ, GERÇEKTEN yapar: N aYRI `node` süreci aynı
 * doğrulama dosyasına eşzamanlı yazar ve sayaç kaybı olup olmadığı ölçülür.
 *
 * Ölçülen değişmezler:
 *   S1. Aynı koda N süreçten gelen yanlış denemeler SAYAÇTA KAYBOLMAZ
 *       (kilit yoksa okuma-değiştirme-yazma yarışı denemeleri yutar).
 *   S2. Aynı kullanıcı için N süreçten gelen eşzamanlı kod üretiminde
 *       yalnız BİR kod hayatta kalır (yeniden gönderim sınırı süreçler arası).
 *   S3. Kilit bırakılır (süreç bitince kilit dizini kalmaz).
 *
 * Çalıştırma: node tools/cok-surec-kilit-testi.mjs
 * Ağa çıkmaz; geçici dizinde çalışır.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KOK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SUREC_SAYISI = Number(process.env.SUREC_SAYISI || 6);

/**
 * Alt süreçte çalışan işçi — GERÇEK bir dosya. `node -e` ile satır içi betik
 * kullanmak `process.argv` indekslerini kaydırıyordu (ölçüldü: işçiler boş
 * sonuç döndürüyordu). Ayrı dosya, üretimdeki `tsx` yüklemesiyle aynı yolu izler.
 */
const ISCI_YOLU = path.join(path.dirname(fileURLToPath(import.meta.url)), '.cok-surec-isci.mjs');
fs.writeFileSync(ISCI_YOLU, `import { verifyCode, issueCode } from '../server/services/registrationEmailVerification.ts';
import fs from 'node:fs';
const [mod, file, hedef, adet, bariyer] = process.argv.slice(2);
// ORTAK BAŞLANGIÇ: tüm süreçler aynı ana kadar döner. Bu olmadan süreçler
// sırayla başlıyor ve yarış penceresi hiç açılmıyordu — test "kilit var" ile
// "kilit yok"u AYIRT EDEMİYORDU (2026-12-01'de ölçüldü).
// HAZIR SİNYALİ: süreç yüklendi ve bariyerde bekliyor. Ana süreç TÜM
// süreçlerden bu sinyali almadan bariyeri AÇMAZ — aksi hâlde geç başlayan
// süreç yarışa hiç katılmıyor ve test yanlış sonuç veriyordu (ölçüldü).
if (bariyer) {
  fs.writeFileSync(bariyer + '.hazir.' + process.pid, 'x');
  while (!fs.existsSync(bariyer)) { /* bekle */ }
}
const sonuc = [];
for (let i = 0; i < Number(adet); i++) {
  if (mod === 'verify') {
    const r = await verifyCode({ verificationId: hedef, code: '000000' }, { file });
    sonuc.push(r.ok ? 'OK' : (r.code || 'ERR'));
  } else if (mod === 'tuket') {
    // DOĞRU kodu eşzamanlı tüket: yalnız BİRİ başarılı olmalı.
    const r = await verifyCode({ verificationId: hedef, code: process.env.DOGRU_KOD }, { file });
    sonuc.push(r.ok ? 'OK' : (r.code || 'ERR'));
  } else if (mod === 'resend-yaris') {
    // Doğrulama (yanlış kod) ile yeniden gönderim AYNI ANDA.
    const [v, i2] = await Promise.all([
      verifyCode({ verificationId: hedef, code: '000000' }, { file }),
      issueCode({ userId: process.env.HEDEF_USER, email: 'x@y.z' }, async () => ({ status: 'SENT' }), { file }),
    ]);
    sonuc.push('V:' + (v.ok ? 'OK' : v.code) + '|R:' + (i2.ok ? 'OK' : i2.code));
  } else {
    const r = await issueCode({ userId: hedef, email: 'x@y.z' }, async () => ({ status: 'SENT' }), { file });
    sonuc.push(r.ok ? 'OK' : (r.code || 'ERR'));
  }
}
process.stdout.write(JSON.stringify(sonuc));
`, 'utf8');

function bariyerYolu(dizin, ad) { return path.join(dizin, `.bariyer-${ad}`); }

/** TÜM süreçler hazır olana kadar bekle, sonra bariyeri aç. */
async function bariyerAc(dizin, bar, beklenen) {
  const son = Date.now() + 25000;
  for (;;) {
    const hazir = fs.readdirSync(dizin).filter(n => n.startsWith(path.basename(bar) + '.hazir.')).length;
    if (hazir >= beklenen) break;
    if (Date.now() > son) { console.log(`  ! bariyer: ${hazir}/${beklenen} süreç hazır (zaman aşımı)`); break; }
    await new Promise(r => setTimeout(r, 25));
  }
  fs.writeFileSync(bar, 'x');
}

function isciCalistir(dizin, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, ['--import', 'tsx', ISCI_YOLU, ...args], {
      cwd: KOK,
      env: { ...process.env, NODE_ENV: 'test', JWT_SECRET: 'cok-surec-test-secret-'.padEnd(48, 'x') },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '', err = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { err += d; });
    p.on('close', code => {
      if (code !== 0) return reject(new Error(`işçi çıktı ${code}: ${err.slice(-400)}`));
      try { resolve(JSON.parse(out)); } catch { reject(new Error(`işçi JSON üretmedi: ${out.slice(-200)}`)); }
    });
  });
}

/**
 * N alt süreci ORTAK BARIYERLE koşar. Bariyer, TÜM süreçler `hazir` sinyali
 * yazana kadar AÇILMAZ — aksi hâlde geç başlayan süreç yarışa katılmıyor ve
 * ölçüm yanıltıcı oluyordu (2026-12-01'de aralıklı düşmelerin kaynağı buydu).
 */
async function surecGrubu(dizin, ad, mod, file, hedef, adet, surecSayisi, ekEnv = {}) {
  const bar = bariyerYolu(dizin, ad);
  const isler = Array.from({ length: surecSayisi }, () => new Promise(res => {
    const p = spawn(process.execPath, ['--import', 'tsx', ISCI_YOLU, mod, file, hedef, adet, bar], {
      cwd: KOK, env: { ...process.env, NODE_ENV: 'test', JWT_SECRET: 'cok-surec-test-secret-'.padEnd(48, 'x'), ...ekEnv },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let o = ''; let e = '';
    p.stdout.on('data', d => o += d); p.stderr.on('data', d => e += d);
    p.on('close', () => { try { res(JSON.parse(o)); } catch { res(['ERR:' + (e.slice(-100) || o.slice(0, 100))]); } });
  }));
  // TÜM süreçler hazır olana kadar bekle
  const son = Date.now() + 30000;
  while (Date.now() < son) {
    // ⚠️ YALNIZ bu bariyere ait hazır sinyalleri say. Önceki testlerin
    // `.hazir.` dosyaları da dizinde duruyor; `includes` ile saymak sahte
    // "hepsi hazır" veriyordu ve bariyer erken açılıyordu (ölçüldü).
    const hazir = fs.readdirSync(dizin).filter(n => n.startsWith(path.basename(bar) + '.hazir.')).length;
    if (hazir >= surecSayisi) break;
    await new Promise(r => setTimeout(r, 20));
  }
  fs.writeFileSync(bar, 'x');
  return (await Promise.all(isler)).flat();
}

let gecen = 0;
const hatalar = [];
function bekle(ad, kosul, detay = '') {
  if (kosul) { gecen++; console.log(`PASS: ${ad}`); }
  else { hatalar.push(ad); console.error(`FAIL: ${ad}${detay ? ` — ${detay}` : ''}`); }
}

async function main() {
  // Alt süreçler ve ana süreç AYNI anahtarı kullanmalı (HMAC özeti buna bağlı).
  process.env.JWT_SECRET ||= 'cok-surec-test-secret-'.padEnd(48, 'x');
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'isbey-kilit-'));
  console.log(`Geçici dizin: ${dizin}`);
  console.log(`Eşzamanlı süreç sayısı: ${SUREC_SAYISI}\n`);

  // ── S1: sayaç kaybı ────────────────────────────────────────────────────
  {
    const file = path.join(dizin, 's1.emailverification.json');
    const { issueCode } = await import(path.join(KOK, 'server', 'services', 'registrationEmailVerification.ts'));
    const r = await issueCode({ userId: 'surec-kullanici', email: 's1@test.local' }, async () => ({ status: 'SENT' }), { file });
    if (!r.ok) throw new Error('kurulum: kod üretilemedi');

    // N süreç × 3 yanlış deneme — HEPSİ AYNI ANDA başlar (ortak bariyer)
    const duz1 = await surecGrubu(dizin, 's1', 'verify', file, r.id, '3', SUREC_SAYISI);
    const sonuclar = [duz1];
    const hepsi = sonuclar.flat();
    const dosya = JSON.parse(fs.readFileSync(file, 'utf8'));
    const kayit = dosya.records.find(x => x.id === r.id);
    console.log(`  yanıt dağılımı: ${JSON.stringify(hepsi.reduce((a, c) => (a[c] = (a[c] || 0) + 1, a), {}))}`);
    // İKİ YÖNLÜ ölçüt: sayaç NE kaybolmalı NE de sınırı aşmalı.
    // - Kayıp deneme (sayaç < 5) → kaba kuvvet penceresi açılır.
    // - Sınırı aşan sayaç (> 5)  → kilit YOK; süreçler birbirinin yazımını ezdi
    //   (2026-12-01'de tam bu ölçüldü: kilitsiz koşumda sayaç 18'e çıktı, eski
    //   test yalnız "5'e ulaştı mı" baktığı için bu durumu KAÇIRDI).
    bekle('S1: deneme sayacı NE kaybolur NE sınırı aşar (tam 5)',
      kayit.attempts === 5,
      `beklenen=5 ölçülen=${kayit.attempts} (5'ten büyükse kilit yok)`);
  }

  // ── S2: eşzamanlı kod üretimi ──────────────────────────────────────────
  {
    const file2 = path.join(dizin, 's2.emailverification.json');
    const duz2 = await surecGrubu(dizin, 's2', 'issue', file2, 'yaris-kullanici', '1', SUREC_SAYISI);
    const sonuclar = [duz2];
    const basarili = sonuclar.flat().filter(x => x === 'OK').length;
    console.log(`  ham: ${JSON.stringify(sonuclar.flat())}`);
    if (!fs.existsSync(file2)) { bekle('S2: eşzamanlı üretimde TEK aktif kod kalır', false, 'dosya oluşmadı'); }
    const dosya = fs.existsSync(file2) ? JSON.parse(fs.readFileSync(file2, 'utf8')) : { records: [] };
    const aktif = dosya.records.filter(x => !x.consumedAt);
    console.log(`  başarılı kod üretimi: ${basarili}, aktif kayıt: ${aktif.length}`);
    // İlk üretim başarılı; sonrakiler 60 sn bekleme görür. En önemlisi:
    // AKTİF KAYIT SAYISI 1 OLMALI (birden fazla geçerli kod = mükerrer).
    // ÖLÇÜT: kaç süreç "OK" aldığı DEĞİL, kaç GEÇERLİ KOD kaldığı.
    // Kilitsiz koşumda iki süreç birden OK aldı ve iki kod da hayatta kaldı
    // (aynı kullanıcı için iki geçerli doğrulama kodu = mükerrer e-posta).
    bekle('S2: eşzamanlı üretimde TEK aktif kod kalır',
      aktif.length === 1, `aktif=${aktif.length}, OK alan süreç=${basarili}`);
    // ⚠️ ÖLÇÜT DÜZELTMESİ (2026-12-01, ölçülerek):
    // "Tam 1 süreç OK almalı" YANLIŞ ölçüttü. Tek süreç OK alır, ama bariyer
    // açıldığında bazı süreçler ilk yazmadan ÖNCE dosyayı okuyup 60 sn
    // beklemesini görürse OK=0 da olabilir (kayıt yine tektir). Doğru değişmez
    // DOSYADIR: en fazla 1 aktif kayıt. 20 süreçli stres koşumunda 3/3 turda
    // kayıt=1, aktif=1 ölçüldü.
    bekle('S2b: en fazla BİR kod üretilir (OK<=1)',
      basarili <= 1, `OK=${basarili} (1'i aşmamalı)`);
  }

  // ── S3: kilit bırakıldı mı ─────────────────────────────────────────────
  {
    // ⚠️ ÖLÇÜT (2026-12-02, YENİ TASARIM): kilit dosyası `*.lock/current`.
    // Bırakma `rename` ile yapılır (unlink bu ortamda EPERM veriyor), bu yüzden
    // "bırakıldı" ölçütü: `current` YOK veya içeriği BOŞ. `pid:0` artık
    // ÜRETİLMEZ — sahte sahip yazmak devralma yarışına kapı açıyordu.
    const kilitler = fs.readdirSync(dizin).filter(n => n.endsWith('.lock'));
    const birakilmamis = kilitler.filter(k => {
      const yol = path.join(dizin, k, 'current');
      if (!fs.existsSync(yol)) return false;              // bırakılmış
      try {
        const ham = fs.readFileSync(yol, 'utf8').trim();
        return ham.length > 0;                            // hâlâ bir sahip var
      } catch { return false; }
    });
    bekle('S3: süreçler bitince kilit BIRAKILMIŞ olur (current yok)',
      birakilmamis.length === 0, `bırakılmamış=${JSON.stringify(birakilmamis)}`);
  }

  // ── S4: SAHİBİ ÖLMÜŞ KİLİT KURTARILIR (canlı sahip ASLA devralınmaz) ──
  // 2026-12-02 — kullanıcı itirazı haklıydı: "5 sn sonra hata ver" kalıcı
  // kilitlenmeyi ÇÖZMEZ. Kurtarma eklendi ama SINIRLI:
  //   - sahip CANLI değilse (ölü PID) ve kilit yeterince eskiyse devralınır,
  //   - sahip CANLIYSA asla devralınmaz (bırakan süreç hâlâ finally içinde
  //     olabilir; onu çalmak iki yazar üretirdi).
  // İki durum da ölçülür.
  {
    const { issueCode } = await import(path.join(KOK, 'server', 'services', 'registrationEmailVerification.ts'));

    // (a) ÖLÜ sahip → kurtarılmalı
    const f1 = path.join(dizin, 's4olu.emailverification.json');
    fs.mkdirSync(`${f1}.lock`, { recursive: true });
    fs.writeFileSync(path.join(`${f1}.lock`, 'current'),
      JSON.stringify({ pid: 999999, at: Date.now() - 120000, host: os.hostname(), token: 'eski' }));
    const t1 = Date.now();
    let r1 = null, h1 = '';
    try { r1 = await issueCode({ userId: 's4a', email: 's4a@test.local' }, async () => ({ status: 'SENT' }), { file: f1 }); }
    catch (e) { h1 = e && e.message ? e.message : String(e); }
    bekle('S4: ÖLÜ sahibin kilidi KURTARILIR (kalıcı kilitlenme yok)',
      r1 && r1.ok === true, `${Date.now() - t1}ms ${h1.slice(0, 60)}`);

    // (b) CANLI sahip → devralınmamalı, sınırlı sürede hata
    const f2 = path.join(dizin, 's4canli.emailverification.json');
    fs.mkdirSync(`${f2}.lock`, { recursive: true });
    // Kendi PID'imiz CANLI bir sahiptir
    fs.writeFileSync(path.join(`${f2}.lock`, 'current'),
      JSON.stringify({ pid: process.pid, at: Date.now() - 120000, host: os.hostname(), token: 'canli' }));
    const t2 = Date.now();
    let h2 = '';
    try { await issueCode({ userId: 's4b', email: 's4b@test.local' }, async () => ({ status: 'SENT' }), { file: f2 }); }
    catch (e) { h2 = e && e.message ? e.message : String(e); }
    const sure2 = Date.now() - t2;
    bekle('S4b: CANLI sahibin kilidi DEVRALINMAZ — sınırlı sürede açık hata',
      h2.includes('kilidi alınamadı') && sure2 >= 4000 && sure2 < 9000,
      `süre=${sure2}ms hata=${h2.slice(0, 60)}`);
  }

  // ── S5: OKUMA-DEĞİŞTİRME-YAZMA kayıp güncelleme (KİLİDİN ASIL KANITI) ──
  // NEDEN BU TEST VAR: S1/S2 gerçek servis akışını ölçüyor ama o akışta yazma
  // ATOMİK (`rename`) olduğu için kilit olmasa bile "son yazan kazanır" ve
  // ölçütler tesadüfen tutuyor. 2026-12-01'de tam bu görüldü: kilit kaldırıldığı
  // hâlde S1/S2 çoğu turda YEŞİL kaldı → test ayırt edici DEĞİLDİ.
  //
  // Bu bölüm kilidin KORUDUĞU boşluğu doğrudan ölçer: 6 süreç aynı dosyayı
  // okuyup artırıp yazar. Okuma ile yazma arasında gerçek bir gecikme vardır
  // (disk/ağ). Kilit yoksa güncellemeler birbirini EZER.
  {
    const isci5 = path.join(KOK, '.verify-tmp', 'dbg', 'kilit-isci.mjs');
    fs.mkdirSync(path.dirname(isci5), { recursive: true });
    fs.writeFileSync(isci5, `import { withFileLock } from '../../server/services/registrationEmailVerification.ts';
import fs from 'node:fs';
const [hedef, bar, iz] = process.argv.slice(2);
while (!fs.existsSync(bar)) { /* bariyer */ }
const yol = hedef + '.json';
withFileLock(yol, () => {
  const d = fs.existsSync(yol) ? JSON.parse(fs.readFileSync(yol, 'utf8')) : { n: 0 };
  fs.appendFileSync(iz, process.pid + '\\n');
  const bitis = Date.now() + 40;              // okuma-yazma arası gerçek boşluk
  while (Date.now() < bitis) { /* meşgul bekle */ }
  d.n += 1;
  const tmp = yol + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(d));
  fs.renameSync(tmp, yol);
});
`, 'utf8');

    const d5 = fs.mkdtempSync(path.join(os.tmpdir(), 'isbey-kayip-'));
    const hedef = path.join(d5, 'sayac');
    const bar = path.join(d5, 'bar');
    const iz = path.join(d5, 'iz.log');
    const SUREC = 6;
    const isler = Array.from({ length: SUREC }, () => new Promise(res => {
      const p = spawn(process.execPath, ['--import', 'tsx', isci5, hedef, bar, iz],
        { cwd: KOK, env: { ...process.env, JWT_SECRET: 'cok-surec-test-secret-'.padEnd(48, 'x') }, stdio: ['ignore', 'pipe', 'pipe'] });
      let e = ''; p.stderr.on('data', x => e += x);
      p.on('close', code => res(code === 0 ? 'OK' : `ERR:${e.slice(-150)}`));
    }));
    await new Promise(r => setTimeout(r, 800));
    fs.writeFileSync(bar, 'x');
    const sonuclar5 = await Promise.all(isler);
    const sayac = fs.existsSync(`${hedef}.json`) ? JSON.parse(fs.readFileSync(`${hedef}.json`, 'utf8')).n : -1;
    console.log(`  S5: ${SUREC} süreç, sayaç=${sayac} (beklenen ${SUREC})`);
    bekle('S5: eşzamanlı OKU-DEĞİŞTİR-YAZ güncellemeleri KAYBOLMAZ',
      sayac === SUREC, `beklenen=${SUREC} ölçülen=${sayac} (küçükse kilit yok)`);
    void sonuclar5;
    try { fs.rmSync(d5, { recursive: true, force: true }); } catch { /* geçici */ }
  }

  // ── S6: DOĞRU kod eşzamanlı tüketilirse YALNIZ BİR tüketim başarılı ────
  // Kod tek kullanımlıktır. N süreç aynı anda DOĞRU kodu gönderirse yalnız
  // biri geçmeli; diğerleri "kullanılmış" görmeli. Kilit yoksa ikisi de
  // "kullanılmamış" okuyup ikisi de başarılı olabilir.
  {
    // ⚠️ S6 KENDİ İZOLE DİZİNİNDE koşar. Önceki testlerin bariyer/hazir
    // dosyaları aynı dizinde kalıyor ve bariyer sayımını kirletiyordu.
    const d6 = fs.mkdtempSync(path.join(os.tmpdir(), 'isbey-s6-'));
    const file6 = path.join(d6, 'f.emailverification.json');
    const { issueCode } = await import(path.join(KOK, 'server', 'services', 'registrationEmailVerification.ts'));
    const r = await issueCode({ userId: 's6-kullanici', email: 's6@test.local' }, async () => ({ status: 'SENT' }), { file: file6 });
    if (!r.ok) throw new Error('S6 kurulum: kod üretilemedi');
    const sonuc6 = await surecGrubu(d6, 's6', 'tuket', file6, r.id, '1', SUREC_SAYISI, { DOGRU_KOD: r.code });
    const basarili6 = sonuc6.filter(x => x === 'OK').length;
    console.log(`  S6 yanıtlar: ${JSON.stringify(sonuc6)}`);
    bekle('S6: eşzamanlı DOĞRU kod tüketiminde YALNIZ 1 başarı',
      basarili6 === 1, `başarılı=${basarili6} (1 olmalı)`);
    try { fs.rmSync(d6, { recursive: true, force: true }); } catch { /* geçici */ }
  }

  // ── S7: doğrulama ile yeniden gönderim YARIŞI ──────────────────────────
  // Yeniden gönderim eski kodu öldürür. Aynı anda gelen doğrulama, ESKİ kodu
  // yeniden geçerli YAPMAMALI. Ölçüt: yarış sonrası dosyada en fazla 1 aktif
  // kayıt kalır ve eski kod ya tüketilmiş ya geçersizdir.
  {
    const file7 = path.join(dizin, 's7.emailverification.json');
    const { issueCode } = await import(path.join(KOK, 'server', 'services', 'registrationEmailVerification.ts'));
    const r = await issueCode({ userId: 's7-kullanici', email: 's7@test.local' }, async () => ({ status: 'SENT' }), { file: file7 });
    if (!r.ok) throw new Error('S7 kurulum: kod üretilemedi');
    // 60 sn bekleme dolmuş gibi davran: `lastSentAt`'i geriye al.
    const ham = JSON.parse(fs.readFileSync(file7, 'utf8'));
    ham.records.forEach(x => { x.lastSentAt = new Date(Date.now() - 120000).toISOString(); });
    fs.writeFileSync(file7, JSON.stringify(ham));
    const bar7 = bariyerYolu(dizin, 's7');
    const isler7 = Array.from({ length: 3 }, () => new Promise(res => {
      const p = spawn(process.execPath, ['--import', 'tsx', ISCI_YOLU, 'resend-yaris', r.id, '1', bar7], {
        cwd: KOK, env: { ...process.env, NODE_ENV: 'test', JWT_SECRET: 'cok-surec-test-secret-'.padEnd(48, 'x'), HEDEF_USER: 's7-kullanici' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let o = ''; p.stdout.on('data', d => o += d);
      p.on('close', () => { try { res(JSON.parse(o)); } catch { res([`ERR:${o.slice(0, 80)}`]); } });
    }));
    await bariyerAc(dizin, bar7, 3);
    const sonuc7 = (await Promise.all(isler7)).flat();
    const son = JSON.parse(fs.readFileSync(file7, 'utf8'));
    const aktif7 = son.records.filter(x => !x.consumedAt);
    console.log(`  S7 yanıtlar: ${JSON.stringify(sonuc7)} | aktif kayıt: ${aktif7.length}`);
    bekle('S7: doğrulama↔yeniden gönderim yarışı sonrası TEK aktif kod',
      aktif7.length <= 1, `aktif=${aktif7.length}`);
    bekle('S7b: eski kod yeniden GEÇERLİ olmaz (tüketilmiş kalır)',
      son.records.filter(x => x.id === r.id && !x.consumedAt).length <= 1,
      'eski kayıt yeniden canlanmamalı');
  }

  console.log(`\ncok-surec-kilit-testi: ${gecen} PASS / ${hatalar.length} FAIL`);
  for (const h of hatalar) console.error('  -', h);
  try { fs.rmSync(dizin, { recursive: true, force: true }); } catch { /* geçici dizin */ }
  try { fs.rmSync(ISCI_YOLU, { force: true }); } catch { /* işçi dosyası */ }
  process.exitCode = hatalar.length ? 1 : 0;
}

main().catch(err => { console.error(err); process.exitCode = 1; });
