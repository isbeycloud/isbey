#!/usr/bin/env node
/**
 * KİLİT REGRESYON KOŞUCUSU (2026-12-02)
 * =====================================
 * docs/117'de BAŞARISIZ olan senaryoları regresyon testine çevirir.
 * Gerçek süreçler (spawn) + gerçek dosya sistemi. Taklit yok.
 *
 * Senaryolar:
 *   olu-kilit   Tek önceden hazırlanmış ÖLÜ kilit + bariyer + 12 süreç (16 tur)
 *   eperm       `unlink` EPERM veren dizinde eşzamanlı giriş + ardışık işlem
 *   oldur       Kilit sahibi kritik bölümde SIGKILL + bariyerli eşzamanlı kurtarma
 *   tuketim     Aynı doğrulama kodunda tam 1 başarılı tüketim
 *   yaris       issue / resend / prune yarışları (tek aktif kod)
 *   negatif     KİLİT DEVRE DIŞI iken aynı senaryo — testin yarışı YAKALADIĞINI gösterir
 *
 * Her turda ölçülen değişmezler:
 *   K1 sayaç/veri bütünlüğü (kayıp güncelleme yok)
 *   K2 karşılıklı dışlama (aynı anda en fazla 1 süreç kritik bölgede)
 *   K3 sınırlı sürede tamamlanma (asılı kalan yok)
 *
 * Çalıştırma:
 *   node tools/kilit-regresyon/kos.mjs [senaryo...]
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BURASI = path.dirname(fileURLToPath(import.meta.url));
const KOK = path.resolve(BURASI, '..', '..');
const ISCI = path.join(BURASI, 'isci.mjs');
const N = Number(process.env.N || 12);
const TUR = Number(process.env.TUR || 16);
const TUR_SURE_SINIRI = Number(process.env.TUR_SURE_SINIRI || 60000);

// Kod üretimi/tüketimi JWT_SECRET'ten türetilen HMAC anahtarını kullanır.
// Test ortamı için sabit, uzun bir anahtar (üretim sırrı DEĞİL).
process.env.JWT_SECRET ||= 'kilit-regresyon-test-secret-'.padEnd(48, 'x');
process.env.NODE_ENV ||= 'test';

/**
 * EPERM alan dizin: İŞBEY mount'u silmeye izin vermiyor (FUSE).
 * ⚠️ Bu yüzden dizin HER KOŞUMDA BENZERSİZ açılır; önceki koşumun artıkları
 * silinemez ve testi kirletir. Artıklar `.gitignore`'da.
 */
const EPERM_TABAN = path.join(KOK, '.kilit-regresyon-eperm', `kosum-${Date.now()}-${process.pid}`);

const sonuclar = [];
function kaydet(ad, gecti, ayrinti) {
  sonuclar.push({ ad, gecti, ayrinti });
  console.log(`${gecti ? 'PASS' : 'FAIL'}  ${ad}${ayrinti ? `  — ${ayrinti}` : ''}`);
}

/** Bir süreci çalıştırır; süre sınırında öldürür (asılı kalma testi). */
function calistir(mod, hedef, iz, pid, bariyer, ekstra = '') {
  return new Promise(resolve => {
    const p = spawn(process.execPath, ['--import', 'tsx', ISCI, mod, hedef, iz, pid, bariyer || '', ekstra],
      { cwd: KOK, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env } });
    let stderr = '';
    p.stderr.on('data', x => { stderr += String(x); });
    const zamanlayici = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* yok */ } }, TUR_SURE_SINIRI);
    p.on('close', (kod, sinyal) => {
      clearTimeout(zamanlayici);
      if (stderr.trim() && !stderr.includes('ExperimentalWarning')) {
        fs.appendFileSync(iz, `STDERR ${pid} ${stderr.trim().split('\n').slice(-1)[0]}\n`);
      }
      if (sinyal === 'SIGKILL') fs.appendFileSync(iz, `SON ${pid} ZAMAN_ASIMI 0\n`);
      resolve();
    });
  });
}

/** Bariyer: tüm süreçler hazır olana kadar bekle, sonra hepsini birden sal. */
async function bariyerliKos(liste, bariyer, iz) {
  const son = Date.now() + 40000;
  while (Date.now() < son) {
    const hazir = fs.readdirSync(path.dirname(bariyer)).filter(a => a.includes('.hazir.')).length;
    if (hazir >= liste.length) break;
    await new Promise(r => setTimeout(r, 15));
  }
  const hazir = fs.readdirSync(path.dirname(bariyer)).filter(a => a.includes('.hazir.')).length;
  fs.writeFileSync(bariyer, 'x');
  await Promise.all(liste);
  return hazir;
}

