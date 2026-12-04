/**
 * KONTÖR BAKİYE VE HAREKET TAKİBİ — SÖZLEŞME TESTİ (2026-12-04)
 * =============================================================
 * Sağlayıcı çağrıları YEREL TAKLİT ile değiştirilir: AĞA ÇIKMAZ, belge
 * gönderilmez, kontör HARCANMAZ.
 *
 * ÖLÇÜLEN SÖZLEŞMELER
 * -------------------
 *  K1  Başarılı sorgu: `"2088,00"` → 2088 (Türkçe ondalık doğru çözülür,
 *      `kalanKontor` STRING olduğu için Number() tuzağına düşülmez).
 *  K2  Servis kesintisi: son bilinen bakiye KORUNUR, `lastError` yazılır,
 *      bakiye 0'a DÜŞMEZ.
 *  K3  Gerçek 0 bakiye: `"0,00"` → 0 (bilinmeyenle KARIŞTIRILMAZ; `null` ≠ 0).
 *  K4  Eski/gecikmiş yanıt yenisini EZMEZ: sıra dışı gelen eski yanıt
 *      kaydı geriye çekmez (monoton `lastSuccessAt` + sıra denetimi).
 *  K5  Tenant izolasyonu: A firması B'nin hareketini/bakiyesini göremez.
 *  K6  Mükerrer tüketim: aynı `idempotencyKey` ikinci kez yazılmaz.
 *  K7  Eşzamanlı güncelleme: paralel yazmalar tek tek uygulanır, kayıp yok.
 *  K8  Üç bakiye AYRI döner; sağlayıcı bakiyesi yalnız platform yetkilisine.
 *  K9  Yenileme kontör hareketi OLUŞTURMAZ (cüzdan ve defter değişmez).
 *  K10 `balanceAfter` bilinmiyorsa `null` (uydurma geçmiş bakiye yok).
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import bcrypt from 'bcryptjs';

if (process.env.NODE_ENV !== 'test' || path.basename(process.env.DATABASE_PATH || '') !== 'kontorBakiyeHareketTest.ts.json') {
  throw new Error('Bu test yalnız NODE_ENV=test ve DATABASE_PATH=<tmp>/kontorBakiyeHareketTest.ts.json ile çalıştırılabilir.');
}
process.env.JWT_SECRET ||= crypto.randomBytes(48).toString('hex');
// Sağlayıcı çağrıları TAKLİT edilir; ağa çıkılmaz. Yalnız ortam etiketleri
// gerçek üretim yollarıyla aynı olsun diye ayarlanır.
process.env.HIZLI_BILISIM_API_URL = 'https://econnecttest.hizliteknoloji.com.tr';
process.env.HIZLI_BILISIM_VKN = '1681136628';

const { storage } = await import('../db/storage');
const { migrateMemberships } = await import('../security/memberships');
const kontor = await import('../services/kontorService');
const express = (await import('express')).default;

let gecen = 0;
const basarisizlar: string[] = [];
function bekle(ad: string, kosul: boolean, ek = '') {
  if (kosul) { gecen++; console.log(`PASS: ${ad}${ek ? ` — ${ek}` : ''}`); }
  else { basarisizlar.push(ad); console.log(`FAIL: ${ad}${ek ? ` — ${ek}` : ''}`); process.exitCode = 1; }
}

const A = 'tnt-kontor-a';
const B = 'tnt-kontor-b';
const now = new Date().toISOString();

storage.update(db => {
  const t = { ...db.tenants[0] };
  db.tenants = [
    { ...t, id: A, name: 'Kontör Firması A', taxNumber: '1112223334', status: 'ACTIVE', isArchived: false },
    { ...t, id: B, name: 'Kontör Firması B', taxNumber: '2223334445', status: 'ACTIVE', isArchived: false },
  ];
  db.users = [
    { id: 'u-a-admin', username: 'a-admin', fullName: 'A Yönetici', email: 'a@x.test', role: 'COMPANY_ADMIN', active: true, companyId: A, allowedCompanyIds: [A], passwordHash: bcrypt.hashSync('x', 4), createdAt: now },
    { id: 'u-b-admin', username: 'b-admin', fullName: 'B Yönetici', email: 'b@x.test', role: 'COMPANY_ADMIN', active: true, companyId: B, allowedCompanyIds: [B], passwordHash: bcrypt.hashSync('x', 4), createdAt: now },
    { id: 'u-platform', username: 'platform', fullName: 'Platform', email: 'p@x.test', role: 'SUPER_ADMIN', active: true, companyId: A, allowedCompanyIds: [A, B], passwordHash: bcrypt.hashSync('x', 4), createdAt: now },
  ] as any;
  db.tenantUsers = [];
  migrateMemberships(db);
  db.creditWallets = [
    { id: `wlt-${A}`, tenantId: A, balance: 40, reservedBalance: 5, lowCreditThreshold: 20, updatedAt: now },
    { id: `wlt-${B}`, tenantId: B, balance: 900, reservedBalance: 0, lowCreditThreshold: 20, updatedAt: now },
  ];
  db.kontorLedger = [];
  db.providerBalances = [];
  db.providerCreditMovements = [];
  db.dealerCustomers = [
    { id: 'dc-a', tenantId: A, companyName: 'Kontör Firması A', title: 'Kontör Firması A', taxNumber: '1112223334', credits: { total: 100, used: 60, remaining: 40, warningLimit: 30 } },
    { id: 'dc-b', tenantId: B, companyName: 'Kontör Firması B', title: 'Kontör Firması B', taxNumber: '2223334445', credits: { total: 1000, used: 100, remaining: 900 } },
  ] as any;
});

// ── K1: Türkçe ondalık çözümleme ─────────────────────────────────────────
bekle('K1 "2088,00" → 2088', kontor.saglayiciKontorSayisi('2088,00') === 2088);
bekle('K1 "1.234,56" → 1234.56 (binlik nokta)', kontor.saglayiciKontorSayisi('1.234,56') === 1234.56);
bekle('K1 "" → null (0 DEĞİL)', kontor.saglayiciKontorSayisi('') === null);
bekle('K1 undefined → null', kontor.saglayiciKontorSayisi(undefined) === null);
bekle('K1 "abc" → null', kontor.saglayiciKontorSayisi('abc') === null);

// ── K2: başarılı sorgu kaydı ─────────────────────────────────────────────
const basariliDeps = {
  kalanKontor: async () => ({
    success: true,
    data: {
      kalanKontor: '2088,00',
      sonucVerisi: {
        toplamFaturaAdedi: 12, toplamAlanBoyutu: 0,
        harcananGelenFaturaMiktari: 1, harcananGidenFaturaMiktari: 3,
        harcananEArsivFaturaMiktari: 2, harcananAlanMiktari: 0,
      },
      IsSucceeded: true, Message: 'Başarılı',
    },
  }),
};
const ilk = await kontor.saglayiciBakiyesiniYenile({ deps: basariliDeps });
bekle('K2 başarılı sorgu bakiyeyi yazar', ilk.remaining === 2088, `remaining=${ilk.remaining}`);
bekle('K2 sayaçlar ayrıştırılır', ilk.counters?.harcananGidenFaturaMiktari === 3);
bekle('K2 lastSuccessAt dolu, lastError yok', !!ilk.lastSuccessAt && ilk.lastError === null);

// ── K3: servis kesintisi → son bilinen bakiye korunur ────────────────────
const kesinti = await kontor.saglayiciBakiyesiniYenile({
  deps: { kalanKontor: async () => ({ success: false, message: 'Ağ hatası' }) },
});
bekle('K3 kesintide bakiye KORUNUR (0 olmaz)', kesinti.remaining === 2088, `remaining=${kesinti.remaining}`);
bekle('K3 kesintide lastError yazılır', !!kesinti.lastError);
bekle('K3 kesintide lastSuccessAt DEĞİŞMEZ', kesinti.lastSuccessAt === ilk.lastSuccessAt);
bekle('K3 sayaçlar da korunur', kesinti.counters?.harcananGidenFaturaMiktari === 3);

// ── K4: gerçek 0 bakiye ──────────────────────────────────────────────────
const sifir = await kontor.saglayiciBakiyesiniYenile({
  deps: {
    kalanKontor: async () => ({
      success: true,
      data: { kalanKontor: '0,00', sonucVerisi: { toplamFaturaAdedi: 0 }, IsSucceeded: true },
    }),
  },
});
bekle('K4 gerçek 0 bakiye 0 olarak yazılır (null DEĞİL)', sifir.remaining === 0, `remaining=${JSON.stringify(sifir.remaining)}`);
bekle('K4 0 ile "bilinmiyor" karışmaz', sifir.remaining !== null);
bekle('K4 0 bakiyede lastError yok', sifir.lastError === null);

// ── K5: alan yoksa ÖNCEKİ değer korunur ─────────────────────────────────
await kontor.saglayiciBakiyesiniYenile({ deps: basariliDeps });
const alansiz = await kontor.saglayiciBakiyesiniYenile({
  deps: { kalanKontor: async () => ({ success: true, data: { IsSucceeded: true, Message: 'ok' } }) },
});
bekle('K5 yanıtta kalanKontor yoksa önceki bakiye KORUNUR', alansiz.remaining === 2088, `remaining=${alansiz.remaining}`);
bekle('K5 eksik alan RAPORLANIR', !!alansiz.lastError && /kalanKontor/.test(alansiz.lastError));

// ── K6: eski/gecikmiş yanıt yenisini ezmez ──────────────────────────────
{
  // Yavaş bir istek: A yanıtı geç dönecek. Yenileme sırasında ikinci (yeni)
  // sorgu bitmiş olacak. Gecikmiş yanıt kaydı GERİYE ÇEKMEMELİ.
  await kontor.saglayiciBakiyesiniYenile({
    deps: { kalanKontor: async () => ({ success: true, data: { kalanKontor: '500,00', IsSucceeded: true, sonucVerisi: {} } }) },
  });
  const guncel = kontor.kayitliSaglayiciBakiyesi();
  bekle('K6 güncel bakiye yazıldı', guncel?.remaining === 500);

  // Gecikmiş yanıt simülasyonu: çok eski `now` ile gelen bir yanıt.
  const eskiZaman = () => new Date(Date.now() - 3_600_000);
  const gecikmis = await kontor.saglayiciBakiyesiniYenile({
    deps: { kalanKontor: async () => ({ success: true, data: { kalanKontor: '400,00', IsSucceeded: true, sonucVerisi: {} } }) },
    now: eskiZaman,
  });
  bekle(
    'K6 GECİKMİŞ (daha eski zamanlı) yanıt yeni bakiyeyi EZMEZ',
    gecikmis.remaining === 500,
    `remaining=${gecikmis.remaining} (beklenen 500 korunmalı)`,
  );
}

// ── K7: mükerrer tüketim koruması ───────────────────────────────────────
{
  const key = 'invoice:SAT-2026-000001:usage';
  const ilkYazma = await kontor.kontorDefterineYaz({
    tenantId: A, kind: 'USAGE', amount: -1, source: 'PROVIDER_DEBIT',
    referenceNo: 'SAT-2026-000001', idempotencyKey: key,
    description: 'e-Fatura gönderim bedeli', performedBy: 'test',
  });
  const ikinciYazma = await kontor.kontorDefterineYaz({
    tenantId: A, kind: 'USAGE', amount: -1, source: 'PROVIDER_DEBIT',
    referenceNo: 'SAT-2026-000001', idempotencyKey: key,
    description: 'e-Fatura gönderim bedeli (webhook tekrarı)', performedBy: 'webhook',
  });
  bekle('K7 ilk yazma kaydedildi', ilkYazma.duplicate === false);
  bekle('K7 AYNI anahtar ikinci kez YAZILMAZ', ikinciYazma.duplicate === true);
  const A_defter = (storage.getState().kontorLedger || []).filter(e => e.tenantId === A);
  bekle('K7 defterde TEK kayıt var', A_defter.length === 1, `adet=${A_defter.length}`);
  bekle('K7 dönen kayıt aynı', ikinciYazma.entry.id === ilkYazma.entry.id);

  // Farklı anahtar (başka belge) yazılabilmeli.
  const farkli = await kontor.kontorDefterineYaz({
    tenantId: A, kind: 'USAGE', amount: -1, source: 'PROVIDER_DEBIT',
    referenceNo: 'SAT-2026-000002', idempotencyKey: 'invoice:SAT-2026-000002:usage',
    description: 'e-Fatura gönderim bedeli', performedBy: 'test',
  });
  bekle('K7 FARKLI belge yazılır', farkli.duplicate === false);
}

// ── K8: eşzamanlı güncelleme (atomik) ───────────────────────────────────
{
  const oncekiAdet = (storage.getState().kontorLedger || []).filter(e => e.tenantId === B).length;
  const isler = Array.from({ length: 12 }, (_, i) => kontor.kontorDefterineYaz({
    tenantId: B, kind: 'USAGE', amount: -1, source: 'PROVIDER_DEBIT',
    referenceNo: `B-${i}`, idempotencyKey: `b-doc-${i}`,
    description: 'paralel', performedBy: 'test',
  }));
  const sonuc = await Promise.all(isler);
  const B_adet = (storage.getState().kontorLedger || []).filter(e => e.tenantId === B).length;
  bekle('K8 12 paralel yazma: hiçbiri mükerrer değil', sonuc.every(s => !s.duplicate));
  bekle('K8 12 paralel yazma KAYIPSIZ (12 kayıt)', B_adet - oncekiAdet === 12, `eklenen=${B_adet - oncekiAdet}`);
  const idler = new Set(sonuc.map(s => s.entry.id));
  bekle('K8 her yazma BENZERSİZ kimlik aldı', idler.size === 12, `benzersiz=${idler.size}`);
}

// ── K9: yenileme kontör hareketi OLUŞTURMAZ ─────────────────────────────
{
  const onceCuzdan = JSON.stringify(storage.getState().creditWallets);
  const onceDefter = (storage.getState().kontorLedger || []).length;
  await kontor.saglayiciBakiyesiniYenile({ deps: basariliDeps });
  await kontor.saglayiciHareketleriniYenile({
    deps: {
      hareketler: async () => ({
        success: true,
        data: {
          krediRaporList: [{
            KontorId: 900001, VknTckn: '1681136628', BirimTuru: 0, IslemTuru: 0, OdemeTuru: 0,
            BirimMiktari: 2500, Fiyat: 0, SatinAlmaTarihi: '4.12.2026 00:00:00', TaksitSayisi: 0,
            KullanimBaslangicTarihi: '4.12.2026 00:00:00', KullanimBitisTarihi: '', Aciklama: 'Yükleme',
          }],
          TotalCount: 202, IsSucceeded: true, Message: 'Listeleme başarılı!',
        },
      }),
    },
  });
  const sonraCuzdan = JSON.stringify(storage.getState().creditWallets);
  const sonraDefter = (storage.getState().kontorLedger || []).length;
  bekle('K9 yenileme cüzdanı DEĞİŞTİRMEZ', onceCuzdan === sonraCuzdan);
  bekle('K9 yenileme deftere kayıt EKLEMEZ', onceDefter === sonraDefter);
}

// ── K10: sağlayıcı hareket eşleme + bakiyeSonrasi null ──────────────────
{
  const cache = (storage.getState().providerCreditMovements || []).find(m => m.id === 'provider-credit-movements');
  bekle('K10 hareket önbelleğe yazıldı', !!cache && cache.movements.length === 1);
  bekle('K10 toplam sayı sağlayıcıdan okundu (202)', cache?.providerTotalCount === 202);
  bekle('K10 sayfalama sınırı kaydedilir (pageSize=10 varsayılan)', cache?.pageSize === 1 || cache?.pageSize === 10);
  const h = cache?.movements[0];
  bekle('K10 hareket alanları sözleşmeyle eşlendi', h?.kontorId === 900001 && h?.birimMiktari === 2500 && h?.islemTuru === 0);
  bekle('K10 tarih ISO\'ya çevrildi', h?.satinAlmaTarihi?.startsWith('2026-12-04'), `tarih=${h?.satinAlmaTarihi}`);
}

// ── K11: işlem türü etiketleri (yalnız ÖLÇÜLEN kodlar) ──────────────────
bekle('K11 IslemTuru 0 → yükleme (IN)', kontor.islemTuruEtiketi(0).direction === 'IN');
bekle('K11 IslemTuru 1 → satın alma (IN)', kontor.islemTuruEtiketi(1).direction === 'IN');
bekle('K11 IslemTuru 8 → mükellef sorgusu (OUT)', kontor.islemTuruEtiketi(8).direction === 'OUT');
bekle('K11 bilinmeyen kod UYDURULMAZ', kontor.islemTuruEtiketi(99).label.includes('Bilinmeyen'));

// ── K12: HTTP katmanı — tenant izolasyonu + sağlayıcı görünürlüğü ───────
{
  const { generateToken } = await import('../routes/auth');
  const { kontorRouter } = await import('../routes/v1/kontor');
  const app = express();
  app.use(express.json());
  app.use('/api/v1/kontor', kontorRouter);
  app.use((err: any, _req: any, res: any, _next: any) => res.status(err?.statusCode || 500).json({ success: false, message: err?.message }));
  const server = app.listen(0);
  await new Promise<void>(r => server.once('listening', () => r()));
  const port = (server.address() as any).port;
  const tok = (uid: string, tid: string) => {
    const u = storage.getState().users.find(x => x.id === uid)!;
    return generateToken({ ...u, tenantId: tid } as any, tid);
  };
  const cagir = async (yol: string, t: string, method = 'GET', body?: unknown) => {
    const r = await fetch(`http://127.0.0.1:${port}${yol}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const metin = await r.text();
    let j: any = null; try { j = JSON.parse(metin); } catch { /* boş */ }
    return { status: r.status, j, metin };
  };
  try {
    const tA = tok('u-a-admin', A);
    const tB = tok('u-b-admin', B);
    const tP = tok('u-platform', A);

    // Ana bakiye (uygulama içi) her firmada KENDİ değeri
    const ozetA = await cagir('/api/v1/kontor/ozet', tA);
    const ozetB = await cagir('/api/v1/kontor/ozet', tB);
    bekle('K12 A özeti 200', ozetA.status === 200, `status=${ozetA.status}`);
    bekle('K12 A ana bakiyesi KENDİ cüzdanı (40-5=35)',
      ozetA.j?.uygulamaIci?.available === 35, `available=${ozetA.j?.uygulamaIci?.available}`);
    bekle('K12 B ana bakiyesi KENDİ cüzdanı (900)',
      ozetB.j?.uygulamaIci?.available === 900, `available=${ozetB.j?.uygulamaIci?.available}`);
    bekle('K12 A, B\'nin bakiyesini GÖRMEZ', ozetA.j?.uygulamaIci?.available !== 900);

    // Sağlayıcı bakiyesi yalnız platform yetkilisine
    bekle('K12 A (firma yöneticisi) sağlayıcı bakiyesini GÖRMEZ', ozetA.j?.saglayici?.visible === false);
    bekle('K12 B (firma yöneticisi) sağlayıcı bakiyesini GÖRMEZ', ozetB.j?.saglayici?.visible === false);
    const ozetP = await cagir('/api/v1/kontor/ozet', tP);
    bekle('K12 platform yetkilisi sağlayıcı bakiyesini GÖRÜR', ozetP.j?.saglayici?.visible === true);

    // Yetkisiz firma filtresi
    const filtre = await cagir(`/api/v1/kontor/ozet?tenantId=${B}`, tA);
    bekle('K12 A, ?tenantId=B ile 403 alır', filtre.status === 403, `status=${filtre.status}`);

    // Hareket listesi tenant'a kapalı
    const harA = await cagir('/api/v1/kontor/hareketler', tA);
    const harB = await cagir('/api/v1/kontor/hareketler', tB);
    bekle('K12 A hareketleri 200', harA.status === 200);
    bekle('K12 A listesinde YALNIZ kendi kayıtları (2)',
      harA.j?.rows?.filter((r: any) => r.kaynak === 'UYGULAMA').length === 2,
      `adet=${harA.j?.rows?.filter((r: any) => r.kaynak === 'UYGULAMA').length}`);
    bekle('K12 A listesinde sağlayıcı hareketi YOK (yetkisiz)',
      !(harA.j?.rows || []).some((r: any) => r.kaynak === 'SAGLAYICI'));
    // B'nin 12 kaydı A'da görünmemeli
    bekle('K12 B\'nin 12 kaydı A listesinde YOK', (harA.j?.rows || []).every((r: any) => r.tenantId !== B));

    // Bakiye bilinmiyorsa null (cüzdan yok)
    storage.update(db => { db.creditWallets = (db.creditWallets || []).filter(w => w.tenantId !== B); });
    const ozetB2 = await cagir('/api/v1/kontor/ozet', tB);
    bekle('K12 cüzdan yoksa bakiye null (0 DEĞİL)', ozetB2.j?.uygulamaIci?.available === null);

    // Yenileme ucu: firma yöneticisi 403, platform çağırır (taklit yok → gerçek ağ yok)
    const yenileA = await cagir('/api/v1/kontor/saglayici/yenile', tA, 'POST');
    bekle('K12 A yenileme ucunda 403 (yalnız platform)', yenileA.status === 403, `status=${yenileA.status}`);

    // Eşik ayarı: yalnız yönetici
    const esik = await cagir('/api/v1/kontor/ayarlar', tA, 'PUT', { lowCreditThreshold: 75 });
    bekle('K12 yönetici eşiği günceller', esik.status === 200 && esik.j?.lowCreditThreshold === 75, `status=${esik.status}`);
    const esikGecersiz = await cagir('/api/v1/kontor/ayarlar', tA, 'PUT', { lowCreditThreshold: -5 });
    bekle('K12 geçersiz eşik 400 alır', esikGecersiz.status === 400);

    // Uzlaştırma raporu yalnız platform
    const uzA = await cagir('/api/v1/kontor/uzlastirma', tA);
    bekle('K12 A uzlaştırma raporunu GÖREMEZ', uzA.status === 403);
    const uzP = await cagir('/api/v1/kontor/uzlastirma', tP);
    bekle('K12 platform uzlaştırma raporunu görür', uzP.status === 200 && !!uzP.j?.report);

    // Oturumsuz
    const anonim = await fetch(`http://127.0.0.1:${port}/api/v1/kontor/ozet`);
    bekle('K12 oturumsuz istek 401', anonim.status === 401, `status=${anonim.status}`);
  } finally {
    await new Promise<void>(r => server.close(() => r()));
  }
}

