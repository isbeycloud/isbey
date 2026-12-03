/**
 * CARİ VKN ÇÖZÜMLEYİCİ TESTİ (2026-12-03)
 * ========================================
 * Ölçülen sözleşmeler:
 *  T1. GİB ünvan + Hızlı Bilişim adres/vergi dairesi/il/ilçe BİRLEŞİR.
 *  T2. Hiçbir alan UYDURULMAZ — kaynak boşsa alan boş kalır.
 *  T3. Hızlı Bilişim düşse bile ünvan GİB'den gelir ve hata raporlanır
 *      (çağıran cari kaydını ENGELLEMEZ).
 *  T4. İki kaynak da yoksa taxpayer null, source NONE döner; throw ETMEZ.
 *  T5. Kimlik bilgisi (token/parola) yanıta SIZMAZ.
 */
import assert from 'node:assert/strict';

const gib = await import('../services/gibUserList');

let gibDavranis: () => Promise<any> = async () => ({ taxpayer: { identifier: '', title: '' } });
let hizliDavranis: () => Promise<any> = async () => ({ durum: 'BULUNAMADI', musteri: null });

// ESM modül bağlaması salt-okunur olduğu için kaynaklar ENJEKTE edilir
// (`CustomerTaxResolverDeps`) — ağa ÇIKILMAZ, gerçek istemci çağrılmaz.
const { resolveCustomerTaxProfile } = await import('../services/customerTaxIdResolver');
const deps = {
  gibLookup: (id: string) => gibDavranis(),
  hizliLookup: (id: string) => hizliDavranis(),
  GibErrorClass: (gib as any).GibUserListError,
};

let gecen = 0;
function bekle(ad: string, kosul: boolean, ek = '') {
  if (kosul) { gecen++; console.log(`PASS: ${ad}${ek ? ` — ${ek}` : ''}`); }
  else { console.log(`FAIL: ${ad}${ek ? ` — ${ek}` : ''}`); process.exitCode = 1; }
}

// ── T1: iki kaynak birleşir ──────────────────────────────────────────────
{
  gibDavranis = async () => ({ taxpayer: { identifier: '1234567890', title: 'ACME TEKNOLOJİ A.Ş.' } });
  hizliDavranis = async () => ({
    durum: 'BULUNDU',
    musteri: { externalId: 'x', companyName: 'ACME', title: 'ACME TEKNOLOJİ A.Ş.', taxNumber: '1234567890',
      taxOffice: 'BEYOĞLU', contactName: '', phone: '', email: '',
      address: 'Levent Mah. No:5', city: 'İSTANBUL', district: 'BEŞİKTAŞ' },
  });
  const r = await resolveCustomerTaxProfile('1234567890', deps);
  bekle('T1 ünvan GİB’den', r.taxpayer?.title === 'ACME TEKNOLOJİ A.Ş.');
  bekle('T1 vergi dairesi Hızlı Bilişim’den', r.taxpayer?.taxOffice === 'BEYOĞLU');
  bekle('T1 adres Hızlı Bilişim’den', r.taxpayer?.address === 'Levent Mah. No:5');
  bekle('T1 il/ilçe Hızlı Bilişim’den', r.taxpayer?.city === 'İSTANBUL' && r.taxpayer?.district === 'BEŞİKTAŞ');
  bekle('T1 complete=true', r.complete === true);
}

// ── T2: uydurma yok ──────────────────────────────────────────────────────
{
  gibDavranis = async () => ({ taxpayer: { identifier: '1234567890', title: 'SADE ÜNVAN' } });
  hizliDavranis = async () => ({ durum: 'BULUNAMADI', musteri: null });
  const r = await resolveCustomerTaxProfile('1234567890', deps);
  bekle('T2 ünvan var', r.taxpayer?.title === 'SADE ÜNVAN');
  bekle('T2 adres UYDURULMADI (boş)', r.taxpayer?.address === undefined);
  bekle('T2 il UYDURULMADI (boş)', r.taxpayer?.city === undefined);
  bekle('T2 complete=false (adres yok)', r.complete === false);
}

// ── T3: Hızlı Bilişim hatası kaydı engellemez ────────────────────────────
{
  gibDavranis = async () => ({ taxpayer: { identifier: '1234567890', title: 'HATA TOLERANSI A.Ş.' } });
  hizliDavranis = async () => ({ durum: 'HATA', musteri: null, hataSinifi: 'AG' });
  const r = await resolveCustomerTaxProfile('1234567890', deps);
  bekle('T3 ünvan yine gelir', r.taxpayer?.title === 'HATA TOLERANSI A.Ş.');
  bekle('T3 hata raporlanir', r.errors.some(e => e.source === 'HIZLI' && e.kind === 'AG'));
  bekle('T3 throw ETMEZ', true);
}

// ── T4: iki kaynak da yok ────────────────────────────────────────────────
{
  gibDavranis = async () => { throw new (gib as any).GibUserListError(503, 'yok'); };
  hizliDavranis = async () => ({ durum: 'BULUNAMADI', musteri: null });
  const r = await resolveCustomerTaxProfile('9999999999', deps);
  bekle('T4 taxpayer null', r.taxpayer === null);
  bekle('T4 source NONE', r.source === 'NONE');
  bekle('T4 GİB hatasi raporlanir', r.errors.some(e => e.source === 'GIB_LIST'));
}

// ── T5: sır sızmaz ───────────────────────────────────────────────────────
{
  gibDavranis = async () => ({ taxpayer: { identifier: '1234567890', title: 'SR TEST A.Ş.' } });
  hizliDavranis = async () => ({ durum: 'BULUNAMADI', musteri: null });
  const r = await resolveCustomerTaxProfile('1234567890', deps);
  const metin = JSON.stringify(r);
  bekle('T5 token/parola sizmaz', !/token|password|secret|Bearer/i.test(metin));
}

// ── T6: "bulunamadı" ≠ "geçersiz mükellef" ────────────────────────────────
// GİB listesinde olmamak mükellefiyetin geçersizliği DEĞİLDİR: e-Fatura
// mükellefi olmayan gerçek firmalar vardır. Yanıt bu ayrımı korumalı.
{
  gibDavranis = async () => { throw new (gib as any).GibUserListError(404, 'bulunamadi'); };
  hizliDavranis = async () => ({ durum: 'BULUNAMADI', musteri: null });
  const r = await resolveCustomerTaxProfile('1111111111', deps);
  const metin = JSON.stringify(r);
  bekle('T6 "geçersiz mükellef" DENMEZ', !/geçersiz|gecersiz|invalid/i.test(metin));
  bekle('T6 yalnız "kaynakta yok" bilgisi', r.taxpayer === null && r.source === 'NONE');
}

console.log(`\nCari VKN profil çözümleyici: ${gecen} PASS`);
