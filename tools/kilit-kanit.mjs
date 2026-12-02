#!/usr/bin/env node
/**
 * KİLİDİN KARŞILIKLI DIŞLAMA KANITI (2026-12-02)
 * ===============================================
 * `withFileLock` gerçekten iki süreci AYNI ANDA kritik bölgeye sokmuyor mu?
 * Bu betik TAKLİT ETMEZ: N ayrı Node süreci, ortak bariyerle aynı anda başlar,
 * her biri kilit içinde sayaç okur → bekler → yazar.
 *
 * Ölçülen değişmezler:
 *   K1. Sayaç TAM N olmalı (kayıp güncelleme yok).
 *   K2. Aynı anda kritik bölgede EN FAZLA 1 süreç olmalı (IN/OUT izi).
 *
 * Çalıştırma: node tools/kilit-kanit.mjs [süreçSayısı]
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KOK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const N = Number(process.argv[2] || 12);
const KRITIK_MS = 20;

const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kilit-kanit-'));
const hedef = path.join(d, 'sayac');
const bar = path.join(d, 'bar');
const iz = path.join(d, 'iz.log');
fs.writeFileSync(hedef + '.json', '{"n":0}');

const isci = path.join(d, 'isci.mjs');
fs.writeFileSync(isci, `import { withFileLock } from ${JSON.stringify(path.join(KOK, 'server/services/registrationEmailVerification.ts'))};
import fs from 'node:fs';
const [hedef, bar, iz, pid] = process.argv.slice(2);
fs.writeFileSync(bar + '.hazir.' + pid, 'x');
while (!fs.existsSync(bar)) { /* bariyer */ }
await withFileLock(hedef, () => {
  const yol = hedef + '.json';
  const veri = JSON.parse(fs.readFileSync(yol, 'utf8'));
  fs.appendFileSync(iz, 'IN ' + pid + '\\n');
  const bitis = Date.now() + ${KRITIK_MS};
  while (Date.now() < bitis) { /* kritik bölgede kal */ }
  veri.n += 1;
  fs.writeFileSync(yol, JSON.stringify(veri));
  fs.appendFileSync(iz, 'OUT ' + pid + '\\n');
});
`);

const isler = Array.from({ length: N }, (_, i) => new Promise(res => {
  const p = spawn(process.execPath, ['--import', 'tsx', isci, hedef, bar, iz, 'p' + i],
    { cwd: KOK, stdio: ['ignore', 'pipe', 'pipe'] });
  let e = ''; p.stderr.on('data', x => e += x);
  p.on('close', () => res(e.trim()));
}));

// TÜM süreçler hazır olana kadar bekle, sonra bariyeri aç
const son = Date.now() + 30000;
while (Date.now() < son) {
  if (fs.readdirSync(d).filter(n => n.includes('.hazir.')).length >= N) break;
  await new Promise(r => setTimeout(r, 20));
}
fs.writeFileSync(bar, 'x');

const hatalar = (await Promise.all(isler)).filter(Boolean);
const sayac = JSON.parse(fs.readFileSync(hedef + '.json', 'utf8')).n;
const satirlar = fs.existsSync(iz) ? fs.readFileSync(iz, 'utf8').trim().split('\n') : [];
let icerde = 0, ihlal = 0;
for (const s of satirlar) {
  if (s.startsWith('IN ')) { icerde++; if (icerde > 1) ihlal++; }
  else if (s.startsWith('OUT ')) icerde--;
}

const k1 = sayac === N;
const k2 = ihlal === 0;
const k3 = hatalar.length === 0;

console.log(`K1 sayaç      : ${sayac}/${N} ${k1 ? 'PASS' : 'FAIL (kayıp güncelleme)'}`);
console.log(`K2 eşzamanlı  : ihlal=${ihlal} ${k2 ? 'PASS' : 'FAIL (aynı anda >1 süreç kritik bölgede)'}`);
console.log(`K3 süreç hatası: ${hatalar.length} ${k3 ? 'PASS' : 'FAIL'}`);
if (hatalar.length) console.log('  örnek:', hatalar[0].split('\n').slice(-2).join(' '));
console.log(k1 && k2 && k3 ? '\nKİLİT: PASS' : '\nKİLİT: FAIL');

try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* geçici dizin */ }
process.exitCode = (k1 && k2 && k3) ? 0 : 1;
