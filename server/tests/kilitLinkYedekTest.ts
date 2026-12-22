/**
 * İŞBEY CLOUD — KİLİT: linkSync BAŞARISIZ OLUNCA O_EXCL YEDEĞİ (2026-12-23)
 * ==========================================================================
 * Ölçülen değişmez (Windows koşumunda 17 süit 503 verdi — kök neden):
 *   `atomikSahiplen` hard-link (`fs.linkSync`) ile sahipleniyordu. Bazı Windows
 *   ortamlarında (antivirüs / farklı FS) `linkSync` EPERM/ENOTSUP/EXDEV veriyor
 *   ve eski kod bunu YUTUP `false` dönüyordu → kilit İLK ALIMDA bile
 *   alınamıyordu (kilitMesgulKapisi L0 FAIL, kilitli uçlar 503).
 *
 * Yedek: `linkSync` EEXIST dışında bir kodla düşerse `openSync(hedef, 'wx')`
 * (O_CREAT|O_EXCL) atomik sahiplenme. Aşağıda `fs.linkSync` yapay olarak
 * EPERM fırlatacak şekilde değiştirilir ve kilit sözleşmesi AYNEN doğrulanır:
 *   Y1 ilk alım BAŞARILI olur (yedek yol),
 *   Y2 canlı kilit varken ikinci alım REDDEDİLİR (karşılıklı dışlama),
 *   Y3 bırakma kaydı GERÇEKTEN kaldırır; yeniden alınır,
 *   Y4 sahiplik kaydı canlı pid + doğru token taşır (içerik bozulmaz),
 *   Y5 hedef önceden var olan (canlı) kilitte yedek yol EZMEZ — salon kontrolü.
 * Ağa ÇIKMAZ. Yalnız geçici dizin.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'isbey-kilit-link-yedek-'));
const kilitDizini = path.join(directory, 'hesap.lock');

const { kilidiAlSenkron } = await import('../services/kilit/fileLock');

const orijinalLink = fs.linkSync;
let linkCagrisi = 0;
(fs as any).linkSync = (...args: any[]) => {
  linkCagrisi++;
  const e: any = new Error('EPERM: operation not permitted, link (test taklidi)');
  e.code = 'EPERM';
  throw e;
};

let gecen = 0;
function bekle(ad: string, kosul: boolean, ek = '') {
  if (kosul) { gecen++; console.log(`PASS: ${ad}${ek ? ` — ${ek}` : ''}`); }
  else { console.log(`FAIL: ${ad}${ek ? ` — ${ek}` : ''}`); process.exitCode = 1; }
}

try {
  // Y1: linkSync EPERM olsa bile ilk alım BAŞARILI (yedek yol)
  const birinci = kilidiAlSenkron(kilitDizini, undefined, 0);
  bekle('Y1 linkSync EPERM iken ilk alım BAŞARILI (O_EXCL yedeği)', birinci !== null);
  if (!birinci) {
    console.error('Kilit yedek yoluyla da kurulamadı; ölçümler anlamsız.');
    process.exit(1);
  }
  bekle('Y1b linkSync gerçekten çağrıldı (taklit devrede)', linkCagrisi > 0, `çağrı=${linkCagrisi}`);

  // Y4: sahiplik kaydı CANLI pid + token taşır, içerik geçerli JSON'dur
  const kayit = JSON.parse(fs.readFileSync(path.join(kilitDizini, 'current'), 'utf8'));
  bekle('Y4 sahiplik kaydı canlı pid taşır', kayit.pid === process.pid, `pid=${kayit.pid}`);
  bekle('Y4b sahiplik kaydı token taşır', typeof kayit.token === 'string' && kayit.token.length > 0);

  // Y2: canlı kilit varken ikinci alım REDDEDİLİR
  const ikinci = kilidiAlSenkron(kilitDizini, undefined, 0);
  bekle('Y2 canlı kilit varken ikinci alım reddedilir', ikinci === null);

  // Y3: bırakma kaydı GERÇEKTEN kaldırır; yeniden alınır
  birinci.birak();
  bekle('Y3 bırakma sonrası kayıt KALMAZ', !fs.existsSync(path.join(kilitDizini, 'current')));
  const ucuncu = kilidiAlSenkron(kilitDizini, undefined, 0);
  bekle('Y3b bırakıldıktan sonra yeniden alınır', ucuncu !== null);
  ucuncu?.birak();

  // Y5: önceden var olan CANLI kaydın üzerine YAZILMAZ (openSync 'wx' EEXIST)
  fs.mkdirSync(kilitDizini, { recursive: true });
  const canliKayit = JSON.stringify({ pid: process.pid, at: Date.now(), host: os.hostname(), token: 'diger-surec' });
  fs.writeFileSync(path.join(kilitDizini, 'current'), canliKayit);
  const yabanci = kilidiAlSenkron(kilitDizini, undefined, 0);
  bekle('Y5 var olan canlı kilit yedek yolla EZİLMEZ', yabanci === null);
  bekle('Y5b var olan kayıt değişmedi', fs.readFileSync(path.join(kilitDizini, 'current'), 'utf8') === canliKayit);

  console.log(`\nKilit link yedeği: ${gecen} PASS`);
} finally {
  (fs as any).linkSync = orijinalLink;
}
