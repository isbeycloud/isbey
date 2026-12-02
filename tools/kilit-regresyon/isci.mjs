#!/usr/bin/env node
/**
 * KİLİT REGRESYON İŞÇİSİ — gerçek süreç, gerçek dosya sistemi, taklit yok.
 *
 * Kullanım:
 *   node isci.mjs <mod> <hedef> <iz> <pid> [bariyer]
 *
 * Modlar:
 *   kilit  → withFileLock içinde oku-bekle-yaz (sayaç bütünlüğü)
 *   kod    → issueCode (aynı kullanıcı için eşzamanlı kod üretimi)
 *   tuket  → verifyCode (aynı kodu N süreç tüketmeye çalışır)
 *
 * Iz dosyasına IN/OUT/SON satırları yazılır; IN/OUT ile eşzamanlılık ölçülür.
 */
import fs from 'node:fs';
import {
  withFileLock, issueCode, verifyCode,
} from '../../server/services/registrationEmailVerification.ts';

const [mod, hedef, iz, pid, bariyer, ekstra] = process.argv.slice(2);

const yaz = (satir) => fs.appendFileSync(iz, satir + '\n');

if (bariyer) {
  fs.writeFileSync(`${bariyer}.hazir.${pid}`, 'x');
  const son = Date.now() + 40000;
  while (!fs.existsSync(bariyer)) {
    if (Date.now() > son) { yaz(`SON ${pid} BARIYER_TIMEOUT 0`); process.exit(3); }
  }
}

const t0 = Date.now();
try {
  if (mod === 'kilit') {
    await withFileLock(hedef, () => {
      yaz(`IN ${pid} ${Date.now()}`);
      const v = JSON.parse(fs.readFileSync(`${hedef}.json`, 'utf8'));
      const bitis = Date.now() + Number(process.env.KRITIK_MS || 15);
      while (Date.now() < bitis) { /* kritik bölgede kal */ }
      v.n += 1;
      fs.writeFileSync(`${hedef}.json`, JSON.stringify(v));
      yaz(`OUT ${pid} ${Date.now()}`);
    });
    yaz(`SON ${pid} OK ${Date.now() - t0}`);
  } else if (mod === 'kod') {
    // Aynı kullanıcı için eşzamanlı üretim: en fazla BİR aktif kod kalmalı.
    const r = await issueCode({ userId: 'regresyon', email: 'regresyon@test.local' },
      async () => ({ status: 'SENT' }), { file: hedef });
    yaz(`SON ${pid} ${r.ok ? `OK ${r.id}` : `BLOK ${r.code}`} ${Date.now() - t0}`);
  } else if (mod === 'tuket') {
    // Aynı kodu N süreç tüketmeye çalışır: TAM 1 başarı olmalı.
    const r = await verifyCode({ verificationId: ekstra, code: process.env.KOD || '' }, { file: hedef });
    yaz(`SON ${pid} ${r.ok ? 'OK' : `RED ${r.code}`} ${Date.now() - t0}`);
  } else {
    throw new Error(`bilinmeyen mod: ${mod}`);
  }
} catch (e) {
  yaz(`SON ${pid} HATA:${String(e?.message || e).split('\n')[0]} ${Date.now() - t0}`);
}
