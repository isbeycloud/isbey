/**
 * CARİ EŞLEME VE BORÇ/ALACAK YÖNÜ (2026-12-05)
 * ============================================
 * İKİ AYRI SORU, İKİ AYRI CEVAP:
 *
 *  1. BU SATIR HANGİ CARİYE AİT?  → `matchCustomer` (kanıt hiyerarşisi)
 *  2. BU SATIR CARİYİ NE YÖNDE ETKİLER? → `directionFor` (işlem türü + belge)
 *
 * ⚠️ Cari TİPİNDEN yön çıkarma: aynı cari hem müşteri hem tedarikçi olabilir
 * (`type: 'BOTH'`). Yön, İŞLEM TÜRÜNDEN ve GERÇEK BELGEDEN gelir.
 *
 * İşletmenin bakış açısı (muhasebe gerçeği):
 *   Satış faturası      → müşterinin bize BORCU artar    → DEBIT
 *   Müşteriden tahsilat → müşterinin borcu AZALIR        → CREDIT
 *   Alış faturası       → tedarikçiye borcumuz artar     → CREDIT
 *   Tedarikçiye ödeme   → tedarikçiye borcumuz azalır    → DEBIT
 *   Satış iadesi        → satışın TERSİ                  → CREDIT
 *   Alış iadesi         → alışın TERSİ                   → DEBIT
 *   Virman              → iki caride karşılıklı; gelir/gider DEĞİL
 */
import type { Customer, DatabaseState } from '../../db/schema';
import { normalizeCurrency } from '../../../src/utils/financeCurrency';
import { nameSimilarity, normalizeName } from './normalize';

// ── 1. YÖN ─────────────────────────────────────────────────────────────────

export type CustomerSide = 'DEBIT' | 'CREDIT';

export type TransferOperation =
  | 'SALES_INVOICE' | 'SALES_RETURN'
  | 'PURCHASE_INVOICE' | 'PURCHASE_RETURN'
  | 'COLLECTION' | 'PAYMENT'
  | 'COLLECTION_REFUND' | 'PAYMENT_REFUND'
  | 'OPENING_BALANCE' | 'TRANSFER' | 'UNKNOWN';

/**
 * İşlem türünden cari yönünü verir.
 *
 * `TRANSFER` ve `OPENING_BALANCE` burada YÖN DÖNDÜRMEZ: yön çağıranın
 * verdiği taraftan gelir (virman iki taraflıdır, açılış ise borç VEYA alacak
 * olarak ayrıca belirtilir). `UNKNOWN` de yön üretmez — sessizce borç yazmak
 * muhasebeyi bozar.
 */
export function directionFor(op: TransferOperation): CustomerSide | null {
  switch (op) {
    case 'SALES_INVOICE': return 'DEBIT';
    case 'SALES_RETURN': return 'CREDIT';
    case 'PURCHASE_INVOICE': return 'CREDIT';
    case 'PURCHASE_RETURN': return 'DEBIT';
    case 'COLLECTION': return 'CREDIT';
    case 'PAYMENT': return 'DEBIT';
    case 'COLLECTION_REFUND': return 'DEBIT';   // tahsilat iadesi: borç geri gelir
    case 'PAYMENT_REFUND': return 'CREDIT';     // ödeme iadesi: borcumuz geri gelir
    default: return null;                        // TRANSFER / OPENING / UNKNOWN
  }
}

/** İşlem türü kasa/banka tarafını NASIL etkiler? (`null` = etkilemez) */
export function cashDirectionFor(op: TransferOperation): 'IN' | 'OUT' | null {
  switch (op) {
    case 'COLLECTION': return 'IN';
    case 'PAYMENT': return 'OUT';
    case 'COLLECTION_REFUND': return 'OUT';
    case 'PAYMENT_REFUND': return 'IN';
    default: return null;
  }
}

// ── 2. CARİ EŞLEME ─────────────────────────────────────────────────────────

export type MatchTier =
  | 'TAX_ID'          // doğrulanmış VKN/TCKN — kesin
  | 'SOURCE_ID'       // kaynak sistemin eşlenmiş cari kimliği — kesin (kayıt varsa)
  | 'IBAN'            // firmaya kayıtlı IBAN — güçlü
  | 'DOCUMENT'        // belge UUID/numarası ve açık hesap ilişkisi — güçlü
  | 'NAME_AMOUNT_DATE'// ünvan+açıklama+tutar+tarih benzerliği — ZAYIF
  | 'NONE';

export interface CustomerCandidate {
  customer: Customer;
  tier: MatchTier;
  /** 0..1 — YALNIZ `NAME_AMOUNT_DATE` için anlamlı; diğerleri kanıtla kesin. */
  score?: number;
  reason: string;
}

