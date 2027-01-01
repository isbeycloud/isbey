/**
 * İŞBEY CLOUD — MUHASEBE ÇEKİRDEĞİ (2026-12-16) — Logo Cloud uyarlaması
 * ========================================================================
 * Bu modül SAF (pure) fonksiyonlardan oluşur: storage'a yazmaz, ağa çıkmaz.
 * Görevi, operasyonel defterlerden (fatura, gider, kasa, banka, çek/senet,
 * cari fiş) **Tekdüzen Hesap Planı**'na göre **yevmiye fişi** TÜRETMEK ve
 * bunlardan **mizan / kebir / yevmiye / bilanço / gelir tablosu** üretmektir.
 *
 * TASARIM KARARLARI
 * ------------------
 * 1. **Kaynak veri DEĞİŞMEZ.** Mevcut `invoices`, `currentTransactions`,
 *    `cashTransactions`, `bankTransactions`, `expenses`, `checksNotes`
 *    koleksiyonlarına dokunulmaz; muhasebe onların TÜREVİDİR. Muhasebe
 *    kapalıyken (hiç hesap planı yokken) operasyon birebir aynı çalışır.
 * 2. **Çift kayıt değişmezi.** Her fişin borç toplamı = alacak toplamı
 *    (kuruş hassasiyetinde). Fiş üretilemeyen (eşleşmeyen) kayıtlar
 *    SESSİZCE ATILMAZ: `skipped` listesine gerekçesiyle yazılır ve UI'da
 *    "muhasebeleşmemiş kayıt" olarak görünür.
 * 3. **Tek yazım (idempotency).** Her fişin `sourceKey`'i kaynağın türü +
 *    kimliğidir. Aynı kaynaktan ikinci fiş üretilmez; kaynak iptal/silinmişse
 *    fiş de yeniden türetimde yok olur (kalıcı "yansıtıldı" bayrağı TAŞINMAZ,
 *    dolayısıyla bayat bayrak oluşamaz).
 * 4. **Yansıtma şablonu.** Hesap eşlemeleri tek kaynaktan gelir:
 *    `DEFAULT_TEMPLATES` + firma bazlı `accountingTemplates` (DB) üzerine yazar.
 * 5. **KDV/iskonto/tevkifat hesabı.** Fatura tutarları için yeni bir mali
 *    mantık YAZILMAZ: belgenin `subTotal`, `totalVat`, `totalWithholding`,
 *    `grandTotal` alanları kullanılır. Belgede eksik alan varsa (eski kayıt)
 *    denklik DENGELEYİCİ satırla sağlanır ve fiş `approximate` işaretlenir.
 * 6. **Çift sayım yok.** Belge akışının ikincil kayıtları (fatura peşin
 *    tahsilatının kasa hareketi, çek tahsilatının kasa hareketi, giderin kasa
 *    hareketi) kaynak fişte zaten karşılandığı için TEKRAR fişleşmez.
 */

import type {
  DatabaseState,
  Invoice,
  Customer,
  CashTransaction,
  BankTransaction,
  CheckNote,
  Expense,
  CurrentTransaction,
  ChartAccount,
} from '../db/schema';

// ─── Hesap Planı (Tekdüzen Hesap Planı — sadeleştirilmiş, genişletilebilir) ──

export type AccountGroup = 'DONEN_VARLIK' | 'DURAN_VARLIK' | 'KISA_VADELI_YABANCI' | 'UZUN_VADELI_YABANCI' | 'OZKAYNAK' | 'GELIR' | 'GIDER' | 'MALIYET';

/**
 * Varsayılan Tekdüzen Hesap Planı. Firma kendi hesap planını
 * `db.accountingAccounts` üzerinden genişletir/değiştirir.
 */
export const DEFAULT_CHART: ChartAccount[] = [
  { code: '100.01', name: 'Merkez Kasa (TL)', group: 'DONEN_VARLIK', normalBalance: 'DEBIT' },
  { code: '102.01', name: 'Banka Hesapları (TL)', group: 'DONEN_VARLIK', normalBalance: 'DEBIT' },
  { code: '108.01', name: 'Diğer Hazır Değerler', group: 'DONEN_VARLIK', normalBalance: 'DEBIT' },
  { code: '120.01', name: 'Alıcılar (Müşteriler)', group: 'DONEN_VARLIK', normalBalance: 'DEBIT' },
  { code: '121.01', name: 'Alacak Senetleri', group: 'DONEN_VARLIK', normalBalance: 'DEBIT' },
  { code: '131.01', name: 'Alınan Çekler', group: 'DONEN_VARLIK', normalBalance: 'DEBIT' },
  { code: '135.01', name: 'Teminat Mektupları (Alınan)', group: 'DONEN_VARLIK', normalBalance: 'DEBIT' },
  { code: '153.01', name: 'Ticari Mallar', group: 'DONEN_VARLIK', normalBalance: 'DEBIT' },
  { code: '159.01', name: 'Verilen Avanslar', group: 'DONEN_VARLIK', normalBalance: 'DEBIT' },
  { code: '191.01', name: 'İndirilecek KDV', group: 'DONEN_VARLIK', normalBalance: 'DEBIT' },
  { code: '300.01', name: 'Banka Kredileri', group: 'KISA_VADELI_YABANCI', normalBalance: 'CREDIT' },
  { code: '320.01', name: 'Satıcılar (Tedarikçiler)', group: 'KISA_VADELI_YABANCI', normalBalance: 'CREDIT' },
  { code: '321.01', name: 'Borç Senetleri', group: 'KISA_VADELI_YABANCI', normalBalance: 'CREDIT' },
  { code: '331.01', name: 'Verilen Çekler', group: 'KISA_VADELI_YABANCI', normalBalance: 'CREDIT' },
  { code: '360.01', name: 'Ödenecek Vergi ve Fonlar', group: 'KISA_VADELI_YABANCI', normalBalance: 'CREDIT' },
  { code: '391.01', name: 'Hesaplanan KDV', group: 'KISA_VADELI_YABANCI', normalBalance: 'CREDIT' },
  { code: '500.01', name: 'Sermaye', group: 'OZKAYNAK', normalBalance: 'CREDIT' },
  { code: '570.01', name: 'Geçmiş Yıllar Kârları', group: 'OZKAYNAK', normalBalance: 'CREDIT' },
  { code: '580.01', name: 'Geçmiş Yıllar Zararları', group: 'OZKAYNAK', normalBalance: 'DEBIT' },
  { code: '600.01', name: 'Yurtiçi Satışlar', group: 'GELIR', normalBalance: 'CREDIT' },
  { code: '601.01', name: 'Yurtdışı Satışlar', group: 'GELIR', normalBalance: 'CREDIT' },
  { code: '602.01', name: 'Diğer Gelirler', group: 'GELIR', normalBalance: 'CREDIT' },
  { code: '610.01', name: 'Satıştan İadeler', group: 'GELIR', normalBalance: 'DEBIT' },
  { code: '611.01', name: 'Satış İskontoları', group: 'GELIR', normalBalance: 'DEBIT' },
  { code: '621.01', name: 'Satılan Ticari Malların Maliyeti', group: 'MALIYET', normalBalance: 'DEBIT' },
  { code: '632.01', name: 'Genel Yönetim Giderleri', group: 'GIDER', normalBalance: 'DEBIT' },
  { code: '649.01', name: 'Diğer Olağan Gider ve Zararlar', group: 'GIDER', normalBalance: 'DEBIT' },
  { code: '656.01', name: 'Kambiyo Zararları', group: 'GIDER', normalBalance: 'DEBIT' },
  { code: '660.01', name: 'Kısa Vadeli Borçlanma Giderleri', group: 'GIDER', normalBalance: 'DEBIT' },
  { code: '770.01', name: 'Genel Yönetim Giderleri (7/A)', group: 'GIDER', normalBalance: 'DEBIT' },
  { code: '780.01', name: 'Finansman Giderleri', group: 'GIDER', normalBalance: 'DEBIT' },
];

