export const DEFAULT_CUSTOMER_CITY = 'Adana';
export const DEFAULT_CUSTOMER_TYPE = 'BOTH';

/**
 * 2026-12-19: Cari kartı FİYAT TİPİ (varsayılan fiyat kaynağı) ve PARA BİRİMİ
 * için ortak sabitler + doğrulama. Cari `defaultPriceBasis` alanı belge
 * ekranında fiyat kaynağı seçimine başlangıç değeri olur.
 */
export const CUSTOMER_PRICE_BASIS_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: '', label: 'Varsayılan (cari / fiyat listesi)' },
  { value: 'DEFINED_SALE', label: 'Tanımlı Satış Fiyatı' },
  { value: 'DEFINED_PURCHASE', label: 'Tanımlı Satınalma Fiyatı' },
  { value: 'LAST_SALE', label: 'Son Satış Fiyatı' },
  { value: 'LAST_PURCHASE', label: 'Son Satınalma Fiyatı' },
  { value: 'LAST_SALE_NET', label: 'Son Satış Fiyatı (Net)' },
  { value: 'LAST_PURCHASE_NET', label: 'Son Satınalma Fiyatı (Net)' },
  { value: 'AVERAGE', label: 'Ortalama Fiyat' },
  { value: 'PERIOD_AVERAGE', label: 'Dönemsel Ortalama' },
  { value: 'FIFO', label: 'FIFO Maliyet' },
  { value: 'LIFO', label: 'LIFO Maliyet' },
  { value: 'PHYSICAL', label: 'Fiziksel Maliyet' },
  { value: 'HISTORICAL', label: 'Tarihsel Birim Fiyatlar' },
];
export const CUSTOMER_CURRENCY_OPTIONS = ['TRY', 'USD', 'EUR', 'GBP'] as const;
export type CustomerCurrency = (typeof CUSTOMER_CURRENCY_OPTIONS)[number];

/** Cari fiyat tipi: boş/AUTO → undefined (eski davranış), bilinen taban → değer, değilse hata. */
export function normalizeCustomerPriceBasis(raw: unknown): { value?: import('../types/productPricing').PriceBasis; error?: string } {
  if (raw == null || raw === '' || raw === 'AUTO') return { value: undefined };
  if (typeof raw !== 'string' || !CUSTOMER_PRICE_BASIS_OPTIONS.some(o => o.value === raw)) {
    return { error: 'Geçersiz fiyat tipi seçimi.' };
  }
  return { value: raw as import('../types/productPricing').PriceBasis };
}

/** Cari para birimi: boş → undefined (eski davranış varsayılanı), küçük harf büyütülür, bilinmeyen reddedilir. */
export function normalizeCustomerCurrency(raw: unknown): { value?: CustomerCurrency; error?: string } {
  if (raw == null || (typeof raw === 'string' && !raw.trim())) return { value: undefined };
  const code = typeof raw === 'string' ? raw.trim().toUpperCase() : '';
  if (!(CUSTOMER_CURRENCY_OPTIONS as readonly string[]).includes(code)) {
    return { error: `Geçersiz para birimi. Şunlardan biri olmalı: ${CUSTOMER_CURRENCY_OPTIONS.join(', ')}.` };
  }
  return { value: code as CustomerCurrency };
}

/** 2026-12-21: cariye özel TEKLİF/PROFORMA şablonu. Boş = firma varsayılanı. */
export const CUSTOMER_QUOTE_TEMPLATE_OPTIONS = [
  { value: '', label: 'Firma Varsayılanı (Fatura Tasarımı)' },
  { value: 'corporate', label: 'Kurumsal' },
  { value: 'modern', label: 'Modern' },
  { value: 'classic', label: 'Minimal / Klasik' },
  { value: 'compact', label: 'E-Ticaret (Kompakt)' },
  { value: 'professional', label: 'Resmi Evrak' },
  { value: 'reference', label: 'Örnek Teklif (Logo + Şartlar)' },
] as const;

