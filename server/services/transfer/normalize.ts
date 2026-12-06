/**
 * AKTARIM NORMALİZASYONU — DETERMİNİSTİK KOD (2026-12-05)
 * ======================================================
 * KURAL: Tarih, Türkçe sayı, para birimi, VKN/TCKN ve IBAN dönüşümü AI'a
 * BIRAKILMAZ. Bunlar tekrar üretilebilir, test edilebilir kodla yapılır;
 * AI yalnız "hangi kolon hangi alan" önerisinde bulunur.
 *
 * BOZUK GİRDİ UYDURULMAZ: ayrıştırılamayan değer için `null` döner ve
 * `ok:false`/sebep bildirilir. Sessizce 0, bugünün tarihi veya boş IBAN
 * yazılmaz.
 */

// ── Tarih ──────────────────────────────────────────────────────────────────

export interface ParsedDate {
  ok: boolean;
  /** ISO gün: YYYY-MM-DD (saat yok — muhasebe günü). */
  value: string | null;
  /** Girdi biçimi (denetim izi için). */
  format?: 'ISO' | 'TR_DOT' | 'TR_SLASH' | 'TR_DASH' | 'COMPACT' | 'EXCEL_SERIAL';
  reason?: string;
}

const gunGecerli = (y: number, m: number, d: number) => {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};

/**
 * Tarihi ISO güne çevirir. Desteklenen biçimler:
 *   YYYY-MM-DD · DD.MM.YYYY · DD/MM/YYYY · DD-MM-YYYY · DDMMYYYY · Excel seri no
 *
 * ⚠️ Ay/gün belirsizliği (ör. 03/04/2026) TÜRKİYE varsayımıyla GÜN.AY okunur.
 * Bu bir VARSAYIMDIR; raporda ve önizlemede `format` alanıyla bildirilir ki
 * kullanıcı görebilsin.
 */
export function parseDate(input: unknown): ParsedDate {
  if (input === null || input === undefined) return { ok: false, value: null, reason: 'Boş tarih' };
  if (input instanceof Date) {
    if (Number.isNaN(input.getTime())) return { ok: false, value: null, reason: 'Geçersiz tarih nesnesi' };
    const y = input.getUTCFullYear(), m = input.getUTCMonth() + 1, d = input.getUTCDate();
    return gunGecerli(y, m, d) ? { ok: true, value: iso(y, m, d), format: 'ISO' } : { ok: false, value: null, reason: 'Geçersiz tarih' };
  }
  if (typeof input === 'number') return excelSeri(input);

  const text = String(input).trim();
  if (!text) return { ok: false, value: null, reason: 'Boş tarih' };

  let m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/);
  if (m) return bitir(+m[1], +m[2], +m[3], 'ISO');

  m = text.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (m) return bitir(+m[3], +m[2], +m[1], 'TR_DOT');

  m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return bitir(+m[3], +m[2], +m[1], 'TR_SLASH');

  m = text.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (m) return bitir(+m[3], +m[2], +m[1], 'TR_DASH');

  m = text.match(/^(\d{2})(\d{2})(\d{4})$/);
  if (m) return bitir(+m[3], +m[2], +m[1], 'COMPACT');

  // Excel seri numarası metin olarak gelmiş olabilir (ör. "45678").
  if (/^\d{5}$/.test(text)) return excelSeri(Number(text));

  return { ok: false, value: null, reason: `Tanınmayan tarih biçimi: ${text.slice(0, 20)}` };
}

function bitir(y: number, m: number, d: number, format: ParsedDate['format']): ParsedDate {
  return gunGecerli(y, m, d)
    ? { ok: true, value: iso(y, m, d), format }
    : { ok: false, value: null, reason: `Takvimde olmayan tarih: ${String(d).padStart(2, '0')}.${String(m).padStart(2, '0')}.${y}` };
}