/** Hesap planı haritası (kod → hesap). */
export function chartMap(accounts: ChartAccount[]): Map<string, ChartAccount> {
  return new Map(accounts.map(a => [a.code, a]));
}

// ─── Yansıtma Şablonu (modül → hesap eşlemesi) ──────────────────────────────

export type JournalSource =
  | 'SALES_INVOICE' | 'PURCHASE_INVOICE' | 'SALES_RETURN' | 'PURCHASE_RETURN'
  | 'EXPENSE'
  | 'CASH_COLLECTION' | 'CASH_PAYMENT' | 'BANK_COLLECTION' | 'BANK_PAYMENT'
  | 'CHECK_RECEIVED' | 'CHECK_ISSUED' | 'CHECK_COLLECTED' | 'CHECK_PAID'
  | 'EMPLOYEE_SALARY' | 'EMPLOYEE_ADVANCE'
  | 'CASH_TRANSFER' | 'BANK_TRANSFER' | 'CASH_BANK_TRANSFER'
  | 'CUSTOMER_VOUCHER' | 'FX_DIFFERENCE';

export interface ReflectionTemplate {
  source: JournalSource;
  /** Ana borç hesabı. */
  debit?: string;
  /** Ana alacak hesabı. */
  credit?: string;
  /** Satışta KDV alacak hesabı (varsayılan 391.01). */
  vatCredit?: string;
  /** Alışta KDV borç hesabı (varsayılan 191.01). */
  vatDebit?: string;
  label?: string;
}

/** Varsayılan yansıtma şablonları — firma bunları `accountingTemplates` ile EZEBİLİR. */
export const DEFAULT_TEMPLATES: ReflectionTemplate[] = [
  { source: 'SALES_INVOICE', debit: '120.01', credit: '600.01', vatCredit: '391.01', label: 'Satış Faturası' },
  { source: 'PURCHASE_INVOICE', debit: '153.01', credit: '320.01', vatDebit: '191.01', label: 'Alış Faturası' },
  { source: 'SALES_RETURN', debit: '610.01', credit: '120.01', vatCredit: '391.01', label: 'Satış İadesi' },
  { source: 'PURCHASE_RETURN', debit: '320.01', credit: '153.01', vatDebit: '191.01', label: 'Alış İadesi' },
  { source: 'EXPENSE', debit: '770.01', credit: '100.01', vatDebit: '191.01', label: 'Gider / Masraf Fişi' },
  { source: 'CASH_COLLECTION', debit: '100.01', credit: '120.01', label: 'Kasa Tahsilat' },
  { source: 'CASH_PAYMENT', debit: '320.01', credit: '100.01', label: 'Kasa Ödeme' },
  { source: 'BANK_COLLECTION', debit: '102.01', credit: '120.01', label: 'Banka Tahsilat' },
  { source: 'BANK_PAYMENT', debit: '320.01', credit: '102.01', label: 'Banka Ödeme' },
  { source: 'CHECK_RECEIVED', debit: '131.01', credit: '120.01', label: 'Alınan Çek/Senet' },
  { source: 'CHECK_ISSUED', debit: '320.01', credit: '331.01', label: 'Verilen Çek/Senet' },
  { source: 'CHECK_COLLECTED', debit: '102.01', credit: '131.01', label: 'Çek/Senet Tahsilatı' },
  { source: 'CHECK_PAID', debit: '331.01', credit: '102.01', label: 'Çek/Senet Ödemesi' },
  { source: 'EMPLOYEE_SALARY', debit: '770.01', credit: '100.01', label: 'Personel Maaş Ödemesi' },
  { source: 'EMPLOYEE_ADVANCE', debit: '159.01', credit: '100.01', label: 'Personel Avansı' },
  { source: 'CASH_TRANSFER', debit: '100.01', credit: '100.01', label: 'Kasalar Arası Virman' },
  { source: 'BANK_TRANSFER', debit: '102.01', credit: '102.01', label: 'Bankalar Arası Virman' },
  { source: 'CASH_BANK_TRANSFER', debit: '102.01', credit: '100.01', label: 'Kasa ↔ Banka Virman' },
  { source: 'CUSTOMER_VOUCHER', debit: '120.01', credit: '649.01', label: 'Cari Fiş' },
  { source: 'FX_DIFFERENCE', debit: '656.01', credit: '602.01', label: 'Kur Farkı' },
];

export function templatesOf(db: Pick<DatabaseState, 'accountingTemplates'>, tenantId?: string): ReflectionTemplate[] {
  const stored = (db.accountingTemplates || []).filter(t => {
    if (!tenantId) return true;
    const owner = (t as { tenantId?: string }).tenantId;
    // Sahiplik: açık tenantId → o firma; tenantId taşımayan eski kayıt → varsayılan firma.
    return owner ? owner === tenantId : tenantId === 'tnt-isbey';
  });
  if (!stored.length) return DEFAULT_TEMPLATES;
  const bySource = new Map<JournalSource, ReflectionTemplate>(DEFAULT_TEMPLATES.map(t => [t.source, { ...t }]));
  for (const t of stored) {
    const source = t.source as JournalSource;
    const base: ReflectionTemplate = bySource.get(source) || { source };
    bySource.set(source, { ...base, ...t, source, label: t.label || base.label });
  }
  return [...bySource.values()];
}

// ─── Yevmiye Fişi ───────────────────────────────────────────────────────────

export interface JournalLine {
  id: string;
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  description?: string;
  /** Kaynak satır kimliği (fatura, gider, hareket id) — izlenebilirlik. */
  ref?: string;
}