export function normalizeCustomerQuoteTemplate(raw: unknown): { value?: string; error?: string } {
  if (raw == null || (typeof raw === 'string' && !raw.trim())) return { value: undefined };
  const code = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!CUSTOMER_QUOTE_TEMPLATE_OPTIONS.some(o => o.value === code && code)) {
    return { error: `Geçersiz teklif şablonu. Şunlardan biri olmalı: ${CUSTOMER_QUOTE_TEMPLATE_OPTIONS.filter(o => o.value).map(o => o.value).join(', ')}.` };
  }
  return { value: code };
}

/**
 * 2026-12-30: Cari kartına birden fazla yetkili kişi.
 * Alan eklemelidir: `contacts` gönderilmezse eski kayıt davranışı aynen sürer;
 * gönderilirse boş satırlar atılır, kısmi satırda ad zorunludur, e-posta biçimi
 * doğrulanır. Tam eşleşen satırlar tekilleştirilir.
 */
export interface CustomerContact {
  name: string;
  email?: string;
  phone?: string;
  title?: string;
  notes?: string;
}
const CUSTOMER_CONTACT_LIMIT = 20;
export function normalizeCustomerContacts(raw: unknown): { value?: CustomerContact[]; error?: string } {
  if (raw == null || (typeof raw === 'string' && !raw.trim())) return { value: undefined };
  const list = typeof raw === 'string' ? [{ name: raw }] : raw;
  if (!Array.isArray(list)) return { error: 'Yetkili kişiler liste olarak gönderilmelidir.' };
  if (list.length > CUSTOMER_CONTACT_LIMIT) return { error: `En fazla ${CUSTOMER_CONTACT_LIMIT} yetkili kişi eklenebilir.` };
  const text = (v: unknown, max: number) => typeof v === 'string' ? v.trim().slice(0, max) : '';
  const contacts: CustomerContact[] = [];
  const seen = new Set<string>();
  for (const [index, item] of list.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return { error: `${index + 1}. yetkili bilgisi geçersiz.` };
    const row = item as Record<string, unknown>;
    const name = text(row.name, 120);
    const email = text(row.email, 254);
    const phone = text(row.phone, 40);
    const title = text(row.title, 80);
    const notes = text(row.notes, 500);
    if (!name && !email && !phone && !title && !notes) continue;
    if (!name) return { error: `${index + 1}. yetkili için ad zorunludur.` };
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: `${index + 1}. yetkilinin e-posta adresi geçersiz.` };
    const contact: CustomerContact = { name, ...(email ? { email } : {}), ...(phone ? { phone } : {}), ...(title ? { title } : {}), ...(notes ? { notes } : {}) };
    const key = [name, email, phone, title, notes].join('|').toLocaleLowerCase('tr-TR');
    if (seen.has(key)) continue;
    seen.add(key);
    contacts.push(contact);
  }
  return { value: contacts };
}

export function validateCustomerTaxId(raw: unknown, onlyNationalId = false): { value: string; error?: string } {
  if (raw == null || (typeof raw === 'string' && !raw.trim())) return { value: '' };

  const formatError = onlyNationalId
    ? 'T.C. kimlik numarası 11 rakamdan oluşmalıdır.'
    : 'Vergi kimlik numarası 10, T.C. kimlik numarası 11 rakamdan oluşmalıdır.';
  if (typeof raw !== 'string' || /[^0-9\s./-]/.test(raw)) {
    return { value: '', error: formatError };
  }

  const value = raw.replace(/\D/g, '');
  if (value.length === 10 && !onlyNationalId) {
    // Yaygın VKN kontrol basamağı hesabı projedeki gerçek mükellef örneğiyle uyuşmuyor.
    return /^0+$/.test(value) ? { value, error: 'Geçerli bir vergi kimlik numarası giriniz.' } : { value };
  }
  if (value.length !== 11) return { value, error: formatError };

  const digits = Array.from(value, Number);
  const oddSum = digits[0] + digits[2] + digits[4] + digits[6] + digits[8];
  const evenSum = digits[1] + digits[3] + digits[5] + digits[7];
  const tenth = ((7 * oddSum - evenSum) % 10 + 10) % 10;
  const eleventh = (oddSum + evenSum + tenth) % 10;
  if (digits[0] === 0 || digits[9] !== tenth || digits[10] !== eleventh) {
    return { value, error: 'Geçerli bir T.C. kimlik numarası giriniz.' };
  }
  return { value };
}
