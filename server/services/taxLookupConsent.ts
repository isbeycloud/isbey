/**
 * ÜCRETLİ MÜKELLEF SORGUSU — ONAY BELİRTECİ (2026-12-05)
 * =====================================================
 * NEDEN: Mükellef (VKN/TCKN) sorgusu ÜCRETLİDİR — sağlayıcının kendi hareket
 * kaydı: "Her Türmob mükellef sorgusu için 1 adet kontör düşümü yapılmıştır."
 *
 * SORUN: Onay yalnız ARAYÜZDE tutuluyordu. Doğrudan API çağrısı (`forceRefresh`
 * veya düz POST) onayı atlayıp ücretli sorgu yapabiliyordu. `forceRefresh`
 * TEK BAŞINA onay SAYILMAZ: onu gönderen herkes istemci değildir.
 *
 * ÇÖZÜM — İKİ ADIMLI, SUNUCU TARAFI ONAY:
 *   1. `POST /api/customers/tax-id-lookup/consent`
 *      → ücretli sorgunun ne olduğunu BEYAN EDEN bir belirteç üretir.
 *        Belirteç: rastgele 32 bayt, HMAC ile imzalı, VKN + kullanıcı + tenant
 *        bağımlı, KISA ömürlü (5 dk), TEK KULLANIMLIK.
 *   2. `POST /api/customers/tax-id-lookup` gövdesinde `consentToken`
 *      → yalnız önbellekte kayıt YOKSA zorunludur; doğrulanır ve HARCANIR.
 *
 * ÖNEMLİ: Önbellek isabetinde onay İSTENMEZ (ücret doğmaz). Uç önce
 * önbelleğe bakar; kayıt varsa belirteç aramadan döner.
 *
 * BELİRTEÇ İÇERİĞİ (imzalı, sunucuda doğrulanır):
 *   { v: 1, t: tenantId, u: userId, k: vkn, e: sonKullanma(ms), n: nonce }
 *
 * TEK KULLANIM: kullanılan nonce'lar süreç içi kümede tutulur. Süreç yeniden
 * başlarsa küme boşalır; belirtecin ömrü 5 dakikadır ve imza VKN'e bağlıdır —
 * bu, yeniden başlatma sonrası tekrar kullanım penceresini 5 dakikayla
 * sınırlar. (Kalıcı nonce defteri gereksiz karmaşıklık; ömür kısa.)
 */
import crypto from 'node:crypto';

const TOKEN_TTL_MS = 5 * 60 * 1000;

export interface ConsentPayload {
  v: 1;
  /** tenantId */
  t: string;
  /** userId */
  u: string;
  /** VKN/TCKN (yalnız imza girdisi; loglanmaz) */
  k: string;
  /** son kullanma (epoch ms) */
  e: number;
  /** tek kullanımlık nonce */
  n: string;
}

/** İmza anahtarı — JWT_SECRET'ten TÜRETİLİR (ayrı sır yönetimi gerekmez). */
function anahtar(): Buffer {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET tanımlı değil; onay belirteci üretilemez.');
  // Alan ayrımı: aynı sırrın farklı amaçlarda kullanılması imza karışmasına
  // yol açmasın diye HMAC anahtarı türetilir.
  return crypto.createHmac('sha256', secret).update('isbey:tax-lookup-consent:v1').digest();
}

function imzala(payload: ConsentPayload): string {
  const govde = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const imza = crypto.createHmac('sha256', anahtar()).update(govde).digest('base64url');
  return `${govde}.${imza}`;
}

/** Kullanılmış nonce'lar. Ömürleri belirteç ömrüyle sınırlı. */
const kullanilan = new Map<string, number>();

export function onayBelirteciUret(input: { tenantId: string; userId: string; identifier: string }, now = Date.now()): {
  token: string; expiresAt: string;
} {
  const payload: ConsentPayload = {
    v: 1,
    t: input.tenantId,
    u: input.userId,
    k: input.identifier.trim(),
    e: now + TOKEN_TTL_MS,
    n: crypto.randomBytes(16).toString('base64url'),
  };
  return { token: imzala(payload), expiresAt: new Date(payload.e).toISOString() };
}

export type ConsentResult =
  | { ok: true }
  | { ok: false; code: 'CONSENT_REQUIRED' | 'CONSENT_INVALID' | 'CONSENT_EXPIRED' | 'CONSENT_USED'; message: string };

/**
 * Belirteci doğrular ve HARCAR. Başarılıysa aynı belirteç ikinci kez geçmez.
 */
export function onayBelirteciniDogrula(
  token: string | undefined,
  beklenen: { tenantId: string; userId: string; identifier: string },
  now = Date.now(),
): ConsentResult {
  // Süresi geçmiş nonce'ları temizle (bellek şişmesin).
  for (const [n, exp] of kullanilan) if (exp < now) kullanilan.delete(n);

  if (!token || typeof token !== 'string' || !token.includes('.')) {
    return {
      ok: false, code: 'CONSENT_REQUIRED',
      message: 'Ücretli mükellef sorgusu için onay gerekli. Önce onay alın (sorgu ücreti: 1 kontör).',
    };
  }
  const [govde, imza] = token.split('.');
  if (!govde || !imza) {
    return { ok: false, code: 'CONSENT_INVALID', message: 'Onay belirteci geçersiz.' };
  }
  const beklenenImza = crypto.createHmac('sha256', anahtar()).update(govde).digest('base64url');
  const a = Buffer.from(imza);
  const b = Buffer.from(beklenenImza);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, code: 'CONSENT_INVALID', message: 'Onay belirteci geçersiz.' };
  }

  let payload: ConsentPayload;
  try {
    payload = JSON.parse(Buffer.from(govde, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, code: 'CONSENT_INVALID', message: 'Onay belirteci okunamadı.' };
  }

  if (payload.v !== 1) return { ok: false, code: 'CONSENT_INVALID', message: 'Onay belirteci sürümü desteklenmiyor.' };
  if (typeof payload.e !== 'number' || payload.e < now) {
    return { ok: false, code: 'CONSENT_EXPIRED', message: 'Onay belirtecinin süresi doldu; yeniden onaylayın.' };
  }
  // Belirteç TENANT + KULLANICI + VKN'e bağlıdır: başka firma/kullanıcı/numara
  // için kullanılamaz.
  if (payload.t !== beklenen.tenantId || payload.u !== beklenen.userId || payload.k !== beklenen.identifier.trim()) {
    return { ok: false, code: 'CONSENT_INVALID', message: 'Onay belirteci bu sorgu için geçerli değil.' };
  }
  if (kullanilan.has(payload.n)) {
    return { ok: false, code: 'CONSENT_USED', message: 'Bu onay belirteci zaten kullanıldı; yeni sorgu için yeniden onaylayın.' };
  }
  kullanilan.set(payload.n, payload.e);
  return { ok: true };
}

/** Testler için: kullanılmış nonce defterini sıfırlar. */
export function __onayDefteriniSifirla(): void {
  kullanilan.clear();
}