export interface JournalEntry {
  id: string;
  tenantId: string;
  /** Tek yazım anahtarı: kaynağın türü + kimliği. */
  sourceKey: string;
  source: JournalSource;
  documentNo: string;
  documentId: string;
  date: string;
  description: string;
  lines: JournalLine[];
  createdBy?: string;
  /** Eksik/eski belge alanı yüzünden dengeleyici satır kullanıldı mı? */
  approximate?: boolean;
}

export interface SkippedRecord {
  source: string;
  documentNo: string;
  reason: string;
}

export interface LedgerResult {
  entries: JournalEntry[];
  skipped: SkippedRecord[];
}

// ─── Yardımcılar ────────────────────────────────────────────────────────────

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

function ln(code: string, name: string, debit: number, credit: number, ref?: string, description?: string): JournalLine {
  return { id: '', accountCode: code, accountName: name, debit: round2(debit), credit: round2(credit), ref, description };
}

function entryId(sourceKey: string) {
  return `je-${sourceKey.replace(/[^a-zA-Z0-9:_-]/g, '_')}`;
}

function isOwned(r: { tenantId?: string; companyId?: string }, tenantId: string): boolean {
  const t = r.tenantId || r.companyId;
  return t ? t === tenantId : tenantId === 'tnt-isbey';
}

/** Fişin borç/alacak toplamı; denge yoksa dengeleyici satır üretir. */
function closingLine(template: ReflectionTemplate, debitTotal: number, creditTotal: number, ref?: string): { lines: JournalLine[]; approximate: boolean } {
  const diff = round2(debitTotal - creditTotal);
  if (Math.abs(diff) < 0.005) return { lines: [], approximate: false };
  if (diff > 0) return { lines: [ln(template.credit || '320.01', '', 0, diff, ref, 'Dengeleme (eksik belge alanı)')], approximate: true };
  return { lines: [ln(template.debit || '120.01', '', -diff, 0, ref, 'Dengeleme (eksik belge alanı)')], approximate: true };
}

// ─── Fatura → Fiş ───────────────────────────────────────────────────────────

/**
 * Fatura → yevmiye fişi.
 *
 *  ── Satış faturası ──
 *   120 Alıcılar           BD  grandTotal
 *   600 Yurtiçi Satışlar       AL  subTotal
 *   391 Hesaplanan KDV         AL  totalVat − totalWithholding
 *   (grandTotal = subTotal + totalVat − totalWithholding — mevcut hesap)
 *
 *  ── Satış iadesi (tip PURCHASE + kategori IADE — İŞBEY dönüşüm kuralı) ──
 *   610 Satıştan İadeler   BD  subTotal
 *   391 Hesaplanan KDV     BD  totalVat − totalWithholding
 *   120 Alıcılar               AL  grandTotal
 *
 *  ── Alış faturası ──
 *   153 Ticari Mallar      BD  subTotal
 *   191 İndirilecek KDV    BD  totalVat
 *   320 Satıcılar              AL  grandTotal
 *   360 Ödenecek Vergi         AL  totalWithholding  (alıcı sorumlu sıfatıyla)
 *
 *  ── Alış iadesi (tip SALES + kategori IADE) ──
 *   320 Satıcılar          BD  grandTotal
 *   153 Ticari Mallar          AL  subTotal
 *   191 İndirilecek KDV        AL  totalVat − totalWithholding
 */
function invoiceJournal(inv: Invoice, templates: Map<JournalSource, ReflectionTemplate>, accountName: (c: string) => string): JournalEntry | SkippedRecord {
  const docNo = inv.invoiceNo || inv.id;
  if (inv.status === 'CANCELLED' || inv.isDeleted) return { source: 'INVOICE', documentNo: docNo, reason: 'İptal / silinmiş fatura' };
  if (inv.type === 'PROFORMA' || inv.type === 'WAYBILL') return { source: 'INVOICE', documentNo: docNo, reason: `${inv.type} belgesi muhasebeleşmez` };
  const grand = round2(inv.grandTotal);
  if (!Number.isFinite(grand) || grand < 0) return { source: 'INVOICE', documentNo: docNo, reason: 'Geçersiz fatura toplamı' };

  const typedAsSale = inv.type === 'SALES' || inv.type === 'RETAIL_POS';
  const isReturn = inv.invoiceCategory === 'IADE';
  // İŞBEY kuralı: iade faturası tipi TERS çevrilerek kesilir (satış iadesi → PURCHASE).
  const isSalesReturn = isReturn && !typedAsSale;
  const source: JournalSource = isReturn ? (isSalesReturn ? 'SALES_RETURN' : 'PURCHASE_RETURN') : (typedAsSale ? 'SALES_INVOICE' : 'PURCHASE_INVOICE');
  const tpl = templates.get(source)!;

  const sub = round2(inv.subTotal ?? (grand - (inv.totalVat || 0)));
  const vat = round2(inv.totalVat ?? 0);
  const withholding = round2(inv.totalWithholding ?? 0);

  const lines: JournalLine[] = [];
  let debit = 0, credit = 0;
  const add = (code: string, d: number, c: number, desc: string) => {
    if (d <= 0 && c <= 0) return;
    lines.push(ln(code, accountName(code), d, c, inv.id, desc));
    debit += d; credit += c;
  };

  if (isReturn) {
    if (isSalesReturn) {
      add(tpl.debit || '610.01', sub, 0, `${docNo} satış iadesi`);
      add(tpl.vatCredit || '391.01', vat - withholding, 0, 'İade edilen hesaplanan KDV');
      add(tpl.credit || '120.01', 0, grand, 'Alıcıya iade borcu');
    } else {
      add(tpl.debit || '320.01', grand, 0, `${docNo} alış iadesi — tedarikçiden alacak`);
      add(tpl.credit || '153.01', 0, sub, 'Ticari mal iadesi');
      add(tpl.vatDebit || '191.01', 0, vat - withholding, 'İade edilen indirilecek KDV');
    }
  } else if (typedAsSale) {
    add(tpl.debit || '120.01', grand, 0, `${docNo} satış faturası — alıcı borcu`);
    add(tpl.credit || '600.01', 0, sub, 'Yurtiçi satışlar geliri');
    add(tpl.vatCredit || '391.01', 0, vat - withholding, withholding > 0 ? 'Hesaplanan KDV (tevkifat düşülmüş)' : 'Hesaplanan KDV');
  } else {
    add(tpl.debit || '153.01', sub, 0, 'Ticari mal alışı');
    add(tpl.vatDebit || '191.01', vat, 0, 'İndirilecek KDV');
    add(tpl.credit || '320.01', 0, grand, 'Tedarikçiye borç');
    add('360.01', 0, withholding, 'Ödenecek vergi — tevkifat');
  }

  const close = closingLine(tpl, debit, credit, inv.id);
  lines.push(...close.lines);
  return {
    id: entryId(`INV:${inv.id}`), tenantId: inv.tenantId || 'tnt-isbey', sourceKey: `INV:${inv.id}`, source,
    documentNo: docNo, documentId: inv.id, date: inv.date || (inv.createdAt || '').slice(0, 10),
    description: `${docNo} · ${inv.customerTitle || ''}`.trim(), lines, createdBy: inv.userId,
    approximate: close.approximate || undefined,
  };
}