export interface MatchResult {
  /** Tek ve kesin eşleşme. Yoksa `null` — tahmin YAPILMAZ. */
  matched: CustomerCandidate | null;
  /** Kullanıcı seçimi gereken adaylar (birden fazla eşit/güçlü aday). */
  ambiguous: CustomerCandidate[];
  tier: MatchTier;
  /** İnsan okur gerekçe; önizlemede satır bazında gösterilir. */
  reason: string;
}

export interface MatchInput {
  tenantId: string;
  taxId?: string | null;
  sourceCustomerId?: string | null;
  iban?: string | null;
  documentNo?: string | null;
  /** Belgeye bağlı açık hesap: faturadaki cari kimliği. */
  documentCustomerId?: string | null;
  title?: string | null;
  amountMinor?: number | null;
}





/**
 * Kanıt hiyerarşisiyle cari eşler. Sıra BAĞLAYICIDIR:
 *   1 VKN/TCKN → 2 kaynak kimlik → 3 IBAN → 4 belge → 5 ünvan benzerliği.
 *
 * ÜNVAN BENZERLİĞİ KESİN KİMLİK KANITI DEĞİLDİR: yalnız tek aday ve yeterli
 * skor varsa "öneri" olarak döner, `matched` yapılmaz — kullanıcı onaylar.
 */
export function matchCustomer(db: DatabaseState, input: MatchInput): MatchResult {
  const cards = (db.customers || []).filter(c => c.tenantId === input.tenantId && !c.deletedAt);
  const bos: MatchResult = { matched: null, ambiguous: [], tier: 'NONE', reason: 'Cari eşleşmedi' };

  // ── 1. VKN/TCKN ────────────────────────────────────────────────────────
  const vkn = (input.taxId || '').replace(/\D/g, '');
  if (vkn) {
    const hits = cards.filter(c => c.taxNumber === vkn || c.nationalId === vkn);
    if (hits.length === 1) {
      return { matched: { customer: hits[0], tier: 'TAX_ID', reason: `VKN/TCKN eşleşti (${vkn})` }, ambiguous: [], tier: 'TAX_ID', reason: `VKN/TCKN eşleşti (${vkn})` };
    }
    if (hits.length > 1) {
      // Aynı VKN iki kartta: veri bozuk, otomatik seçim YAPILMAZ.
      return {
        matched: null, ambiguous: hits.map(c => ({ customer: c, tier: 'TAX_ID' as const, reason: `Aynı VKN iki kartta: ${c.code}` })),
        tier: 'TAX_ID', reason: 'Aynı VKN/TCKN birden fazla cari kartında — kullanıcı seçmeli',
      };
    }
  }

  // ── 2. Kaynak sistemin cari kimliği ────────────────────────────────────
  if (input.sourceCustomerId) {
    const hit = cards.find(c => c.id === input.sourceCustomerId || c.code === input.sourceCustomerId);
    if (hit) {
      return { matched: { customer: hit, tier: 'SOURCE_ID', reason: `Kaynak cari kimliği eşleşti (${hit.code})` }, ambiguous: [], tier: 'SOURCE_ID', reason: `Kaynak cari kimliği eşleşti (${hit.code})` };
    }
  }

  // ── 3. IBAN ────────────────────────────────────────────────────────────
  const iban = (input.iban || '').replace(/[\s-]/g, '').toUpperCase();
  if (iban) {
    const hits = cards.filter(c => (c.iban || '').replace(/[\s-]/g, '').toUpperCase() === iban);
    if (hits.length === 1) {
      return { matched: { customer: hits[0], tier: 'IBAN', reason: `Kayıtlı IBAN eşleşti` }, ambiguous: [], tier: 'IBAN', reason: `Kayıtlı IBAN eşleşti` };
    }
    if (hits.length > 1) {
      // ORTAK IBAN (ödeme aracısı / aynı grup): otomatik seçim YANLIŞ olur.
      return {
        matched: null, ambiguous: hits.map(c => ({ customer: c, tier: 'IBAN' as const, reason: `Aynı IBAN: ${c.code}` })),
        tier: 'IBAN', reason: 'Aynı IBAN birden fazla caride (ortak IBAN / ödeme aracısı) — kullanıcı seçmeli',
      };
    }
  }

  // ── 4. Belge bağı ──────────────────────────────────────────────────────
  if (input.documentCustomerId) {
    const hit = cards.find(c => c.id === input.documentCustomerId);
    if (hit) {
      return { matched: { customer: hit, tier: 'DOCUMENT', reason: `Belgedeki cari (${hit.code})` }, ambiguous: [], tier: 'DOCUMENT', reason: `Belgedeki cari (${hit.code})` };
    }
  }
  if (input.documentNo) {
    const no = input.documentNo.trim();
    const rows = (db.currentTransactions || []).filter(t => (t.tenantId || t.companyId) === input.tenantId && t.documentNo === no);
    const ids = [...new Set(rows.map(r => r.customerId))];
    if (ids.length === 1) {
      const hit = cards.find(c => c.id === ids[0]);
      if (hit) {
        return { matched: { customer: hit, tier: 'DOCUMENT', reason: `Belge numarası açık hesaba bağlı (${no})` }, ambiguous: [], tier: 'DOCUMENT', reason: `Belge numarası açık hesaba bağlı (${no})` };
      }
    }
  }

  // ── 5. Ünvan benzerliği — YALNIZ ÖNERİ ────────────────────────────────
  if (input.title) {
    const skorlu = cards
      .map(c => ({ customer: c, score: nameSimilarity(input.title, c.title), tier: 'NAME_AMOUNT_DATE' as MatchTier }))
      .filter(x => x.score >= 0.75)
      .sort((a, b) => b.score - a.score);

    if (skorlu.length === 1) {
      const tek = skorlu[0];
      return {
        matched: null,
        ambiguous: [{ ...tek, reason: `Ünvan benzerliği %${Math.round(tek.score * 100)} — KESİN DEĞİL, onay gerekir` }],
        tier: 'NAME_AMOUNT_DATE',
        reason: `Yalnız ünvan benzerliği (%${Math.round(tek.score * 100)}); kimlik kanıtı değil — kullanıcı onayı gerekir`,
      };
    }
    if (skorlu.length > 1) {
      return {
        matched: null,
        ambiguous: skorlu.slice(0, 5).map(x => ({ ...x, reason: `Ünvan benzerliği %${Math.round(x.score * 100)}` })),
        tier: 'NAME_AMOUNT_DATE',
        reason: `Birden fazla benzer ünvan (${skorlu.length} aday) — kullanıcı seçmeli`,
      };
    }
  }

  return bos;
}