// ── K13: uzlaştırma raporu iki konuyu BAĞLAMAZ ─────────────────────────
{
  const rapor = kontor.kontorUzlastirmaRaporu(storage.getState());
  bekle('K13 silinmiş test firması bölümü ayrı', !!rapor.silinmisTestFirmasiKontoru);
  bekle('K13 sağlayıcı farkı bölümü ayrı', !!rapor.saglayiciFarki);
  bekle('K13 iki konu TEK sonuca bağlanmaz',
    typeof rapor.silinmisTestFirmasiKontoru.sonuc === 'string' &&
    typeof rapor.saglayiciFarki.sonuc === 'string');
  bekle('K13 firma yoksa KANIT_YOK denir (uydurma yok)',
    rapor.silinmisTestFirmasiKontoru.tenantVarMi
      ? rapor.silinmisTestFirmasiKontoru.sonuc === 'KAYIT_VAR'
      : rapor.silinmisTestFirmasiKontoru.sonuc === 'KANIT_YOK');
  console.log(`\n  Uzlaştırma — silinmiş firma: ${rapor.silinmisTestFirmasiKontoru.sonuc} (${rapor.silinmisTestFirmasiKontoru.not.slice(0, 90)}…)`);
  console.log(`  Uzlaştırma — sağlayıcı farkı: ${rapor.saglayiciFarki.sonuc} (remaining=${rapor.saglayiciFarki.remaining})`);
}

console.log(`\nKontör bakiye/hareket: ${gecen} PASS / ${basarisizlar.length} FAIL`);
if (basarisizlar.length) console.log('Başarısızlar:\n- ' + basarisizlar.join('\n- '));
