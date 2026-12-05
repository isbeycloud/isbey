/**
 * AKTARIM İŞİ + DEVİR POLİTİKASI (2026-12-05)
 * ============================================
 * Sentetik veri; ağa ÇIKMAZ, canlı mali kayıt OLUŞMAZ.
 *
 *  D1  Devir tarihi ZORUNLU.
 *  D2  Yalnız açılış → belgeler yazılmaz.
 *  D3  Yalnız belge → açılış yazılmaz.
 *  D4  İKİSİ BİRLİKTE + yöntem yok → REDDEDİLİR (çift sayım).
 *  D5  `OPENING_PLUS_OPEN_ITEMS`: kapanmış belge TEKRAR YAZILMAZ.
 *  D6  Açık belge yoksa yöntem "yalnız açılış"a iner.
 *  J1  Aynı dosya (hash) ikinci kez → YENİ İŞ AÇILMAZ.
 *  J2  Farklı devir tarihiyle aynı dosya → AYRI iş (bilinçli).
 *  J3  Önizleme → uygulama arası veri değişirse ONAY GEÇERSİZ (409).
 *  J4  Aynı satır iki kez WRITTEN olamaz (satır idempotency).
 *  J5  Yarıda kalan iş: PENDING satırlar görünür, devam güvenli.
 *  J6  Zaten uygulanmış iş tekrar onaylanamaz.
 *  J7  Denetim izi: dosya hash'i, eşleme sürümü, onaylayan, sayılar.
 */