function izOku(iz) {
  if (!fs.existsSync(iz)) return { ihlal: 0, maxIcerde: 0, sonuclar: {}, toplam: 0 };
  const satirlar = fs.readFileSync(iz, 'utf8').trim().split('\n').filter(Boolean);
  let icerde = 0, ihlal = 0, maxIcerde = 0;
  const snc = {};
  for (const s of satirlar) {
    if (s.startsWith('IN ')) { icerde++; maxIcerde = Math.max(maxIcerde, icerde); if (icerde > 1) ihlal++; }
    else if (s.startsWith('OUT ')) icerde--;
    else if (s.startsWith('SON ')) {
      const p = s.trim().split(' ');
      const durum = p[2] === 'OK' || p[2] === 'BLOK' ? p[2] : (p[2] || '').split(':')[0];
      snc[durum] = (snc[durum] || 0) + 1;
    }
  }
  return { ihlal, maxIcerde, sonuclar: snc, toplam: satirlar.length };
}

function tmpDizin(ad) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `kilit-reg-${ad}-`));
}

// ═══════════════════════════════════════════════════════════════════════
// 1. ÖLÜ KİLİT + BARIYER + 12 SÜREÇ  (117'de 11/16 tur FAIL idi)
// ═══════════════════════════════════════════════════════════════════════
async function senaryoOluKilit() {
  let gecen = 0;
  const ihlaller = [];
  for (let tur = 0; tur < TUR; tur++) {
    const d = tmpDizin('olu');
    const hedef = path.join(d, 'sayac');
    const iz = path.join(d, 'iz.log');
    const bar = path.join(d, 'bar');
    fs.writeFileSync(`${hedef}.json`, '{"n":0}');

    // ÖNCEDEN VAR OLAN ÖLÜ SAHİP: pid 999999 yaşamiyor, kayıt 5 sn eski.
    // Eski tasarımın devralma yarışını tetikleyen tam kurulum.
    const kd = `${hedef}.lock`;
    fs.mkdirSync(kd, { recursive: true });
    fs.writeFileSync(path.join(kd, 'owner.olu-sahip'), JSON.stringify({
      pid: 999999, at: Date.now() - 5000, host: os.hostname(), token: 'olu-sahip',
    }));

    const cocuklar = Array.from({ length: N }, (_, i) => calistir('kilit', hedef, iz, `p${i}`, bar));
    await bariyerliKos(cocuklar, bar, iz);

    const sayac = JSON.parse(fs.readFileSync(`${hedef}.json`, 'utf8')).n;
    const r = izOku(iz);
    const k1 = sayac === N;
    const k2 = r.ihlal === 0;
    const k3 = !Object.keys(r.sonuclar).some(k => k === 'HATA' || k === 'ZAMAN_ASIMI' || k === 'BARIYER_TIMEOUT');
    if (k1 && k2 && k3) gecen++; else ihlaller.push(`tur${tur}: sayaç=${sayac}/${N} ihlal=${r.ihlal} sonuç=${JSON.stringify(r.sonuclar)}`);
  }
  kaydet(`1) ölü kilit + bariyer + ${N} süreç × ${TUR} tur`, gecen === TUR, `${gecen}/${TUR} tur geçti${ihlaller.length ? ` | ${ihlaller[0]}` : ''}`);
}

