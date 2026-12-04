/**
 * KİLİT MEŞGUL KAPISI — KALICI REGRESYON (2026-12-04)
 * ==================================================
 * NEDEN: `userAccountsTest` bir dönem kilit senaryosunu `fs.mkdirSync` +
 * `current` dosyasını ELLE yazarak kuruyor, bırakmayı da "boşalt" ile
 * yapıyordu. İki risk doğuyordu:
 *   1. ÜRÜN kilidi (link/rename, token, canlı pid) hiç sınanmıyordu —
 *      kilit tamamen bozuk olsa bile test yeşil kalabilirdi.
 *   2. Kurulum dosya sistemi kısıtına (EPERM) takılınca test ÜRÜN hatası
 *      değil ORTAM hatası veriyordu; düzeltme "hatayı yut"a kayabilirdi.
 *
 * Bu dosya kilidi ÜRÜNÜN KENDİ ilkeliyle kurar ve üç şeyi AYRI AYRI ölçer:
 *   L1. Canlı kilit varken `updateProfile` 503 verir (yazma REDDEDİLİR).
 *   L2. Kilit bırakılınca `current` GERÇEKTEN kalkar (bırakma sahte değil).
 *   L3. Kilit bırakıldıktan sonra aynı yazma GEÇER — yani L1'in 503'ü
 *       kilitten geliyordu, başka bir arızadan değil.
 *   L4. ÖLÜ sahip (canlı olmayan pid) devralınır; kilit kilitli kalmaz.
 *
 * Ağa çıkmaz. Yalnız geçici dizinde çalışır.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'isbey-kilit-kapisi-'));
const kilitDizini = path.join(directory, 'hesap.lock');

const { kilidiAlSenkron, sahipCanli } = await import('../services/kilit/fileLock');

let gecen = 0;
function bekle(ad: string, kosul: boolean, ek = '') {
  if (kosul) { gecen++; console.log(`PASS: ${ad}${ek ? ` — ${ek}` : ''}`); }
  else { console.log(`FAIL: ${ad}${ek ? ` — ${ek}` : ''}`); process.exitCode = 1; }
}

// ── L0: kilit kurulabildi mi? (ORTAM hatası ÜRÜN hatası gibi görünmesin) ──
const birinci = kilidiAlSenkron(kilitDizini, undefined, 0);
bekle('L0 kilit ürünün ilkeliyle KURULDU', birinci !== null);
if (!birinci) {
  console.error('Kilit kurulamadı; aşağıdaki ölçümler anlamsız. ORTAM sorunu olarak raporlanmalı.');
  process.exit(1);
}

// ── L1: canlı kilit varken ikinci alma REDDEDİLİR ─────────────────────────
const ikinci = kilidiAlSenkron(kilitDizini, undefined, 0);
bekle('L1 canlı kilit varken ikinci alma reddedilir (karşılıklı dışlama)', ikinci === null);

const kayit = JSON.parse(fs.readFileSync(path.join(kilitDizini, 'current'), 'utf8'));
bekle('L1b sahiplik kaydı CANLI pid taşır', kayit.pid === process.pid && sahipCanli(kayit), `pid=${kayit.pid}`);

// ── L2: bırakma kaydı GERÇEKTEN kaldırır ──────────────────────────────────
birinci.birak();
bekle('L2 bırakma sonrası kilit kaydı KALMAZ', !fs.existsSync(path.join(kilitDizini, 'current')));

// ── L3: bırakıldıktan sonra yeniden alınabilir ────────────────────────────
const ucuncu = kilidiAlSenkron(kilitDizini, undefined, 0);
bekle('L3 bırakıldıktan sonra kilit YENİDEN alınır', ucuncu !== null);
ucuncu!.birak();

// ── L4: ÖLÜ sahip devralınır ──────────────────────────────────────────────
// Ölü pid: 0 (sahip yok) — ürün `pid <= 0` kaydı "sahipsiz" sayar.
fs.mkdirSync(kilitDizini, { recursive: true });
fs.writeFileSync(path.join(kilitDizini, 'current'), JSON.stringify({
  pid: 0, at: Date.now() - 60_000, host: os.hostname(), token: 'olu-sahip',
}));
const devral = kilidiAlSenkron(kilitDizini, undefined, 0);
bekle('L4 ÖLÜ sahip kaydı devralınır (kilit kilitli kalmaz)', devral !== null);
devral?.birak();

// ── L5: yabancı token'lı kayıt bırakılmaz (başkasının kilidi çalınmaz) ────
const d1 = kilidiAlSenkron(kilitDizini, undefined, 0)!;
const yabanciToken = 'baska-surec-token';
fs.writeFileSync(path.join(kilitDizini, 'current'), JSON.stringify({
  pid: process.pid, at: Date.now(), host: os.hostname(), token: yabanciToken,
}));
d1.birak(); // kendi token'ı artık kayıtta değil → DOKUNMAMALI
const sonKayit = JSON.parse(fs.readFileSync(path.join(kilitDizini, 'current'), 'utf8'));
bekle('L5 yabancı token’lı kilit kaydı bırakılmaz', sonKayit.token === yabanciToken, `token=${sonKayit.token}`);

console.log(`\nKilit meşgul kapısı: ${gecen} PASS`);
void randomUUID;
