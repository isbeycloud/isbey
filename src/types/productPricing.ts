/** Independent price definitions do not change the legacy TL base prices. */
export const priceCurrencies = ['TRY', 'USD', 'EUR', 'GBP'] as const;
export type PriceCurrency = typeof priceCurrencies[number];
export interface ProductPriceDefinition {
  id: string;
  kind: 'PURCHASE' | 'SALE' | 'PHYSICAL';
  amount: number;
  currency: PriceCurrency;
  validFrom: string;
}
export function validatePriceDefinitions(input: unknown): ProductPriceDefinition[] {
  if (!Array.isArray(input) || input.length > 100) throw new Error('En fazla 100 fiyat tanımı girilebilir.');
  const ids = new Set<string>();
  const keys = new Set<string>();
  return input.map(raw => {
    if (!raw || typeof raw !== 'object') throw new Error('Geçersiz fiyat tanımı.');
    const p = raw as Record<string, unknown>;
    if (typeof p.id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(p.id) || ids.has(p.id)) throw new Error('Fiyat tanım kimliği geçersiz veya tekrarlı.');
    if (p.kind !== 'PURCHASE' && p.kind !== 'SALE' && p.kind !== 'PHYSICAL') throw new Error('Geçerli fiyat veya maliyet türünü seçin.');
    if (typeof p.amount !== 'number' || !Number.isFinite(p.amount) || p.amount < 0 || p.amount > 1e12) throw new Error('Fiyat sonlu ve negatif olmayan bir sayı olmalıdır.');
    if (!priceCurrencies.includes(p.currency as PriceCurrency)) throw new Error('Fiyat para birimi desteklenmiyor.');
    if (typeof p.validFrom !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(p.validFrom) || !Number.isFinite(Date.parse(p.validFrom)) || new Date(p.validFrom).toISOString().slice(0,10) !== p.validFrom) throw new Error('Geçerli fiyat başlangıç tarihi girin.');
    const key = `${p.kind}:${p.currency}:${p.validFrom}`;
    if (keys.has(key)) throw new Error('Aynı tür, döviz ve tarih için tek fiyat tanımı girilebilir.');
    ids.add(p.id); keys.add(key);
    return { id: p.id, kind: p.kind, amount: p.amount, currency: p.currency as PriceCurrency, validFrom: p.validFrom };
  });
}

export const priceBases = [
  ['AUTO', 'Cari / fiyat listesi'], ['DEFINED_PURCHASE', 'Tanımlı Satınalma Fiyatı'],
  ['DEFINED_SALE', 'Tanımlı Satış Fiyatı'], ['AVERAGE', 'Ortalama Fiyat'],
  ['LAST_PURCHASE', 'Son Satınalma Fiyatı'], ['LAST_SALE', 'Son Satış Fiyatı'],
  ['IN_AVERAGE', 'Girişlerin Ortalaması'], ['ON_HAND_AVERAGE', 'Eldekilerin Ortalaması'],
  ['PERIOD_AVERAGE', 'Dönemsel Ortalama'], ['FIFO', 'FIFO Maliyet'], ['LIFO', 'LIFO Maliyet'],
  ['PHYSICAL', 'Fiziksel Maliyet'], ['HISTORICAL', 'Tarihsel Birim Fiyatlar'],
  ['LAST_PURCHASE_NET', 'Son Satınalma Fiyatı (Net)'], ['LAST_SALE_NET', 'Son Satış Fiyatı (Net)'],
] as const;
export type PriceBasis = typeof priceBases[number][0];
export interface PriceOrigin { basis: PriceBasis; amount: number; currency: PriceCurrency; definitionId?: string; customerTitle?: string; invoiceNo?: string; date?: string }
export interface LastUnitPrice {
  unitPrice: number;
  unit: string;
  currency: string;
  vatIncluded: boolean;
  vatRate: number;
  date: string;
  invoiceNo: string;
  customerTitle: string;
}

export interface LastPrices {
  purchase?: LastUnitPrice;
  sale?: LastUnitPrice;
}

export interface ProductPricing {
  unit: string;
  currency: string;
  purchasePrice: number;
  salePrice: number;
  salePrices: { priceListId: string; name: string; salePrice: number; discountRate?: number }[];
  /** 2026-12-17: tarihli/dövizli "tanımlı satış/satınalma fiyatı" tanımları (seçicide listelenir). */
  priceDefinitions?: { id: string; kind: 'SALE' | 'PURCHASE' | 'PHYSICAL'; amount: number; currency: PriceCurrency; validFrom: string }[];
  history: { all: LastPrices; customer: LastPrices } | null;
}