const iso = (y: number, m: number, d: number) =>
  `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

/**
 * Excel seri numarası → ISO gün. Excel 1900 tarih sistemini kullanır ve
 * 1900'ü artık yıl sayan tarihsel hatayı içerir; 1 Mart 1900 sonrası için
 * epoch 1899-12-30'dur.
 */
function excelSeri(seri: number): ParsedDate {
  if (!Number.isFinite(seri) || seri < 1 || seri > 60000) {
    return { ok: false, value: null, reason: `Geçersiz Excel seri tarihi: ${seri}` };
  }
  const ms = Date.UTC(1899, 11, 30) + Math.floor(seri) * 86400000;
  const dt = new Date(ms);
  return { ok: true, value: iso(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()), format: 'EXCEL_SERIAL' };
}

// ── Türkçe sayı ────────────────────────────────────────────────────────────

export interface ParsedAmount {
  ok: boolean;
  /** Tam sayı KURUŞ (×100). Kayan nokta biriktirmesi YOK. */
  minor: number | null;
  /** Görüntüleme için ondalık (minor/100). */
  value: number | null;
  /** Girdide eksi işareti/parantez var mıydı? */
  negative: boolean;
  reason?: string;
}

/**
 * Türkçe/İngilizce sayı biçimini KURUŞ tam sayısına çevirir.
 *
 * Kurallar (deterministik):
 *   "1.234,56" → 1234.56   (TR: binlik nokta, ondalık virgül)
 *   "1,234.56" → 1234.56   (EN: binlik virgül, ondalık nokta)
 *   "1234,5"   → 1234.50
 *   "-1.234,56" / "(1.234,56)" → negatif
 *   "1 234,56", "1.234,56 ₺", "1.234,56 TL", "%20" → temizlenir
 *   "" / "-" / "—" → 0 (boş hücre sıfırdır; bu UYDURMA değil, boşluk)
 */
export function parseAmount(input: unknown, opts: { allowNegative?: boolean } = {}): ParsedAmount {
  const asgari = { ok: false, minor: null, value: null, negative: false } as ParsedAmount;
  if (input === null || input === undefined) return { ...asgari, ok: true, minor: 0, value: 0 };
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return { ...asgari, reason: 'Sonlu olmayan sayı' };
    const minor = Math.round(input * 100);
    if (!Number.isSafeInteger(minor)) return { ...asgari, reason: 'Tutar aralık dışında' };
    if (minor < 0 && !opts.allowNegative) return { ...asgari, reason: 'Negatif tutar kabul edilmiyor' };
    return { ok: true, minor, value: minor / 100, negative: minor < 0 };
  }

  let text = String(input).trim();
  if (!text || text === '-' || text === '—' || text === '–') return { ...asgari, ok: true, minor: 0, value: 0 };

  let negative = false;
  // Parantez = negatif (muhasebe gösterimi)
  if (/^\(.*\)$/.test(text)) { negative = true; text = text.slice(1, -1); }
  if (/^-/.test(text)) { negative = true; text = text.slice(1); }
  if (/^\+/.test(text)) text = text.slice(1);

  // Para birimi işaretleri, yüzde, boşluk ve harf kuyruğu temizlenir.
  text = text.replace(/%/g, '').replace(/[₺$€£]/g, '').replace(/\b(TL|TRY|USD|EUR|GBP)\b/gi, '')
    .replace(/[\s  ]/g, '').trim();
  if (!text) return { ...asgari, ok: true, minor: 0, value: 0 };

  if (!/^\d[\d.,]*$/.test(text)) return { ...asgari, reason: `Sayı olarak okunamadı: ${text.slice(0, 20)}` };

  const virgul = (text.match(/,/g) || []).length;
  const nokta = (text.match(/\./g) || []).length;
  let normalized: string;

  if (virgul && nokta) {
    // SON ayırıcı ondalıktır; diğeri binliktir.
    normalized = text.lastIndexOf(',') > text.lastIndexOf('.')
      ? text.replace(/\./g, '').replace(',', '.')   // TR
      : text.replace(/,/g, '');                      // EN
  } else if (virgul) {
    // Tek virgül: ondalık — ANCAK "1,234" gibi 3 haneli kuyruk binlik olabilir.
    normalized = /,\d{3}$/.test(text) && !/,\d{1,2}$/.test(text)
      ? text.replace(/,/g, '')
      : text.replace(',', '.');
  } else if (nokta) {
    // Tek nokta: son grup 3 hane ise BİNLİK (TR "1.234"), değilse ondalık.
    const sonGrup = text.slice(text.lastIndexOf('.') + 1);
    normalized = nokta > 1 || sonGrup.length === 3 ? text.replace(/\./g, '') : text;
  } else {
    normalized = text;
  }

  if (!/^\d+(?:\.\d{1,4})?$/.test(normalized)) {
    return { ...asgari, reason: `Sayı olarak okunamadı: ${text.slice(0, 20)}` };
  }
  // Kuruş: en fazla 2 ondalık anlamlıdır; 4 haneye kadar gelirse yuvarlanır.
  const [tam, kesir = ''] = normalized.split('.');
  const kurus = Number(tam) * 100 + Math.round(Number(`0.${kesir || '0'}`) * 100);
  if (!Number.isSafeInteger(kurus)) return { ...asgari, reason: 'Tutar aralık dışında' };
  const minor = negative ? -kurus : kurus;
  if (minor < 0 && !opts.allowNegative) return { ...asgari, reason: 'Negatif tutar kabul edilmiyor' };
  return { ok: true, minor, value: minor / 100, negative };
}

// ── IBAN ───────────────────────────────────────────────────────────────────

export interface ParsedIban {
  ok: boolean;
  /** Boşluksuz, büyük harf IBAN. */
  value: string | null;
  /** Mod-97 doğrulaması geçti mi? (Biçim doğru ama checksum yanlış olabilir.) */
  checksumValid: boolean;
  reason?: string;
}

/** Türkiye IBAN: TR + 24 hane (toplam 26). */
const TR_IBAN = /^TR\d{24}$/;

export function normalizeIban(input: unknown): ParsedIban {
  const text = String(input ?? '').replace(/[\s -]/g, '').toUpperCase();
  if (!text) return { ok: false, value: null, checksumValid: false, reason: 'Boş IBAN' };

  // TR olmayan ülke IBAN'ları da biçimsel olarak kabul edilir (2 harf + 2 rakam + 11-30 alnum).
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(text)) {
    return { ok: false, value: null, checksumValid: false, reason: 'IBAN biçimi geçersiz' };
  }
  if (text.startsWith('TR') && !TR_IBAN.test(text)) {
    return { ok: false, value: null, checksumValid: false, reason: 'Türkiye IBAN 26 karakter olmalı (TR + 24 hane)' };
  }
  return { ok: true, value: text, checksumValid: ibanChecksum(text) };
}

/** ISO 13616 mod-97-10 doğrulaması. */
export function ibanChecksum(iban: string): boolean {
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  const numeric = rearranged.replace(/[A-Z]/g, ch => String(ch.charCodeAt(0) - 55));
  // Büyük sayı: parça parça mod 97
  let kalan = 0;
  for (const ch of numeric) kalan = (kalan * 10 + Number(ch)) % 97;
  return kalan === 1;
}

// ── VKN / TCKN ─────────────────────────────────────────────────────────────

export interface ParsedTaxId {
  ok: boolean;
  value: string | null;
  kind: 'VKN' | 'TCKN' | null;
  reason?: string;
}

/**
 * VKN (10 hane) / TCKN (11 hane) normalizasyonu + algoritma doğrulaması.
 * Algoritma geçmezse `ok:false`; bu "mükellef değil" DEMEK DEĞİLDİR, yalnız
 * "numara geçersiz" demektir.
 */
export function normalizeTaxId(input: unknown): ParsedTaxId {
  const digits = String(input ?? '').replace(/[\s.\-]/g, '');
  if (!digits) return { ok: false, value: null, kind: null, reason: 'Boş VKN/TCKN' };
  if (!/^\d{10,11}$/.test(digits)) return { ok: false, value: null, kind: null, reason: 'VKN 10, TCKN 11 hane olmalı' };

  if (digits.length === 10) {
    return vknGecerli(digits)
      ? { ok: true, value: digits, kind: 'VKN' }
      : { ok: false, value: null, kind: 'VKN', reason: 'VKN kontrol hanesi tutmuyor' };
  }
  return tcknGecerli(digits)
    ? { ok: true, value: digits, kind: 'TCKN' }
    : { ok: false, value: null, kind: 'TCKN', reason: 'TCKN kontrol hanesi tutmuyor' };
}

/** VKN algoritması (GİB): her hane için (10-i) ağırlığı, mod 11. */
export function vknGecerli(vkn: string): boolean {
  if (!/^\d{10}$/.test(vkn)) return false;
  let toplam = 0;
  for (let i = 0; i < 9; i++) {
    const tmp = (Number(vkn[i]) + (10 - (i + 1))) % 10;
    toplam += tmp === 9 ? 9 : (tmp * 2 ** (10 - (i + 1))) % 9;
  }
  const kontrol = (10 - (toplam % 10)) % 10;
  return kontrol === Number(vkn[9]);
}

/** TCKN algoritması: 10. ve 11. hane kuralları. */
export function tcknGecerli(tckn: string): boolean {
  if (!/^\d{11}$/.test(tckn) || tckn[0] === '0') return false;
  const d = tckn.split('').map(Number);
  const tek = d[0] + d[2] + d[4] + d[6] + d[8];
  const cift = d[1] + d[3] + d[5] + d[7];
  const onuncu = ((tek * 7) - cift) % 10;
  if (((onuncu + 10) % 10) !== d[9]) return false;
  const ilkOn = d.slice(0, 10).reduce((a, b) => a + b, 0);
  return (ilkOn % 10) === d[10];
}

// ── Metin temizleme ────────────────────────────────────────────────────────

/** Ünvan/kişi adı karşılaştırması için sadeleştirir (kimlik KANITI değil). */
export function normalizeName(input: unknown): string {
  return String(input ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLocaleUpperCase('tr-TR')
    .replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ğ/g, 'G').replace(/Ü/g, 'U').replace(/Ö/g, 'O').replace(/Ç/g, 'C')
    .replace(/\b(A\.?Ş\.?|LTD\.?|ŞTİ\.?|STİ\.?|LIMITED|SIRKETI|TICARET|SANAYI|VE|TIC\.?|SAN\.?)\b/g, ' ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** İki ünvanın benzerliği 0..1. KESİN KİMLİK KANITI DEĞİLDİR. */
export function nameSimilarity(a: unknown, b: unknown): number {
  const x = normalizeName(a), y = normalizeName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  /**
   * ⚠️ 2026-12-06 ÖLÇÜLEN KUSUR: 1-2 harflik kelimeler kümeden atılınca
   * "ACME" gibi TEK kelimelik ünvan boş kümeye düşüyor ve benzerlik 0 yerine
   * anlamsız sonuç veriyordu (Jaccard birleşim 0 → 0 dönmeliydi ama ünvanın
   * tamamı elenince eşleşme yanlış hesaplanıyordu). Artık 2+ harf yeterli ve
   * boş küme durumu AÇIKÇA 0 döner.
   */
  const kume = (s: string) => new Set(s.split(' ').filter(w => w.length >= 2));
  const A = kume(x), B = kume(y);
  if (!A.size || !B.size) return 0;
  let kesisim = 0;
  for (const w of A) if (B.has(w)) kesisim++;
  const birlesim = A.size + B.size - kesisim;
  return birlesim === 0 ? 0 : kesisim / birlesim;
}