// ─── Gider → Fiş ────────────────────────────────────────────────────────────

function expenseJournal(exp: Expense, tpl: ReflectionTemplate, accountName: (c: string) => string): JournalEntry | SkippedRecord {
  const docNo = exp.documentNo || exp.id;
  if ((exp as { deletedAt?: string }).deletedAt) return { source: 'EXPENSE', documentNo: docNo, reason: 'Silinmiş gider' };
  const total = round2(exp.totalAmount);
  const net = round2(exp.amount);
  const vat = round2(exp.vatAmount);
  if (!Number.isFinite(total) || total <= 0) return { source: 'EXPENSE', documentNo: docNo, reason: 'Geçersiz gider tutarı' };
  const payCode = exp.paymentMethod === 'BANK' ? '102.01' : exp.paymentMethod === 'CASH' ? '100.01' : '320.01';
  const lines: JournalLine[] = [];
  let debit = 0, credit = 0;
  if (net > 0) { lines.push(ln(tpl.debit || '770.01', accountName(tpl.debit || '770.01'), net, 0, exp.id, `${exp.title} — gider`)); debit += net; }
  if (vat > 0) { lines.push(ln(tpl.vatDebit || '191.01', accountName(tpl.vatDebit || '191.01'), vat, 0, exp.id, 'İndirilecek KDV')); debit += vat; }
  lines.push(ln(payCode, accountName(payCode), 0, total, exp.id, `${exp.title} — ödeme`)); credit += total;
  const close = closingLine({ ...tpl, credit: payCode }, debit, credit, exp.id);
  lines.push(...close.lines);
  return {
    id: entryId(`EXP:${exp.id}`), tenantId: exp.tenantId || 'tnt-isbey', sourceKey: `EXP:${exp.id}`, source: 'EXPENSE',
    documentNo: docNo, documentId: exp.id, date: exp.date || (exp.createdAt || '').slice(0, 10),
    description: `${docNo} · ${exp.title}`, lines, createdBy: exp.userId, approximate: close.approximate || undefined,
  };
}

// ─── Kasa / Banka hareketi → Fiş ────────────────────────────────────────────

const CASH_OUT_TYPES = new Set(['PAYMENT', 'EXPENSE', 'TRANSFER_TO_BANK', 'TRANSFER_OUT', 'EMPLOYEE_SALARY', 'EMPLOYEE_ADVANCE', 'GİDER ÖDEMESİ', 'GİDER_ÖDEMESİ']);
const BANK_OUT_TYPES = new Set(['PAYMENT', 'EXPENSE', 'TRANSFER_TO_CASH', 'TRANSFER_OUT', 'HAVALE_EFT_OUT', 'GİDER ÖDEMESİ', 'GİDER_ÖDEMESİ', 'BANK_FEE']);
/** Belge fişinde zaten karşılanan hareket türleri (çift sayım önlenir). */
const SECONDARY_TYPES = new Set(['CHECK_COLLECTION', 'CHECK_PAYMENT']);

function partyOf(tx: { customerId?: string; customerTitle?: string }, customers: Map<string, Customer>): { code: string; name: string } {
  const c = tx.customerId ? customers.get(tx.customerId) : undefined;
  const isSupplier = c?.type === 'SUPPLIER';
  return isSupplier
    ? { code: '320.01', name: c?.title || tx.customerTitle || 'Tedarikçi' }
    : { code: '120.01', name: c?.title || tx.customerTitle || 'Müşteri' };
}

function cashBankJournal(
  tx: CashTransaction | BankTransaction,
  kind: 'CASH' | 'BANK',
  customers: Map<string, Customer>,
  accountName: (c: string) => string,
): JournalEntry | SkippedRecord {
  const docNo = tx.documentNo || tx.id;
  const src = kind;
  if ((tx as { isCancelled?: boolean }).isCancelled) return { source: src, documentNo: docNo, reason: 'İptal hareket' };
  const amount = round2(tx.amount);
  if (!Number.isFinite(amount) || amount <= 0) return { source: src, documentNo: docNo, reason: 'Geçersiz tutar' };
  const type = String(tx.type);
  if (SECONDARY_TYPES.has(type)) return { source: src, documentNo: docNo, reason: 'Çek/senet fişinde karşılanıyor (ikincil hareket)' };

  const ownCode = kind === 'CASH' ? '100.01' : '102.01';
  const isOut = tx.direction ? tx.direction === 'OUT' : (kind === 'CASH' ? CASH_OUT_TYPES.has(type) : BANK_OUT_TYPES.has(type));
  const date = tx.date || (tx.createdAt || '').slice(0, 10);

  let counterCode: string;
  let counterName: string;
  let source: JournalSource;
  if (type === 'TRANSFER_TO_BANK' || type === 'TRANSFER_FROM_BANK' || type === 'TRANSFER_FROM_CASH' || type === 'TRANSFER_TO_CASH') {
    counterCode = kind === 'CASH' ? '102.01' : '100.01'; counterName = 'Kasa ↔ Banka virman'; source = 'CASH_BANK_TRANSFER';
  } else if (type === 'TRANSFER_IN' || type === 'TRANSFER_OUT') {
    counterCode = ownCode; counterName = 'Hesaplar arası virman'; source = kind === 'CASH' ? 'CASH_TRANSFER' : 'BANK_TRANSFER';
  } else if (type === 'EMPLOYEE_SALARY' || type === 'EMPLOYEE_ADVANCE') {
    counterCode = type === 'EMPLOYEE_ADVANCE' ? '159.01' : '770.01'; counterName = 'Personel'; source = type === 'EMPLOYEE_ADVANCE' ? 'EMPLOYEE_ADVANCE' : 'EMPLOYEE_SALARY';
  } else if (type === 'EXPENSE' || type === 'GİDER ÖDEMESİ' || type === 'GİDER_ÖDEMESİ') {
    counterCode = '770.01'; counterName = 'Gider'; source = kind === 'CASH' ? 'CASH_PAYMENT' : 'BANK_PAYMENT';
  } else if (type === 'OPENING' || type === 'ADJUSTMENT') {
    counterCode = '500.01'; counterName = 'Açılış / düzeltme'; source = 'CUSTOMER_VOUCHER';
  } else if (type === 'INTEREST' || type === 'INCOME') {
    counterCode = '602.01'; counterName = 'Diğer gelirler'; source = kind === 'CASH' ? 'CASH_COLLECTION' : 'BANK_COLLECTION';
  } else if (tx.customerId) {
    const p = partyOf(tx, customers); counterCode = p.code; counterName = p.name;
    source = kind === 'CASH' ? (isOut ? 'CASH_PAYMENT' : 'CASH_COLLECTION') : (isOut ? 'BANK_PAYMENT' : 'BANK_COLLECTION');
  } else {
    counterCode = isOut ? '649.01' : '602.01'; counterName = isOut ? 'Diğer giderler' : 'Diğer gelirler';
    source = kind === 'CASH' ? (isOut ? 'CASH_PAYMENT' : 'CASH_COLLECTION') : (isOut ? 'BANK_PAYMENT' : 'BANK_COLLECTION');
  }

  const lines = isOut
    ? [ln(counterCode, accountName(counterCode) || counterName, amount, 0, tx.id, tx.description || docNo), ln(ownCode, accountName(ownCode), 0, amount, tx.id, tx.description || docNo)]
    : [ln(ownCode, accountName(ownCode), amount, 0, tx.id, tx.description || docNo), ln(counterCode, accountName(counterCode) || counterName, 0, amount, tx.id, tx.description || docNo)];

  return {
    id: entryId(`${kind}:${tx.id}`), tenantId: (tx as { tenantId?: string }).tenantId || 'tnt-isbey',
    sourceKey: `${kind}:${tx.id}`, source, documentNo: docNo, documentId: tx.id, date,
    description: tx.description || docNo, lines, createdBy: tx.userId,
  };
}