// ═══════════════════════════════════════════════════════════════════════
// 2. EPERM: unlink başarısız olan dizinde eşzamanlı + ardışık
// ═══════════════════════════════════════════════════════════════════════
async function senaryoEperm() {
  fs.mkdirSync(EPERM_TABAN, { recursive: true });
  const probe = path.join(EPERM_TABAN, 'probe.txt');
  fs.writeFileSync(probe, 'x');
  let epermVar = false;
  try { fs.unlinkSync(probe); } catch (e) { epermVar = e?.code === 'EPERM'; }
  if (!epermVar) {
    kaydet('2) EPERM eşzamanlı giriş', true, 'ATLANDI: bu dosya sisteminde unlink EPERM vermiyor');
    return;
  }

  // 2a) ARDIŞIK: 5 istek, her biri kilit bırakırken EPERM alacak
  {
    const d = path.join(EPERM_TABAN, 'ardisik');
    fs.mkdirSync(d, { recursive: true });
    const hedef = path.join(d, 'sayac');
    const iz = path.join(d, 'iz.log');
    fs.writeFileSync(`${hedef}.json`, '{"n":0}');
    fs.writeFileSync(iz, '');
    for (let i = 0; i < 5; i++) await calistir('kilit', hedef, iz, `a${i}`, null);
    const n = JSON.parse(fs.readFileSync(`${hedef}.json`, 'utf8')).n;
    const r = izOku(iz);
    kaydet('2a) EPERM ardışık 5 istek', n === 5, `sayaç=${n}/5 sonuç=${JSON.stringify(r.sonuclar)}`);
  }

  // 2b) EŞZAMANLI: 12 süreç × 4 tur  (117'de 4/4 tur FAIL idi)
  let gecen = 0; const ihlaller = [];
  for (let tur = 0; tur < 4; tur++) {
    const d = path.join(EPERM_TABAN, `esz${tur}`);
    fs.mkdirSync(d, { recursive: true });
    const hedef = path.join(d, 'sayac');
    const iz = path.join(d, 'iz.log');
    const bar = path.join(d, 'bar');
    fs.writeFileSync(`${hedef}.json`, '{"n":0}');
    fs.writeFileSync(iz, '');
    const cocuklar = Array.from({ length: N }, (_, i) => calistir('kilit', hedef, iz, `e${i}`, bar));
    await bariyerliKos(cocuklar, bar, iz);
    const n = JSON.parse(fs.readFileSync(`${hedef}.json`, 'utf8')).n;
    const r = izOku(iz);
    const k1 = n === N, k2 = r.ihlal === 0;
    const k3 = !Object.keys(r.sonuclar).some(k => k === 'HATA' || k === 'ZAMAN_ASIMI');
    if (k1 && k2 && k3) gecen++; else ihlaller.push(`tur${tur}: sayaç=${n}/${N} ihlal=${r.ihlal} sonuç=${JSON.stringify(r.sonuclar)}`);
  }
  kaydet('2b) EPERM eşzamanlı 12 süreç × 4 tur', gecen === 4, `${gecen}/4 tur geçti${ihlaller.length ? ` | ${ihlaller[0]}` : ''}`);
}

// ═══════════════════════════════════════════════════════════════════════
// 3. SAHİP KRİTİK BÖLÜMDE SIGKILL → bariyerli eşzamanlı kurtarma
// ═══════════════════════════════════════════════════════════════════════
async function senaryoOldur() {
  let gecen = 0; const ihlaller = [];
  const TUR_OLDUR = 5;
  for (let tur = 0; tur < TUR_OLDUR; tur++) {
    const d = tmpDizin('oldur');
    const hedef = path.join(d, 'sayac');
    const iz = path.join(d, 'iz.log');
    const bar = path.join(d, 'bar');
    fs.writeFileSync(`${hedef}.json`, '{"n":0}');

    // Sahip: kilit içinde sonsuza kadar bekle, dışarıdan SIGKILL
    const sahipKod = path.join(d, 'sahip.mjs');
    fs.writeFileSync(sahipKod, `
import fs from 'node:fs';
import { withFileLock } from ${JSON.stringify(path.join(KOK, 'server/services/registrationEmailVerification.ts'))};
const [hedef, iz] = process.argv.slice(2);
await withFileLock(hedef, () => {
  fs.appendFileSync(iz, 'SAHIP_IN\\n');
  const son = Date.now() + 120000;
  while (Date.now() < son) {}
});
`);
    const sahip = spawn(process.execPath, ['--import', 'tsx', sahipKod, hedef, iz], { cwd: KOK, stdio: 'ignore' });
    const son = Date.now() + 25000;
    while (Date.now() < son && !(fs.existsSync(iz) && fs.readFileSync(iz, 'utf8').includes('SAHIP_IN'))) {
      await new Promise(r => setTimeout(r, 20));
    }
    // TANI: sahip öldürülmeden ÖNCE kilit dizinindeki durumu kaydet
    const kd = `${hedef}.lock`;
    const once = fs.existsSync(kd) ? fs.readdirSync(kd).map(a => { try { return a + '=' + fs.readFileSync(`${kd}/${a}`, 'utf8').slice(0, 90); } catch { return a + '=?'; } }) : ['(dizin yok)'];
    sahip.kill('SIGKILL');
    await new Promise(r => sahip.on('close', r));
    if (process.env.TANI) console.log(`  [tanı tur${tur}] sahip ölümü öncesi:`, once.join(' | '));

    // Bariyerli 12 süreç: kurtarmayı AYNI ANDA denemeli
    // ⚠️ İŞÇİLER ÖLDÜRÜLEN SAHİPTEN ÖNCE BAŞLATILMALI DEĞİL — ama PID
    // YENİDEN KULLANIMI da engellenmeli: sahip öldükten hemen sonra spawn
    // edilen bir süreç AYNI PID'i alabilir ve eski kaydı "canlı" gösterir.
    // Kilit bunu başlangıç zamanıyla ayırır; yine de ölçümü netleştirmek için
    // her turda durum dosyasını açıkça raporlarız.
    const cocuklar = Array.from({ length: N }, (_, i) => calistir('kilit', hedef, iz, `k${i}`, bar));
    const hazirSayisi = await bariyerliKos(cocuklar, bar, iz);
    if (hazirSayisi !== N) ihlaller.push(`tur${tur}: BARIYER eksik ${hazirSayisi}/${N}`);

    const n = JSON.parse(fs.readFileSync(`${hedef}.json`, 'utf8')).n;
    const r = izOku(iz);
    const k1 = n === N, k2 = r.ihlal === 0;
    const k3 = !Object.keys(r.sonuclar).some(k => k === 'HATA' || k === 'ZAMAN_ASIMI');
    if (k1 && k2 && k3) gecen++;
    else {
      const kd2 = `${hedef}.lock`;
      const durum = fs.existsSync(kd2) ? fs.readdirSync(kd2).map(a => { try { return a + '=' + fs.readFileSync(`${kd2}/${a}`, 'utf8').slice(0, 80); } catch { return a + '=?'; } }) : ['(yok)'];
      ihlaller.push(`tur${tur}: sayaç=${n}/${N} ihlal=${r.ihlal} sonuç=${JSON.stringify(r.sonuclar)} KILIT=${durum.join('|').slice(0, 400)}`);
    }
  }
  kaydet(`3) kritik bölümde SIGKILL + bariyerli ${N} süreç × ${TUR_OLDUR} tur`, gecen === TUR_OLDUR,
    `${gecen}/${TUR_OLDUR} tur geçti${ihlaller.length ? ` | ${ihlaller[0]}` : ''}`);
}