import crypto from 'node:crypto';
import path from 'node:path';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'transferImportJobTest.ts.json') {
  throw new Error('Bu test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/transferImportJobTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');

const { decideOpeningPolicy, documentIncluded } = await import('../services/transfer/openingPolicy');
const {
  fileHashOf, jobDedupKey, createPreviewJob, approveJob, markRow, finishJob, pendingRows, auditEntry,
} = await import('../services/transfer/importJob');

let gecen = 0;
const basarisiz: string[] = [];
function bekle(ad: string, kosul: boolean, ek = '') {
  if (kosul) { gecen++; console.log(`PASS: ${ad}${ek ? ` — ${ek}` : ''}`); }
  else { basarisiz.push(ad); console.log(`FAIL: ${ad}${ek ? ` — ${ek}` : ''}`); process.exitCode = 1; }
}

// ── D1–D6: devir politikası ───────────────────────────────────────────────
{
  const yok = decideOpeningPolicy({ transferDate: null, hasOpeningBalances: true, hasDocuments: true, hasOpenItems: false });
  bekle('D1 devir tarihi YOKSA hiçbir yöntem seçilemez', yok.ok === false && yok.method === null);
  bekle('D1 hata mesajı açık', /zorunlu/.test(yok.explanation), yok.explanation);

  const gecersiz = decideOpeningPolicy({ transferDate: '2026-13-45', hasOpeningBalances: true, hasDocuments: false, hasOpenItems: false });
  bekle('D1 geçersiz devir tarihi reddedilir', gecersiz.ok === false);

  const yalnizAcilis = decideOpeningPolicy({ transferDate: '2026-01-01', hasOpeningBalances: true, hasDocuments: false, hasOpenItems: false });
  bekle('D2 yalnız açılış → belge yazılmaz', yalnizAcilis.ok && yalnizAcilis.method === 'OPENING_ONLY'
    && yalnizAcilis.willWrite.openingBalances === true && yalnizAcilis.willWrite.documents === 'NONE');

  const yalnizBelge = decideOpeningPolicy({ transferDate: '2026-01-01', hasOpeningBalances: false, hasDocuments: true, hasOpenItems: true });
  bekle('D3 yalnız belge → açılış yazılmaz', yalnizBelge.ok && yalnizBelge.method === 'DOCUMENTS_ONLY'
    && yalnizBelge.willWrite.openingBalances === false && yalnizBelge.willWrite.documents === 'ALL');

  const ikisi = decideOpeningPolicy({ transferDate: '2026-01-01', hasOpeningBalances: true, hasDocuments: true, hasOpenItems: true });
  bekle('D4 açılış + belge + YÖNTEM YOK → REDDEDİLİR (çift sayım)', ikisi.ok === false && ikisi.method === null);
  bekle('D4 çift sayım riski AÇIKÇA bildirilir', ikisi.warnings.some(w => /ÇİFT sayılır/.test(w)), ikisi.warnings.join(' | '));

  const acikli = decideOpeningPolicy({
    transferDate: '2026-01-01', hasOpeningBalances: true, hasDocuments: true, hasOpenItems: true,
    requestedMethod: 'OPENING_PLUS_OPEN_ITEMS',
  });
  bekle('D5 açılış + YALNIZ AÇIK belgeler seçilebilir', acikli.ok && acikli.method === 'OPENING_PLUS_OPEN_ITEMS'
    && acikli.willWrite.documents === 'OPEN_ONLY');
  bekle('D5 kapanmış belge YAZILMAZ', documentIncluded('OPENING_PLUS_OPEN_ITEMS', false) === false);
  bekle('D5 açık belge YAZILIR', documentIncluded('OPENING_PLUS_OPEN_ITEMS', true) === true);
  bekle('D2 OPENING_ONLY hiçbir belgeyi yazmaz', documentIncluded('OPENING_ONLY', true) === false);
  bekle('D3 DOCUMENTS_ONLY tüm belgeleri yazar', documentIncluded('DOCUMENTS_ONLY', false) === true);

  const acikYok = decideOpeningPolicy({
    transferDate: '2026-01-01', hasOpeningBalances: true, hasDocuments: true, hasOpenItems: false,
    requestedMethod: 'OPENING_PLUS_OPEN_ITEMS',
  });
  bekle('D6 açık belge yoksa "yalnız açılış"a iner', acikYok.ok && acikYok.method === 'OPENING_ONLY');
  bekle('D6 kullanıcıya bildirilir', acikYok.warnings.some(w => /açık belge yok|yalnız açılış/i.test(w)));
}

// ── J1–J7: aktarım işi ────────────────────────────────────────────────────
const T = 'tnt-imp-a';
const T2 = 'tnt-imp-b';
{
  const icerik = 'cari_kodu;unvan;bakiye\nC1;ACME;1000,00\n';
  const hash = fileHashOf(icerik);
  bekle('J0 dosya hash SHA-256', /^[0-9a-f]{64}$/.test(hash));

  const i1 = await createPreviewJob({
    tenantId: T, kind: 'CUSTOMERS', fileHash: hash, fileName: 'cari.csv', transferDate: '2026-01-01',
    mappingVersion: 1, revision: 'rev-1', rows: [{ key: 'k1', line: 2 }],
  }, 'u1');
  bekle('J0 iş oluştu', i1.job.status === 'PREVIEWED' && !i1.alreadyApplied);

  // J3: revizyon uyuşmazlığı
  const eskiOnay = await approveJob({ tenantId: T, jobId: i1.job.id, revision: 'rev-ESKI', userId: 'u1' }, 'rev-ESKI');
  bekle('J3 eski revizyonla onay REDDEDİLİR', eskiOnay.ok === false && (eskiOnay as any).code === 'REVISION_STALE');

  const degisenVeri = await approveJob({ tenantId: T, jobId: i1.job.id, revision: 'rev-1', userId: 'u1' }, 'rev-2');
  bekle('J3 veri değiştiyse (yeniden hesaplanan farklı) onay GEÇERSİZ',
    degisenVeri.ok === false && (degisenVeri as any).code === 'REVISION_STALE');

  const onay = await approveJob({ tenantId: T, jobId: i1.job.id, revision: 'rev-1', userId: 'u1' }, 'rev-1');
  bekle('J0 geçerli onay kabul', onay.ok === true);
  if (onay.ok) bekle('J7 onaylayan kullanıcı kaydedilir', onay.job.approvedBy === 'u1' && !!onay.job.approvedAt);

  // J4: satır idempotency
  const w1 = await markRow({ tenantId: T, jobId: i1.job.id, key: 'k1', status: 'WRITTEN' });
  const w2 = await markRow({ tenantId: T, jobId: i1.job.id, key: 'k1', status: 'WRITTEN' });
  bekle('J4 aynı satır ikinci kez WRITTEN EDİLMEZ', w1.duplicate === false && w2.duplicate === true);

  const biten = await finishJob({ tenantId: T, jobId: i1.job.id });
  bekle('J0 iş APPLIED kapandı', biten?.status === 'APPLIED' && biten.counts.written === 1);

  // J6: zaten uygulanmış
  const tekrar = await approveJob({ tenantId: T, jobId: i1.job.id, revision: 'rev-1', userId: 'u1' }, 'rev-1');
  bekle('J6 zaten uygulanmış iş TEKRAR ONAYLANAMAZ', tekrar.ok === false && (tekrar as any).code === 'ALREADY_APPLIED');

  // J1: aynı dosya ikinci kez
  const i2 = await createPreviewJob({
    tenantId: T, kind: 'CUSTOMERS', fileHash: hash, fileName: 'cari.csv', transferDate: '2026-01-01',
    mappingVersion: 1, revision: 'rev-9', rows: [{ key: 'k1', line: 2 }],
  }, 'u1');
  bekle('J1 aynı dosya + aynı tarih → YENİ İŞ AÇILMAZ', i2.alreadyApplied === true && i2.job.id === i1.job.id);

  // J2: farklı devir tarihi
  const i3 = await createPreviewJob({
    tenantId: T, kind: 'CUSTOMERS', fileHash: hash, fileName: 'cari.csv', transferDate: '2026-02-01',
    mappingVersion: 1, revision: 'rev-10', rows: [{ key: 'k1', line: 2 }],
  }, 'u1');
  bekle('J2 farklı devir tarihi → AYRI iş', i3.alreadyApplied === false && i3.job.id !== i1.job.id);

  // Tenant izolasyonu: başka firma aynı dosyayı aktarabilir
  const i4 = await createPreviewJob({
    tenantId: T2, kind: 'CUSTOMERS', fileHash: hash, transferDate: '2026-01-01',
    mappingVersion: 1, revision: 'rev-11', rows: [{ key: 'k1', line: 2 }],
  }, 'u2');
  bekle('J1 başka firma aynı dosyayı ayrı iş olarak açar (tenant izolasyonu)', i4.alreadyApplied === false);
  bekle('J7 dedup anahtarı firmayı içerir',
    jobDedupKey({ tenantId: T, kind: 'CUSTOMERS', fileHash: hash, transferDate: '2026-01-01' })
    !== jobDedupKey({ tenantId: T2, kind: 'CUSTOMERS', fileHash: hash, transferDate: '2026-01-01' }));

  // J5: yarım kalan iş
  const i5 = await createPreviewJob({
    tenantId: T, kind: 'INVOICES', fileHash: 'hash-b', transferDate: '2026-01-01',
    mappingVersion: 2, revision: 'rev-x', rows: [{ key: 'a', line: 1 }, { key: 'b', line: 2 }, { key: 'c', line: 3 }],
  }, 'u1');
  await approveJob({ tenantId: T, jobId: i5.job.id, revision: 'rev-x', userId: 'u1' }, 'rev-x');
  await markRow({ tenantId: T, jobId: i5.job.id, key: 'a', status: 'WRITTEN' });
  await markRow({ tenantId: T, jobId: i5.job.id, key: 'b', status: 'FAILED', message: 'cari eşleşmedi' });
  const yarim = await finishJob({ tenantId: T, jobId: i5.job.id });
  bekle('J5 yarım iş PARTIAL olur', yarim?.status === 'PARTIAL');
  bekle('J5 hangi satırlar kaldı GÖRÜNÜR', pendingRows(yarim!).map(r => r.key).join(',') === 'c');
  bekle('J5 yazılan/hatalı sayıları doğru', yarim!.counts.written === 1 && yarim!.counts.failed === 1);

  // J7: denetim izi
  const iz = auditEntry(yarim!);
  bekle('J7 denetim: dosya hash', iz.fileHash === 'hash-b');
  bekle('J7 denetim: eşleme sürümü', iz.mappingVersion === 2);
  bekle('J7 denetim: revizyon + onaylayan', iz.revision === 'rev-x' && iz.approvedBy === 'u1');
  bekle('J7 denetim: sonuç sayıları', iz.counts.planned === 3 && iz.counts.written === 1);
}

console.log(`\nAktarım işi + devir politikası: ${gecen} PASS / ${basarisiz.length} FAIL`);
if (basarisiz.length) console.log('Başarısızlar:\n- ' + basarisiz.join('\n- '));