// ─── Çek / Senet → Fiş ──────────────────────────────────────────────────────

function checkJournal(chk: CheckNote, customers: Map<string, Customer>, accountName: (c: string) => string): JournalEntry | SkippedRecord {
  const amount = round2(chk.amount);
  if (!Number.isFinite(amount) || amount <= 0) return { source: 'CHECK', documentNo: chk.documentNo, reason: 'Geçersiz çek/senet tutarı' };
  const incoming = chk.type.startsWith('INCOMING');
  const isNote = chk.type.includes('PROMISSORY');
  const receivableCode = isNote ? '121.01' : '131.01';
  const payableCode = isNote ? '321.01' : '331.01';
  const partyCode = incoming ? '120.01' : '320.01';
  const mk = (source: JournalSource, lines: JournalLine[], date: string, suffix: string, desc: string): JournalEntry => ({
    id: entryId(`CHK:${chk.id}${suffix}`), tenantId: chk.tenantId || 'tnt-isbey', sourceKey: `CHK:${chk.id}${suffix}`, source,
    documentNo: chk.documentNo, documentId: chk.id, date, description: `${chk.documentNo} · ${desc}`, lines, createdBy: chk.userId,
  });
  const L = (code: string, d: number, c: number, desc: string) => ln(code, accountName(code), d, c, chk.id, desc);

  if (chk.status === 'CANCELLED') return { source: 'CHECK', documentNo: chk.documentNo, reason: 'İptal edilmiş çek/senet' };
  if (chk.status === 'IN_PORTFOLIO') {
    if (incoming) return mk('CHECK_RECEIVED', [L(receivableCode, amount, 0, 'Alınan çek/senet'), L(partyCode, 0, amount, 'Cari alacak kapanışı')], chk.issueDate || (chk.createdAt || '').slice(0, 10), '', chk.customerTitle ? `${chk.customerTitle} alınan çek/senet` : 'alınan çek/senet');
    return mk('CHECK_ISSUED', [L(partyCode, amount, 0, 'Tedarikçiye çek/senet verildi'), L(payableCode, 0, amount, 'Verilen çek/senet')], chk.issueDate || (chk.createdAt || '').slice(0, 10), '', chk.customerTitle ? `${chk.customerTitle} verilen çek/senet` : 'verilen çek/senet');
  }
  const closeDate = chk.statusChangeDate || chk.issueDate;
  if (chk.status === 'COLLECTED' && incoming) {
    return mk('CHECK_COLLECTED', [L('102.01', amount, 0, 'Çek/senet tahsilatı'), L(receivableCode, 0, amount, 'Portföydeki çek/senet kapandı')], closeDate, ':CLOSED', 'çek/senet tahsilatı');
  }
  if (chk.status === 'PAID' && !incoming) {
    return mk('CHECK_PAID', [L(payableCode, amount, 0, 'Verilen çek/senet ödendi'), L('102.01', 0, amount, 'Banka ödemesi')], closeDate, ':CLOSED', 'çek/senet ödemesi');
  }
  if (chk.status === 'ENDORSED') {
    return incoming
      ? mk('CHECK_RECEIVED', [L('320.01', amount, 0, 'Çek ciro edildi'), L(receivableCode, 0, amount, 'Portföy çıkışı')], closeDate, ':ENDORSED', 'çek ciro (alınan)')
      : mk('CHECK_ISSUED', [L(payableCode, amount, 0, 'Çek ciro edildi'), L(receivableCode, 0, amount, 'Portföy çıkışı')], closeDate, ':ENDORSED', 'çek ciro (verilen)');
  }
  if (chk.status === 'BOUNCED') {
    return mk('CHECK_RECEIVED', [L(partyCode, amount, 0, 'Karşılıksız çek — cariye geri borç'), L(receivableCode, 0, amount, 'Portföyden düşüş')], closeDate, ':BOUNCED', 'karşılıksız çek');
  }
  return { source: 'CHECK', documentNo: chk.documentNo, reason: `Desteklenmeyen çek/senet durumu: ${chk.status}` };
}

// ─── Cari fiş (voucher) → Fiş ────────────────────────────────────────────────

function voucherJournal(tx: CurrentTransaction, accountName: (c: string) => string): JournalEntry | SkippedRecord {
  const docNo = tx.documentNo;
  const kind = tx.documentType || '';
  if (!['DEBIT_VOUCHER', 'CREDIT_VOUCHER', 'TRANSFER', 'OPENING_BALANCE', 'CARRY_FORWARD'].includes(kind)) {
    return { source: 'CUSTOMER_VOUCHER', documentNo: docNo, reason: `Cari hareket fişi değil (${kind || 'tür yok'})` };
  }
  const debit = round2(tx.debit || 0);
  const credit = round2(tx.credit || 0);
  const amount = debit > 0 ? debit : credit;
  if (amount <= 0) return { source: 'CUSTOMER_VOUCHER', documentNo: docNo, reason: 'Tutarsız cari fiş (sıfır tutar)' };
  const L = (code: string, d: number, c: number, desc: string) => ln(code, accountName(code), d, c, tx.id, desc);
  let lines: JournalLine[];
  if (kind === 'DEBIT_VOUCHER') lines = [L('120.01', amount, 0, tx.description || 'Borç dekontu'), L('649.01', 0, amount, 'Borç dekontu karşılığı')];
  else if (kind === 'CREDIT_VOUCHER') lines = [L('602.01', amount, 0, 'Alacak dekontu karşılığı'), L('120.01', 0, amount, tx.description || 'Alacak dekontu')];
  else if (kind === 'TRANSFER') lines = [L('120.01', amount, 0, `${tx.customerTitle} cari virman`), L('120.01', 0, amount, `${tx.customerTitle} cari virman`)];
  else if (debit > 0) lines = [L('120.01', amount, 0, `Açılış borcu — ${tx.customerTitle}`), L('500.01', 0, amount, 'Açılış karşılığı')];
  else lines = [L('500.01', amount, 0, 'Açılış karşılığı'), L('120.01', 0, amount, `Açılış alacağı — ${tx.customerTitle}`)];
  return {
    id: entryId(`VCH:${tx.id}`), tenantId: tx.tenantId || 'tnt-isbey', sourceKey: `VCH:${tx.id}`, source: 'CUSTOMER_VOUCHER',
    documentNo: docNo, documentId: tx.id, date: tx.date, description: tx.description || docNo, lines, createdBy: tx.userId,
  };
}