// ═══════════════════════════════════════════════════════════════════════
// 4. AYNI KODDA TAM 1 BAŞARILI TÜKETİM
// ═══════════════════════════════════════════════════════════════════════
async function senaryoTuketim() {
  const { issueCode } = await import(path.join(KOK, 'server/services/registrationEmailVerification.ts'));
  let gecen = 0; const ihlaller = [];
  const TUR_TUKET = 5;
  for (let tur = 0; tur < TUR_TUKET; tur++) {
    const d = tmpDizin('tuket');
    const hedef = path.join(d, 'verification.json');
    const iz = path.join(d, 'iz.log');
    fs.writeFileSync(iz, '');
    let kod = '';
    const kayit = await issueCode({ userId: 'regresyon', email: 'regresyon@test.local' },
      async (c) => { kod = c; return { status: 'SENT' }; }, { file: hedef });
    if (!kayit.ok) { ihlaller.push(`tur${tur}: kod üretilemedi`); continue; }

    const bar = path.join(d, 'bar');
    // ⚠️ KOD, süreçler SPAWN EDİLMEDEN ÖNCE ortam değişkenine yazılmalı;
    // aksi hâlde çocuklar boş kod alır ve hepsi RED döner (ölçüldü: 12 RED).
    process.env.KOD = kod;
    const cocuklar = Array.from({ length: N }, (_, i) =>
      calistir('tuket', hedef, iz, `t${i}`, bar, kayit.id));
    await bariyerliKos(cocuklar, bar, iz);

    const r = izOku(iz);
    const basarili = r.sonuclar.OK || 0;
    if (basarili === 1) gecen++; else ihlaller.push(`tur${tur}: başarılı tüketim=${basarili} sonuç=${JSON.stringify(r.sonuclar)}`);
  }
  kaydet(`4) aynı kodda tam 1 tüketim (${N} süreç × ${TUR_TUKET} tur)`, gecen === TUR_TUKET,
    `${gecen}/${TUR_TUKET} tur geçti${ihlaller.length ? ` | ${ihlaller[0]}` : ''}`);
}

