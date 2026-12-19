/**
 * İŞBEY CLOUD — GÜNLÜK DÖVİZ KURU ÇÖZÜMLEYİCİ (2026-12-19)
 * ============================================================================
 * Dövizli stok fiyatının (örn. USD 100) cari kartı para birimine / TL'ye
 * günlük kurla çevrilebilmesi için TEK karar noktası.
 *
 * KUR UYDURULMAZ (CLAUDE.md md.1): sağlayıcı yanıt vermezse `success:false`
 * döner; varsayılan/örnek kur ÜRETİLMEZ. Gerçek kaynak Hızlı Bilişim TCMB
 * `tcmbKurGetirGuvenli` (token'ı kendisi garanti eder).
 *
 * Gün içi küçük önbellek (varsayılan 5 dk) yalnız BAŞARILI yanıtları tutar:
 * aynı gün tekrar tekrar sağlayıcıya çıkmamak içindir; hata önbelleğe yazılmaz.
 * Testte `resetExchangeRateCache()` ile sıfırlanır.
 */

export type RateKind = 'SatisKur' | 'AlisKur';

export interface ExchangeRateQuote {
  success: boolean;
  currency: string;
  /** 1 birim döviz = kaç TL. */
  rate: number | null;
  rateType: RateKind;
  rateDate?: string;
  source?: 'TCMB';
  message?: string;
}

export interface ExchangeRateProvider {
  tcmbKurGetirGuvenli(currency: string, type: RateKind): Promise<{ success: boolean; rate: number | null; currency: string; rateDate?: string; message?: string }>;
}

const TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { quote: ExchangeRateQuote; at: number }>();
const pending = new Map<string, Promise<ExchangeRateQuote>>();
const dateInIstanbul = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' });

export function resetExchangeRateCache(): void {
  cache.clear();
  pending.clear();
}

export function normalizeRateCurrency(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase();
  return ['USD', 'EUR', 'GBP'].includes(code) ? code : null;
}

/**
 * Bir döviz için günlük kuru döndürür (küçük bellek önbelleği ile).
 * Kaynak `provider` (normalde `HizliConnectService`) enjekte edilir — testte ağ
 * çağrısı olmadan sahte sağlayıcı verilebilir.
 */
export async function getDailyRate(provider: ExchangeRateProvider, currencyRaw: unknown, rateType: RateKind = 'SatisKur'): Promise<ExchangeRateQuote> {
  const currency = normalizeRateCurrency(currencyRaw);
  if (!currency) {
    return { success: false, currency: String(currencyRaw ?? ''), rate: null, rateType, message: 'Geçerli bir döviz cinsi girin (USD, EUR, GBP).' };
  }
  const key = `${currency}:${rateType}`;
  const hit = cache.get(key);
  const at = Date.now();
  if (hit && at - hit.at < TTL_MS && dateInIstanbul.format(hit.at) === dateInIstanbul.format(at)) return hit.quote;
  const existing = pending.get(key);
  if (existing) return existing;

  const request = fetchRate(provider, currency, rateType);
  pending.set(key, request);
  try {
    const quote = await request;
    if (quote.success && pending.get(key) === request) cache.set(key, { quote, at });
    return quote;
  } finally {
    if (pending.get(key) === request) pending.delete(key);
  }
}

async function fetchRate(provider: ExchangeRateProvider, currency: string, rateType: RateKind): Promise<ExchangeRateQuote> {
  const unavailable: ExchangeRateQuote = { success: false, currency, rate: null, rateType, message: `${currency} için TCMB kuru alınamadı.` };
  try {
    const result = await provider.tcmbKurGetirGuvenli(currency, rateType);
    if (!result?.success || normalizeRateCurrency(result.currency) !== currency || typeof result.rate !== 'number' || !(result.rate > 0) || !Number.isFinite(result.rate)) {
      return unavailable;
    }
    const quote: ExchangeRateQuote = {
      success: true, currency, rate: result.rate, rateType,
      ...(result.rateDate ? { rateDate: String(result.rateDate) } : {}),
      source: 'TCMB',
    };
    return quote;
  } catch {
    return unavailable;
  }
}

/**
 * Fiyat kaynağı döviz seti (örn. USD tanımlı satış fiyatı, belge TRY) için
 * gereken TÜM döviz kurlarını toplu çözer. `currencies` boşsa boş nesne döner.
 * Herhangi biri alınamazsa `missing` o dövizi ve mesajı taşır — çağıran kur
 * olmadan hesaplama YAPMAMALIDIR.
 */
export async function getRequiredRates(provider: ExchangeRateProvider, currencies: Iterable<string>, rateType: RateKind = 'SatisKur'):
Promise<{ ok: boolean; rates: Record<string, number>; missing?: { currency: string; message: string } }> {
  const set = new Set<string>();
  for (const raw of currencies) {
    const code = normalizeRateCurrency(raw);
    if (code) set.add(code);
  }
  const rates: Record<string, number> = {};
  for (const currency of set) {
    const quote = await getDailyRate(provider, currency, rateType);
    if (!quote.success || quote.rate == null) {
      return { ok: false, rates, missing: { currency, message: quote.message || 'TCMB kuru alınamadı.' } };
    }
    rates[currency] = quote.rate;
  }
  return { ok: true, rates };
}