// ─── Türetim (derivation) ───────────────────────────────────────────────────

type LedgerDb = Pick<DatabaseState,
  'invoices' | 'expenses' | 'cashTransactions' | 'bankTransactions' | 'checksNotes' | 'customers' | 'currentTransactions'
  | 'accountingTemplates' | 'accountingAccounts'> & {
  cashRegisters?: DatabaseState['cashRegisters'];
  bankAccounts?: DatabaseState['bankAccounts'];
};

/**
 * Tenanta ait operasyonel kayıtlardan yevmiye fişlerini TÜRETİR.
 * `entries` her çağrıda taze türetilir (bayat bayrak yok).
 */
export function deriveJournal(db: LedgerDb, tenantId: string, includeSkipped?: (month: string) => boolean): LedgerResult {
  const ownedAccounts = (db.accountingAccounts || []).filter(a => {
    const owner = (a as ChartAccount & { tenantId?: string }).tenantId;
    return !owner || owner === tenantId;
  });
  const accounts = ownedAccounts.length ? ownedAccounts : DEFAULT_CHART;
  const map = chartMap(accounts);
  const accountName = (code: string) => map.get(code)?.name || code;
  const templates = new Map(templatesOf(db, tenantId).map(t => [t.source, t]));
  const customers = new Map<string, Customer>((db.customers || []).map(c => [c.id, c]));
  const entries: JournalEntry[] = [];
  const skipped: SkippedRecord[] = [];
  const seen = new Set<string>();

  const add = (result: JournalEntry | SkippedRecord, sourceDate?: string) => {
    // Erken elenen belgelerde fiş tarihi henüz üretilmemiş olabilir.
    const date = 'reason' in result ? sourceDate : result.date;
    const skip = (item: SkippedRecord) => {
      if (!includeSkipped || includeSkipped((date || '').slice(0, 7))) skipped.push(item);
    };
    if ('reason' in result) { skip(result); return; }
    if (seen.has(result.sourceKey)) { skip({ source: 'DUPLICATE', documentNo: result.documentNo, reason: `Mükerrer kaynak: ${result.sourceKey}` }); return; }
    const d = round2(result.lines.reduce((s, l) => s + l.debit, 0));
    const c = round2(result.lines.reduce((s, l) => s + l.credit, 0));
    if (Math.abs(d - c) >= 0.01) { skip({ source: 'UNBALANCED', documentNo: result.documentNo, reason: `Fiş dengesiz (borç ${d} ≠ alacak ${c})` }); return; }
    const cleanLines = result.lines.filter(l => l.debit > 0 || l.credit > 0).map((l, idx) => ({ ...l, id: `${result.id}:L${idx + 1}`, accountName: l.accountName || accountName(l.accountCode) }));
    if (cleanLines.length < 2) { skip({ source: 'EMPTY', documentNo: result.documentNo, reason: 'Fiş en az iki satır olmalı' }); return; }
    seen.add(result.sourceKey);
    entries.push({ ...result, lines: cleanLines });
  };

  // 1) Faturalar
  for (const inv of db.invoices || []) {
    if (!isOwned(inv, tenantId)) continue;
    add(invoiceJournal(inv, templates, accountName), inv.date || inv.createdAt);
  }

  // 2) Giderler — gider fişinin kasa/banka karşılığı (aynı documentNo'lu EXPENSE hareketi) ikincildir.
  const expenseDocs = new Set<string>();
  for (const exp of db.expenses || []) {
    if (exp.recurrence || !isOwned(exp, tenantId)) continue;
    if (exp.documentNo) expenseDocs.add(exp.documentNo);
    add(expenseJournal(exp, templates.get('EXPENSE')!, accountName), exp.date || exp.createdAt);
  }

  // 3) Kasa hareketleri
  const cashRegIds = new Set((db.cashRegisters || []).filter(r => isOwned(r, tenantId)).map(r => r.id));
  for (const tx of db.cashTransactions || []) {
    if (!isOwned(tx, tenantId) && !cashRegIds.has(tx.cashRegisterId)) continue;
    if (String(tx.type) === 'EXPENSE' && tx.documentNo && expenseDocs.has(tx.documentNo)) continue; // gider fişinde karşılandı
    add(cashBankJournal(tx, 'CASH', customers, accountName), tx.date || tx.createdAt);
  }

  // 4) Banka hareketleri
  const bankIds = new Set((db.bankAccounts || []).filter(a => isOwned(a, tenantId)).map(a => a.id));
  for (const tx of db.bankTransactions || []) {
    if (!isOwned(tx, tenantId) && !bankIds.has(tx.bankAccountId)) continue;
    if (String(tx.type) === 'EXPENSE' && tx.documentNo && expenseDocs.has(tx.documentNo)) continue;
    add(cashBankJournal(tx, 'BANK', customers, accountName), tx.date || tx.createdAt);
  }

  // 5) Çek / senetler
  for (const chk of db.checksNotes || []) {
    if (!isOwned(chk, tenantId)) continue;
    add(checkJournal(chk, customers, accountName), chk.statusChangeDate || chk.issueDate || chk.createdAt);
  }

  // 6) Cari fişler (yalnız defter dışı özel fiş türleri)
  for (const tx of db.currentTransactions || []) {
    if (!isOwned(tx, tenantId)) continue;
    if (!['DEBIT_VOUCHER', 'CREDIT_VOUCHER', 'TRANSFER', 'OPENING_BALANCE', 'CARRY_FORWARD'].includes(tx.documentType || '')) continue;
    add(voucherJournal(tx, accountName), tx.date);
  }

  entries.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id.localeCompare(b.id)));
  return { entries, skipped };
}

// ─── Raporlar: Mizan / Kebir / Yevmiye / Bilanço / Gelir Tablosu ────────────