// ═══════════════════════════════════════════════════════════════════════
// 5. ISSUE / RESEND / PRUNE YARIŞLARI — tek aktif kod
// ═══════════════════════════════════════════════════════════════════════
async function senaryoYaris() {
  const d = tmpDizin('yaris');
  const hedef = path.join(d, 'verification.json');
  const iz = path.join(d, 'iz.log');
  const bar = path.join(d, 'bar');
  fs.writeFileSync(iz, '');

  const cocuklar = Array.from({ length: N }, (_, i) => calistir('kod', hedef, iz, `y${i}`, bar));
  await bariyerliKos(cocuklar, bar, iz);

  const r = izOku(iz);
  const ureten = r.sonuclar.OK || 0;
  const blok = r.sonuclar.BLOK || 0;
  const hata = Object.keys(r.sonuclar).filter(k => k === 'HATA' || k === 'ZAMAN_ASIMI').length;

  // Dosyada TAM 1 aktif (tüketilmemiş, süresi geçmemiş) kayıt olmalı.
  const veri = JSON.parse(fs.readFileSync(hedef, 'utf8'));
  const simdi = Date.now();
  const aktif = veri.records.filter(x => !x.consumedAt && Date.parse(x.expiresAt) > simdi);

  const gecti = aktif.length === 1 && ureten <= 1 && hata === 0;
  kaydet(`5) eşzamanlı issue/resend/prune (${N} süreç)`, gecti,
    `üretim=${ureten} blok=${blok} hata=${hata} aktif kayıt=${aktif.length}`);
}

// ═══════════════════════════════════════════════════════════════════════
// 6. NEGATİF KONTROL — kilidi devre dışı bırak, test yarışı YAKALIYOR mu?
// ═══════════════════════════════════════════════════════════════════════
async function senaryoNegatif() {
  // Kilit atlanmış bir varyant: withFileLock doğrudan fn() çağırır.
  const d = tmpDizin('negatif');
  const hedef = path.join(d, 'sayac');
  const iz = path.join(d, 'iz.log');
  const bar = path.join(d, 'bar');
  fs.writeFileSync(`${hedef}.json`, '{"n":0}');
  fs.writeFileSync(iz, '');

  const kilitsizIsci = path.join(d, 'isci-kilitsiz.mjs');
  fs.writeFileSync(kilitsizIsci, `
import fs from 'node:fs';
const [hedef, iz, pid, bar] = process.argv.slice(2);
fs.writeFileSync(bar + '.hazir.' + pid, 'x');
while (!fs.existsSync(bar)) {}
try {
  fs.appendFileSync(iz, 'IN ' + pid + ' ' + Date.now() + '\\n');
  const v = JSON.parse(fs.readFileSync(hedef + '.json', 'utf8'));
  const b = Date.now() + 15; while (Date.now() < b) {}
  v.n += 1;
  fs.writeFileSync(hedef + '.json', JSON.stringify(v));
  fs.appendFileSync(iz, 'OUT ' + pid + ' ' + Date.now() + '\\n');
  fs.appendFileSync(iz, 'SON ' + pid + ' OK 0\\n');
} catch (e) { fs.appendFileSync(iz, 'SON ' + pid + ' HATA 0\\n'); }
`);

  const cocuklar = Array.from({ length: N }, (_, i) => new Promise(resolve => {
    const p = spawn(process.execPath, [kilitsizIsci, hedef, iz, `n${i}`, bar], { cwd: KOK, stdio: 'ignore' });
    p.on('close', resolve);
  }));
  await bariyerliKos(cocuklar, bar, iz);

  const n = JSON.parse(fs.readFileSync(`${hedef}.json`, 'utf8')).n;
  const r = izOku(iz);
  // Negatif kontrol GEÇERLİ demek: yarış GÖRÜLMELİ (sayaç < N veya ihlal > 0).
  const yarisGorundu = n < N || r.ihlal > 0;
  kaydet('6) negatif kontrol (kilit yok) — yarış yakalanmalı', yarisGorundu,
    `sayaç=${n}/${N} ihlal=${r.ihlal}`);
}

// ═══════════════════════════════════════════════════════════════════════
const HEPSI = {
  'olu-kilit': senaryoOluKilit,
  eperm: senaryoEperm,
  oldur: senaryoOldur,
  tuketim: senaryoTuketim,
  yaris: senaryoYaris,
  negatif: senaryoNegatif,
};

const istenen = process.argv.slice(2).filter(a => !a.startsWith('-'));
const kosulacak = istenen.length ? istenen : Object.keys(HEPSI);

console.log(`KİLİT REGRESYON — ${N} süreç, ${TUR} tur, düğüm ${process.version}`);
console.log('─'.repeat(78));
for (const ad of kosulacak) {
  if (!HEPSI[ad]) { console.log(`bilinmeyen senaryo: ${ad}`); continue; }
  await HEPSI[ad]();
}
console.log('─'.repeat(78));
const basarili = sonuclar.filter(s => s.gecti).length;
console.log(`SONUÇ: ${basarili}/${sonuclar.length} senaryo PASS`);
process.exitCode = basarili === sonuclar.length ? 0 : 1;