/**
 * Banka/kasa hesabını firmaya ve para birimine göre eşler.
 * Aynı ADLI iki hesap OTOMATİK BİRLEŞTİRİLMEZ; birden fazla aday varsa
 * `ambiguous` döner.
 */
export function matchMoneyAccount(
  db: DatabaseState,
  input: { tenantId: string; iban?: string | null; accountNo?: string | null; name?: string | null; currency?: string | null; kind: 'BANK' | 'CASH' },
): { matched: { id: string; name: string; currency: string } | null; ambiguous: { id: string; name: string; currency: string }[]; reason: string } {
  const currency = normalizeCurrency(input.currency || 'TRY');
  // ⚠️ Şema farkı: `BankAccount.title` + `name?`, `CashRegister.name`.
  // Tek bir yardımcıyla okunur; `undefined` ise boş dize (eşleşmez).
  const adi = (a: any): string => String(a?.name ?? a?.title ?? '');
  const havuz: any[] = input.kind === 'BANK'
    ? (db.bankAccounts || []).filter((a: any) => a.tenantId === input.tenantId)
    : (db.cashRegisters || []).filter((a: any) => a.tenantId === input.tenantId);
  const aday = (k: string, v: string) => havuz.filter(a => String((a as any)[k] || '').replace(/[\s-]/g, '').toUpperCase() === v);

  if (input.iban) {
    const hits = aday('iban', input.iban.replace(/[\s-]/g, '').toUpperCase());
    if (hits.length === 1) return { matched: { id: hits[0].id, name: adi(hits[0]), currency: normalizeCurrency(hits[0].currency) }, ambiguous: [], reason: 'IBAN eşleşti' };
    if (hits.length > 1) return { matched: null, ambiguous: hits.map(h => ({ id: h.id, name: adi(h), currency: normalizeCurrency(h.currency) })), reason: 'Aynı IBAN birden fazla hesapta' };
  }
  if (input.accountNo) {
    const hits = aday('accountNo', input.accountNo.replace(/\s/g, ''));
    if (hits.length === 1) return { matched: { id: hits[0].id, name: adi(hits[0]), currency: normalizeCurrency(hits[0].currency) }, ambiguous: [], reason: 'Hesap numarası eşleşti' };
  }
  if (input.name) {
    const aranan = normalizeName(input.name);
    const hits = havuz.filter(a => normalizeName(adi(a)) === aranan && normalizeCurrency(a.currency) === currency);
    if (hits.length === 1) return { matched: { id: hits[0].id, name: adi(hits[0]), currency }, ambiguous: [], reason: 'Hesap adı + para birimi eşleşti' };
    if (hits.length > 1) {
      return {
        matched: null, ambiguous: hits.map(h => ({ id: h.id, name: adi(h), currency: normalizeCurrency(h.currency) })),
        reason: 'Aynı adlı birden fazla hesap — OTOMATİK BİRLEŞTİRİLMEZ, kullanıcı seçmeli',
      };
    }
  }
  return { matched: null, ambiguous: [], reason: 'Hesap eşleşmedi' };
}