export interface TrialBalanceRow {
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  balanceDebit: number;
  balanceCredit: number;
}

export interface TrialBalance {
  rows: TrialBalanceRow[];
  totalDebit: number;
  totalCredit: number;
  totalBalanceDebit: number;
  totalBalanceCredit: number;
  /** Borç toplamı = alacak toplamı ve borç bakiye = alacak bakiye (kuruş). */
  balanced: boolean;
}

export function trialBalance(entries: JournalEntry[], accounts?: ChartAccount[], from?: string, to?: string): TrialBalance {
  const map = chartMap(accounts?.length ? accounts : DEFAULT_CHART);
  const sums = new Map<string, { debit: number; credit: number }>();
  for (const e of entries) {
    if (from && e.date < from) continue;
    if (to && e.date > to) continue;
    for (const l of e.lines) {
      const cur = sums.get(l.accountCode) || { debit: 0, credit: 0 };
      cur.debit += l.debit; cur.credit += l.credit;
      sums.set(l.accountCode, cur);
    }
  }
  const rows: TrialBalanceRow[] = [...sums.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([code, s]) => {
    const debit = round2(s.debit), credit = round2(s.credit);
    const net = round2(debit - credit);
    return { accountCode: code, accountName: map.get(code)?.name || code, debit, credit, balanceDebit: net > 0 ? net : 0, balanceCredit: net < 0 ? -net : 0 };
  });
  const totalDebit = round2(rows.reduce((s, r) => s + r.debit, 0));
  const totalCredit = round2(rows.reduce((s, r) => s + r.credit, 0));
  const totalBalanceDebit = round2(rows.reduce((s, r) => s + r.balanceDebit, 0));
  const totalBalanceCredit = round2(rows.reduce((s, r) => s + r.balanceCredit, 0));
  return { rows, totalDebit, totalCredit, totalBalanceDebit, totalBalanceCredit, balanced: Math.abs(totalDebit - totalCredit) < 0.01 && Math.abs(totalBalanceDebit - totalBalanceCredit) < 0.01 };
}

export interface LedgerAccount {
  accountCode: string;
  accountName: string;
  openingDebit: number;
  openingCredit: number;
  closingDebit: number;
  closingCredit: number;
  movements: Array<{ date: string; entryId: string; documentNo: string; description: string; debit: number; credit: number; balance: number }>;
}

export function generalLedger(entries: JournalEntry[], accountCode: string, accounts?: ChartAccount[], from?: string, to?: string): LedgerAccount {
  const map = chartMap(accounts?.length ? accounts : DEFAULT_CHART);
  let opening = 0, closing = 0;
  const movements: LedgerAccount['movements'] = [];
  for (const e of entries) {
    if (to && e.date > to) continue;
    for (const l of e.lines) {
      if (l.accountCode !== accountCode) continue;
      if (from && e.date < from) { opening += l.debit - l.credit; continue; }
      closing += l.debit - l.credit;
      movements.push({ date: e.date, entryId: e.id, documentNo: e.documentNo, description: l.description || e.description, debit: l.debit, credit: l.credit, balance: round2(opening + closing) });
    }
  }
  return {
    accountCode, accountName: map.get(accountCode)?.name || accountCode,
    openingDebit: opening > 0 ? round2(opening) : 0, openingCredit: opening < 0 ? round2(-opening) : 0,
    closingDebit: closing > 0 ? round2(closing) : 0, closingCredit: closing < 0 ? round2(-closing) : 0, movements,
  };
}

export interface IncomeStatement {
  revenue: number;
  returnsAndDiscounts: number;
  netRevenue: number;
  costOfSales: number;
  grossProfit: number;
  operatingExpenses: number;
  otherIncome: number;
  financialExpenses: number;
  netProfit: number;
  rows: Array<{ code: string; name: string; amount: number }>;
}

const REVENUE_CODES = new Set(['600.01', '601.01', '602.01']);
const RETURNS_CODES = new Set(['610.01', '611.01']);
const COGS_CODES = new Set(['621.01']);
const OPEX_CODES = new Set(['632.01', '649.01', '770.01']);
const FIN_CODES = new Set(['656.01', '660.01', '780.01']);

export function incomeStatement(entries: JournalEntry[], from?: string, to?: string): IncomeStatement {
  const tb = trialBalance(entries, undefined, from, to);
  const rows: IncomeStatement['rows'] = [];
  let revenue = 0, returnsAndDiscounts = 0, costOfSales = 0, operatingExpenses = 0, financialExpenses = 0;
  for (const r of tb.rows) {
    const creditNet = round2(r.balanceCredit - r.balanceDebit); // gelir: alacak normal
    if (REVENUE_CODES.has(r.accountCode)) { revenue += creditNet; rows.push({ code: r.accountCode, name: r.accountName, amount: round2(creditNet) }); }
    else if (RETURNS_CODES.has(r.accountCode)) { returnsAndDiscounts += -creditNet; rows.push({ code: r.accountCode, name: r.accountName, amount: round2(-creditNet) }); }
    else if (COGS_CODES.has(r.accountCode)) { costOfSales += -creditNet; rows.push({ code: r.accountCode, name: r.accountName, amount: round2(-creditNet) }); }
    else if (OPEX_CODES.has(r.accountCode)) { operatingExpenses += -creditNet; rows.push({ code: r.accountCode, name: r.accountName, amount: round2(-creditNet) }); }
    else if (FIN_CODES.has(r.accountCode)) { financialExpenses += -creditNet; rows.push({ code: r.accountCode, name: r.accountName, amount: round2(-creditNet) }); }
  }
  const netRevenue = round2(revenue - returnsAndDiscounts);
  const grossProfit = round2(netRevenue - costOfSales);
  const netProfit = round2(grossProfit - operatingExpenses - financialExpenses);
  return { revenue: round2(revenue), returnsAndDiscounts: round2(returnsAndDiscounts), netRevenue, costOfSales: round2(costOfSales), grossProfit, operatingExpenses: round2(operatingExpenses), otherIncome: 0, financialExpenses: round2(financialExpenses), netProfit, rows };
}

export interface BalanceSheet {
  assets: { current: number; fixed: number; total: number; rows: Array<{ code: string; name: string; amount: number }> };
  liabilities: { shortTerm: number; longTerm: number; equity: number; total: number; rows: Array<{ code: string; name: string; amount: number }> };
  /** Aktif toplamı − (Pasif + Özkaynak) → 0 olmalı (dönem net kârı özkaynağa eklenir). */
  difference: number;
  balanced: boolean;
}

export function balanceSheet(entries: JournalEntry[], accounts?: ChartAccount[], from?: string, to?: string): BalanceSheet {
  const map = chartMap(accounts?.length ? accounts : DEFAULT_CHART);
  const tb = trialBalance(entries, accounts, from, to);
  const assetsRows: BalanceSheet['assets']['rows'] = [];
  const liabRows: BalanceSheet['liabilities']['rows'] = [];
  let current = 0, fixed = 0, shortTerm = 0, longTerm = 0, equity = 0;
  for (const r of tb.rows) {
    const acct = map.get(r.accountCode);
    if (!acct) continue;
    const debitNet = round2(r.balanceDebit - r.balanceCredit); // borç normal → varlık
    if (acct.group === 'DONEN_VARLIK') { current += debitNet; assetsRows.push({ code: r.accountCode, name: r.accountName, amount: debitNet }); }
    else if (acct.group === 'DURAN_VARLIK') { fixed += debitNet; assetsRows.push({ code: r.accountCode, name: r.accountName, amount: debitNet }); }
    else if (acct.group === 'KISA_VADELI_YABANCI') { shortTerm += -debitNet; liabRows.push({ code: r.accountCode, name: r.accountName, amount: round2(-debitNet) }); }
    else if (acct.group === 'UZUN_VADELI_YABANCI') { longTerm += -debitNet; liabRows.push({ code: r.accountCode, name: r.accountName, amount: round2(-debitNet) }); }
    else if (acct.group === 'OZKAYNAK') { equity += -debitNet; liabRows.push({ code: r.accountCode, name: r.accountName, amount: round2(-debitNet) }); }
  }
  const inc = incomeStatement(entries, from, to);
  equity = round2(equity + inc.netProfit);
  liabRows.push({ code: 'NET.KAR', name: 'Dönem Net Kârı', amount: inc.netProfit });
  const totalAssets = round2(current + fixed);
  const totalLiab = round2(shortTerm + longTerm + equity);
  const diff = round2(totalAssets - totalLiab);
  return {
    assets: { current: round2(current), fixed: round2(fixed), total: totalAssets, rows: assetsRows },
    liabilities: { shortTerm: round2(shortTerm), longTerm: round2(longTerm), equity, total: totalLiab, rows: liabRows },
    difference: diff, balanced: Math.abs(diff) < 0.01,
  };
}

// ─── Kur Farkı (gerçekleşmiş) — Logo "Kur Farkı Borç/Alacak Dekontu" ────────

export interface RealizedFxInput {
  /** Döviz cinsinden asıl borç/alacak tutarı (ör. 1000 USD). */
  originalAmount: number;
  /** Fatura/borç doğduğu günkü kur (1 USD = X TRY). */
  invoiceRate: number;
  /** Tahsilat/ödeme günkü kur. */
  paymentRate: number;
  /** true = tahsilat (alacak kapanıyor), false = ödeme (borç kapanıyor). */
  isCollection: boolean;
  /** Kaç döviz birimi kapatıldı (kısmi tahsilat); boşsa tamamı. */
  settledAmount?: number;
}

export interface RealizedFxResult {
  settledAmount: number;
  /** Defterdeki TL karşılığı (fatura kuru ile). */
  bookAmount: number;
  /** Fiilen giren/çıkan TL (ödeme kuru ile). */
  actualAmount: number;
  /** Kur farkı (pozitif = kazanç, negatif = zarar). */
  difference: number;
  direction: 'GAIN' | 'LOSS' | 'NONE';
  journal: JournalEntry;
}

/**
 * Gerçekleşmiş kur farkı: dövizli bir alacağın/tahsilatın faturalandığı kur ile
 * tahsil/ödeme günü kuru arasındaki fark.
 *  - Tahsilat: Kasa/Banka (fiili TL) BD, 120 Alıcılar (defter TL) AL;
 *    fark > 0 → 602 Diğer Gelirler AL (kur kazancı), fark < 0 → 656 Kambiyo Zararları BD.
 *  - Ödeme: 320 Satıcılar (defter TL) BD, Kasa/Banka (fiili TL) AL;
 *    fark > 0 → 656 Kambiyo Zararları BD, fark < 0 → 602 Diğer Gelirler AL.
 */
export function realizedFxDifference(
  input: RealizedFxInput,
  opts: { tenantId: string; documentNo: string; date: string; sourceKey: string; cashOrBankCode?: string },
): RealizedFxResult {
  const { originalAmount, invoiceRate, paymentRate, isCollection } = input;
  const settled = Math.abs(input.settledAmount ?? originalAmount);
  const capped = Math.min(settled, Math.abs(originalAmount));
  const bookAmount = round2(capped * invoiceRate);
  const actualAmount = round2(capped * paymentRate);
  const difference = round2(actualAmount - bookAmount);
  const partyCode = isCollection ? '120.01' : '320.01';
  const cashCode = opts.cashOrBankCode || '100.01';
  const gain = isCollection ? difference > 0 : difference < 0;
  const lines: JournalLine[] = [];
  const nm = (code: string) => chartMap(DEFAULT_CHART).get(code)?.name || code;
  if (isCollection) {
    lines.push(ln(cashCode, nm(cashCode), actualAmount, 0, undefined, 'Tahsilat — fiili giriş'));
    lines.push(ln(partyCode, nm(partyCode), 0, bookAmount, undefined, 'Alıcılar — defter kapanışı'));
  } else {
    lines.push(ln(partyCode, nm(partyCode), bookAmount, 0, undefined, 'Satıcılar — defter kapanışı'));
    lines.push(ln(cashCode, nm(cashCode), 0, actualAmount, undefined, 'Ödeme — fiili çıkış'));
  }
  const absDiff = Math.abs(difference);
  if (absDiff >= 0.01) {
    if (gain) lines.push(ln('602.01', nm('602.01'), 0, absDiff, undefined, 'Kur farkı kazancı'));
    else lines.push(ln('656.01', nm('656.01'), absDiff, 0, undefined, 'Kur farkı zararı'));
  }
  const id = entryId(opts.sourceKey);
  return {
    settledAmount: capped, bookAmount, actualAmount, difference,
    direction: absDiff < 0.01 ? 'NONE' : gain ? 'GAIN' : 'LOSS',
    journal: {
      id, tenantId: opts.tenantId, sourceKey: opts.sourceKey, source: 'FX_DIFFERENCE', documentNo: opts.documentNo, documentId: opts.sourceKey,
      date: opts.date, description: `${opts.documentNo} kur farkı (${isCollection ? 'tahsilat' : 'ödeme'} ${capped} @ ${invoiceRate} → ${paymentRate})`,
      lines: lines.map((l, idx) => ({ ...l, id: `${id}:L${idx + 1}`, accountCode: l.accountCode, accountName: l.accountName })),
    },
  };
}

/** Dövizli bir fatura için kur farkı hesabı yapılabilir mi? */
export function isForeignCurrency(currency?: string): boolean {
  const c = (currency || 'TRY').toUpperCase();
  return c !== 'TRY' && c !== 'TL' && c !== '';
}
