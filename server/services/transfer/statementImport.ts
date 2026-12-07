/**
 * BANKA EKSTRESİ AKTARIMI — ÖNİZLEME, MUTABAKAT, ONAYLI YAZMA (2026-12-07)
 * ======================================================================
 * AKIŞ: dosya → kolon eşleme → satır ayrıştırma → İŞLEM TÜRÜ SINIFLANDIRMA →
 *       cari eşleme ÖNERİSİ → bakiye mutabakatı → ÖNİZLEME → onay → yazma.
 *
 * YAZMA YOLU (ikinci bir mali kayıt sistemi KURULMAZ):
 *  • Banka hareketi: `BankTransaction` — mevcut defter (bkz. `storage.recalculateBalances`).
 *  • Cari fişi: `recordCustomerVoucher` — bakiyeyi sürdüren YETKİLİ defter
 *    `currentTransactions`'a yazar. `FinancialTransactionService.createCollection`
 *    ise `accountTransactions`'a yazar; o defter cari bakiyeyi SÜRDÜRMEZ
 *    (bkz. `incomingInvoiceService.ts` §"YETKİLİ DEFTER" notu). Bu yüzden cari
 *    tarafı bilinçli olarak `recordCustomerVoucher` üzerinden kurulur.
 *
 * DÜRÜSTLÜK KURALLARI:
 *  • Kaynağın kanıtlamadığı tür (`belirsiz`) İNCELEME'ye düşer, sessizce yazılmaz.
 *  • Aynı hesapta aynı tarih/yön/tutar/açıklama zaten varsa satır `duplicate`
 *    sayılır; kullanıcı AÇIKÇA "yine de aktar" demedikçe yazılmaz.
 *  • Bakiye mutabakatı tutmazsa aktarım ENGELLENMEZ; fark kuruş bazında
 *    gösterilir ve onayla birlikte denetim kaydına yazılır.
 *  • Cari eşleme kesin kanıtla (IBAN / VKN / belge bağı) yapılır; ünvan
 *    benzerliği yalnız ÖNERİdir ve kullanıcı seçmeden yazılmaz.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { BankTransaction, BankTransactionType, DatabaseState } from '../../db/schema';
import { normalizeCurrency } from '../../../src/utils/financeCurrency';
import { isOwnedBy } from '../../security/tenantOwnership';
import {
  parseStatementRows, reconcileStatement,
  type RawStatementRow, type ReconciliationResult, type StatementColumnMap, type StatementTxnKind,
} from './bankStatement';
import { matchCustomer } from './matching';

// ── Girdi ──────────────────────────────────────────────────────────────────

/** Kolon eşlemesi: alan → sayfadaki kolon İNDEKSİ (0 tabanlı). */
export interface StatementImportColumnMap {
  date?: number;
  valueDate?: number;
  reference?: number;
  description?: number;
  amount?: number;
  debit?: number;
  credit?: number;
  balance?: number;
  currency?: number;
  counterpartyName?: number;
  counterpartyIban?: number;
}

export interface StatementImportInput {
  columns: string[];
  /** Satır hücreleri — `columns` ile hizalı. */
  rows: string[][];
  map: StatementImportColumnMap;
}

export interface StatementImportOptions {
  tenantId: string;
  bankAccountId: string;
  /** Devir/aktarım tarihi (ISO gün) — mükerrer iş anahtarının parçası. */
  transferDate: string;
  defaultCurrency: string;
  allowCustomerVouchers: boolean;
  /** Ekstre açılış bakiyesini hesaba yaz (yalnız hareketi olmayan hesapta). */
  writeOpeningBalance?: boolean;
}

/** Kullanıcı düzeltmesi: satır bazında cari seçimi / dahil et / çıkar. */
export interface StatementImportOverride {
  line: number;
  customerId?: string;
  /** Teklif edilen "mükerrer" satırı yine de yaz. */
  include?: boolean;
  /** Satırı aktarımdan çıkar. */
  skip?: boolean;
}

// ── Çıktı ──────────────────────────────────────────────────────────────────

export type StatementRowState = 'ready' | 'needs_review' | 'duplicate' | 'error';

export interface StatementImportPreviewRow {
  line: number;
  /** Satır idempotency anahtarı (iş içinde benzersiz). */
  key: string;
  /** Bu satır yazıldığında hesapta aynı hareketten bulunması gereken adet. */
  targetOccurrence?: number;
  date: string | null;
  description: string;
  reference: string | null;
  direction: 'IN' | 'OUT' | null;
  amountMinor: number | null;
  currency: string;
  kind: StatementTxnKind;
  kindConfidence: 'kesin' | 'öneri' | 'belirsiz';
  kindReason: string;
  /** Yazılacak banka hareketi türü (tür kanıtlanamadıysa null). */
  bankType: BankTransactionType | null;
  invoiceRefs: string[];
  canLinkCustomer: boolean;
  customerMatched: boolean;
  matchedCustomerId?: string;
  matchedCustomerCode?: string;
  matchedCustomerTitle?: string;
  /** Cari eşleme gerekçesi (kanıt hiyerarşisinden). */
  customerReason?: string;
  customerCandidates?: Array<{ id: string; code: string; title: string; reason: string }>;
  state: StatementRowState;
  messages: string[];
}

export interface StatementImportPreview {
  revision: string;
  rows: StatementImportPreviewRow[];
  counts: { ready: number; needsReview: number; duplicate: number; error: number };
  /** Para birimi bazında giriş/çıkış toplamları — TOPLANMAZ, ayrı gösterilir. */
  totalsByCurrency: Array<{ currency: string; inMinor: number; outMinor: number; count: number }>;
  /** Para birimi bazında bakiye mutabakatı (`açılış + giriş − çıkış = kapanış`). */
  reconciliation: ReconciliationResult[];
  /** Mutabakat dışı uyarılar (bakiye kolonu yok, ters sıra, işlem türü dağılımı). */
  warnings: string[];
  openingBalance: { minor: number | null; writable: boolean; reason: string };
  kindCounts: Record<string, number>;
}

// ── Sabitler ───────────────────────────────────────────────────────────────

/**
 * Cari fişi YAZILABİLECEK işlem türleri.
 *
 * Ücret/vergi/faiz/virman satırları bir carinin borcunu doğurmaz; kredi
 * kullanımı da cari değil banka ilişkisidir. Bu türlerde cari eşleşse bile
 * fiş yazılmaz — aksi hâlde cari bakiye yanlış hareket eder.
 */
const CARI_FISI_TURLERI = new Set<StatementTxnKind>(['TRANSFER_IN', 'TRANSFER_OUT', 'POS_COLLECTION', 'CHEQUE']);

const AZAMI_SATIR = 2000;
const AZAMI_KOLON = 150;
const AZAMI_HUCRE = 500;

/**
 * `StatementTxnKind` → `BankTransactionType`.
 * Şemadaki tür kümesi sınıflandırmadan DARDIR; eşleme bu yüzden açıkça yazılır
 * (uydurma tür üretilmez, şemada olmayan değer döndürülmez).
 *
 * ⚠️ `öneri` GÜVENİ: tür kanıtlanmamışsa (yalnız yön biliniyorsa) hareket
 * NÖTR transfer olarak yazılır. `HAVALE_EFT_IN` yazmak "bu bir havale/EFT"
 * iddiasıdır ve kanıt yoktur; örneğin faiz ödemesi yanlış sınıflanırdı.
 * Tutar/tarih/yön KANITLI olduğu için satır yine yazılır — yalnız tür iddiası
 * düşürülür.
 */
export function bankTypeFor(
  kind: StatementTxnKind,
  direction: 'IN' | 'OUT' | null,
  confidence: 'kesin' | 'öneri' | 'belirsiz' = 'kesin',
): BankTransactionType | null {
  if (confidence === 'öneri' && (kind === 'TRANSFER_IN' || kind === 'TRANSFER_OUT')) {
    return direction === 'OUT' ? 'TRANSFER_OUT' : 'TRANSFER_IN';
  }
  switch (kind) {
    case 'TRANSFER_IN': return 'HAVALE_EFT_IN';
    case 'TRANSFER_OUT': return 'HAVALE_EFT_OUT';
    case 'POS_COLLECTION': return 'POS_COLLECTION';
    case 'FEE': return 'BANK_FEE';
    case 'INTEREST_IN':
    case 'INTEREST_OUT': return 'INTEREST';
    case 'TAX': return 'EXPENSE';
    // Kredi kullanımı GELİR değildir: `INCOME` yazılsaydı raporlarda kâr gibi
    // görünürdü. Nötr transfer olarak yazılır.
    case 'LOAN_IN': return 'TRANSFER_IN';
    case 'LOAN_PAYMENT': return 'TRANSFER_OUT';
    case 'CHEQUE': return direction === 'OUT' ? 'CHECK_PAYMENT' : 'CHECK_COLLECTION';
    case 'INTERNAL_TRANSFER': return direction === 'OUT' ? 'TRANSFER_OUT' : 'TRANSFER_IN';
    // Tür kanıtlanmadı → banka hareketi YAZILMAZ (satır incelemeye düşer).
    case 'UNKNOWN': return null;
    default: return null;
  }
}

// ── Yardımcılar ────────────────────────────────────────────────────────────

const metinNormal = (value: string | null | undefined) =>
  String(value ?? '').toLocaleUpperCase('tr-TR').replace(/\s+/g, ' ').trim();

/**
 * Doğal anahtar: aynı hesapta aynı gün, aynı yön, aynı tutar ve aynı
 * referans/açıklama. Mükerrer tespitinin TEK ölçütüdür; tarih-saat veya
 * sıra numarası kullanılmaz (kaynak dosyada güvenilir değiller).
 */
export function statementNaturalKey(input: {
  date: string | null; direction: 'IN' | 'OUT' | null; amountMinor: number | null; label: string;
}): string {
  return [input.date ?? '', input.direction ?? '', input.amountMinor ?? '', metinNormal(input.label)].join('|');
}

export const bankTransactionStatementKey = (tx: BankTransaction) => statementNaturalKey({
  date: tx.date ?? null,
  direction: tx.direction ?? null,
  amountMinor: Math.round(Number(tx.amount || 0) * 100),
  label: tx.referenceNo?.trim() || tx.description || '',
});

export const statementRowKey = (line: Pick<StatementImportPreviewRow, 'date' | 'direction' | 'amountMinor' | 'reference' | 'description' | 'kind'>) => statementNaturalKey({
  date: line.date,
  direction: line.direction,
  amountMinor: line.amountMinor,
  label: line.reference || (line.description || `Ekstre aktarımı · ${line.kind}`).slice(0, 300),
});

/** Sütun indekslerini çakışmasız hücre anahtarlarına çevirir (`c0`, `c1`…). */
function toStatementMap(map: StatementImportColumnMap): StatementColumnMap {
  const cevir = (index: number | undefined) => {
    if (index === undefined || !Number.isInteger(index) || index < 0) return undefined;
    return `c${index}`;
  };
  return {
    date: cevir(map.date),
    valueDate: cevir(map.valueDate),
    reference: cevir(map.reference),
    description: cevir(map.description),
    amount: cevir(map.amount),
    debit: cevir(map.debit),
    credit: cevir(map.credit),
    balance: cevir(map.balance),
    currency: cevir(map.currency),
    counterpartyName: cevir(map.counterpartyName),
    counterpartyIban: cevir(map.counterpartyIban),
  };
}

/** Ham hücreleri (indeksli dizi) `RawStatementRow` sözlüğüne çevirir. */
function toRawRows(rows: readonly string[][]): RawStatementRow[] {
  return rows.map(cells => {
    const row: RawStatementRow = {};
    cells.forEach((value, index) => { row[`c${index}`] = value; });
    return row;
  });
}

export interface StatementInputError { code: string; message: string }

/**
 * Gövde doğrulaması — hatalı istek plana hiç girmez.
 *
 * ⚠️ Dönüş tipi ayrık birleşim DEĞİL, tek nesnedir: `tsconfig.server.json`
 * `strict:false` olduğu için `ok`/boolean ayırt edici daraltma yapılmıyor ve
 * `dogrulama.error` erişimi derlemede reddediliyordu. `error` alanının
 * varlığı açıkça kontrol edilir.
 */
export interface StatementValidation {
  input?: StatementImportInput;
  error?: StatementInputError;
}

export function validateStatementInput(value: unknown): StatementValidation {
  const body = value as Partial<StatementImportInput> | undefined;
  if (!body || !Array.isArray(body.columns) || !Array.isArray(body.rows)) {
    return { error: { code: 'INVALID_INPUT', message: 'Kolon başlıkları ve satırlar zorunludur.' } };
  }
  if (body.columns.length < 2 || body.columns.length > AZAMI_KOLON) {
    return { error: { code: 'INVALID_INPUT', message: `Ekstrede 2 ile ${AZAMI_KOLON} arasında kolon olmalıdır.` } };
  }
  if (!body.rows.length) {
    return { error: { code: 'INVALID_INPUT', message: 'Aktarılacak ekstre satırı bulunamadı.' } };
  }
  if (body.rows.length > AZAMI_SATIR) {
    return { error: { code: 'INVALID_INPUT', message: `Bir seferde en fazla ${AZAMI_SATIR} ekstre satırı aktarılabilir.` } };
  }
  const rows: string[][] = [];
  for (const [i, cells] of body.rows.entries()) {
    if (!Array.isArray(cells)) {
      return { error: { code: 'INVALID_INPUT', message: `${i + 1}. satır geçersiz.` } };
    }
    if (cells.length > AZAMI_KOLON) {
      return { error: { code: 'INVALID_INPUT', message: `${i + 1}. satırda çok fazla hücre var.` } };
    }
    rows.push(cells.map(cell => String(cell ?? '').slice(0, AZAMI_HUCRE)));
  }
  if (!body.map || typeof body.map !== 'object') {
    return { error: { code: 'INVALID_INPUT', message: 'Kolon eşlemesi zorunludur.' } };
  }
  return { input: { columns: body.columns.map(String), rows, map: body.map as StatementImportColumnMap } };
}

// ── Plan ───────────────────────────────────────────────────────────────────

/**
 * Ekstreyi işler ve YAZMADAN önizleme üretir.
 *
 * `revision`; satırlar + eşleme + hesap + devir tarihi + düzeltmelerin
 * hash'idir. Onay bu hash'e bağlanır: önizlemeden sonra veri değişirse
 * uygulama 409 döner (bkz. `importJob.approveJob`).
 */
export function planStatementImport(
  db: DatabaseState,
  input: StatementImportInput,
  options: StatementImportOptions,
  overrides: readonly StatementImportOverride[] = [],
): StatementImportPreview {
  const overrideByLine = new Map(overrides.map(o => [o.line, o]));
  const currency = normalizeCurrency(options.defaultCurrency);
  const parsed = parseStatementRows(toRawRows(input.rows), toStatementMap(input.map), currency);

  const hesap = db.bankAccounts.find(b => b.id === options.bankAccountId && isOwnedBy(b, options.tenantId));
  const hesapCurrency = normalizeCurrency(hesap?.currency || currency);

  // ── Mevcut hareketler: mükerrer ölçütü ──────────────────────────────────
  const mevcutSayac = new Map<string, number>();
  for (const tx of db.bankTransactions || []) {
    if (tx.bankAccountId !== options.bankAccountId || tx.isCancelled) continue;
    const key = bankTransactionStatementKey(tx);
    mevcutSayac.set(key, (mevcutSayac.get(key) || 0) + 1);
  }

  // Dosya içi tekrarlar: aynı anahtar dosyada kaç kez var?
  const dosyaSayac = new Map<string, number>();
  for (const line of parsed.lines) {
    if (line.error || normalizeCurrency(line.currency) !== hesapCurrency ||
        !bankTypeFor(line.kind, line.direction, line.kindConfidence)) continue;
    const key = statementRowKey(line);
    dosyaSayac.set(key, (dosyaSayac.get(key) || 0) + 1);
  }
  /** Anahtar başına bu dosyada YENİ sayılabilecek satır hakkı. */
  const yeniHak = new Map<string, number>();
  for (const [key, adet] of dosyaSayac) {
    yeniHak.set(key, Math.max(0, adet - (mevcutSayac.get(key) || 0)));
  }

  const onizleme: StatementImportPreviewRow[] = [];
  const acceptedOccurrences = new Map<string, number>();
  const paraToplam = new Map<string, { inMinor: number; outMinor: number; count: number }>();
  const kindSayac: Record<string, number> = {};
  const uyarilar: string[] = [];

  for (const line of parsed.lines) {
    const msgs: string[] = [];
    const ov = overrideByLine.get(line.line);
    const lineCurrency = normalizeCurrency(line.currency || currency);
    const bankType = bankTypeFor(line.kind, line.direction, line.kindConfidence);
    const key = statementRowKey(line);

    if (line.error) msgs.push(line.error);
    if (!line.date) msgs.push('İşlem tarihi okunamadı.');
    if (line.amountMinor === null || line.amountMinor <= 0) msgs.push('Tutar sıfırdan büyük olmalı.');
    if (line.direction === null) msgs.push('Giriş/çıkış yönü belirlenemedi.');
    if (hesap && lineCurrency !== hesapCurrency) {
      msgs.push(`Satır ${lineCurrency}, seçilen hesap ${hesapCurrency}. Farklı para birimi karıştırılmaz.`);
    }
    if (line.kind === 'UNKNOWN') msgs.push('İşlem türü için kanıt yok.');
    else if (line.kindConfidence === 'öneri') {
      msgs.push('Tür kanıtlanmadı; yalnız yön biliniyor. Nötr transfer olarak yazılır (havale/EFT iddiası YOK).');
    }

    // ── Mükerrer ──
    const hak = yeniHak.get(key) ?? 0;
    const mukerrer = hak <= 0 && (mevcutSayac.get(key) ?? 0) > 0;
    if (mukerrer) {
      msgs.push('Bu hareket aynı hesapta zaten kayıtlı (aynı tarih, yön, tutar ve açıklama).');
    } else {
      if ((dosyaSayac.get(key) || 0) > 1) {
        msgs.push(`Aynı hareket dosyada ${dosyaSayac.get(key)} kez geçiyor; bu satır yeni sayıldı.`);
      }
    }

    // ── Cari eşleme (yalnız ÖNERİ; kesin kanıt yoksa yazılmaz) ──
    const canMatchCustomer = options.allowCustomerVouchers && CARI_FISI_TURLERI.has(line.kind);
    const duzeltilmisCari = canMatchCustomer && ov?.customerId
      ? db.customers.find(c => c.id === ov.customerId && c.tenantId === options.tenantId &&
          !c.deletedAt && c.active !== false && c.status !== 'PASSIVE')
      : undefined;
    if (ov?.customerId && !duzeltilmisCari) msgs.push('Bu işlemde seçilen cariye fiş yazılamıyor.');
    const eslesme = duzeltilmisCari
      ? {
        matched: { customer: duzeltilmisCari, tier: 'SOURCE_ID' as const, reason: 'Kullanıcı seçimi' },
        ambiguous: [], tier: 'SOURCE_ID' as const, reason: 'Kullanıcı seçimi',
      }
      : canMatchCustomer ? matchCustomer(db, {
        tenantId: options.tenantId,
        iban: line.counterpartyIban,
        title: line.counterpartyName,
        documentNo: line.invoiceRefs[0] ?? line.reference,
      }) : undefined;
    const matched = eslesme?.matched?.customer;
    const aday = matched?.active !== false && matched?.status !== 'PASSIVE' ? matched : undefined;
    const currencyMismatch = !!aday && normalizeCurrency(aday.currency) !== lineCurrency;
    const cari = aday && !currencyMismatch ? aday : null;
    if (currencyMismatch) {
      msgs.push(`Cari para birimi ${normalizeCurrency(aday?.currency)}, ekstre satırı ${lineCurrency}. Bu cariye fiş yazılmaz.`);
    }
    const candidates = eslesme?.ambiguous.filter(({ customer }) =>
      customer.active !== false && customer.status !== 'PASSIVE' && normalizeCurrency(customer.currency) === lineCurrency);
    if (!cari && candidates?.length) {
      msgs.push(eslesme.reason);
    }

    let state: StatementRowState;
    if (ov?.skip) {
      state = 'duplicate';
      msgs.push('Kullanıcı bu satırı aktarımdan çıkardı.');
    } else if (line.error || !line.date || line.amountMinor === null || line.amountMinor <= 0 ||
      line.direction === null || bankType === null || (hesap && lineCurrency !== hesapCurrency)) {
      state = 'error';
    } else if (ov?.customerId && (!duzeltilmisCari || currencyMismatch)) {
      state = 'error';
    } else if (mukerrer && ov?.include !== true) {
      state = 'duplicate';
    } else if (candidates?.length && !cari) {
      state = 'needs_review';
    } else {
      state = 'ready';
    }

    let targetOccurrence: number | undefined;
    if (state === 'ready') {
      if (!mukerrer) yeniHak.set(key, hak - 1);
      targetOccurrence = (acceptedOccurrences.get(key) ?? mevcutSayac.get(key) ?? 0) + 1;
      acceptedOccurrences.set(key, targetOccurrence);
      const mevcut = paraToplam.get(lineCurrency) ?? { inMinor: 0, outMinor: 0, count: 0 };
      if (line.direction === 'IN') mevcut.inMinor += line.amountMinor!;
      else mevcut.outMinor += line.amountMinor!;
      mevcut.count += 1;
      paraToplam.set(lineCurrency, mevcut);
    }
    if (state !== 'duplicate') kindSayac[line.kind] = (kindSayac[line.kind] || 0) + 1;

    onizleme.push({
      line: line.line,
      key: `stm:${line.date ?? 'yok'}:${line.direction ?? '-'}:${line.amountMinor ?? 0}:${metinNormal(line.reference || line.description).slice(0, 60)}:${line.line}`,
      targetOccurrence,
      date: line.date,
      description: line.description,
      reference: line.reference,
      direction: line.direction,
      amountMinor: line.amountMinor,
      currency: lineCurrency,
      kind: line.kind,
      kindConfidence: line.kindConfidence,
      kindReason: line.kindReason,
      bankType,
      invoiceRefs: line.invoiceRefs,
      canLinkCustomer: canMatchCustomer,
      customerMatched: !!cari,
      matchedCustomerId: cari?.id,
      matchedCustomerCode: cari?.code,
      matchedCustomerTitle: cari?.title,
      customerReason: eslesme?.matched?.reason ?? eslesme?.reason,
      customerCandidates: cari ? undefined : candidates?.map(a => ({
        id: a.customer.id, code: a.customer.code, title: a.customer.title, reason: a.reason,
      })),
      state,
      messages: msgs,
    });
  }

  // ── Bakiye mutabakatı ───────────────────────────────────────────────────
  const reconciliation = parsed.currencies
    .map(cur => reconcileStatement(parsed.lines, cur))
    .sort((a, b) => a.currency.localeCompare(b.currency));
  for (const row of reconciliation) {
    if (row.differenceMinor !== null && row.differenceMinor !== 0) {
      uyarilar.push(
        `${row.currency}: açılış + giriş − çıkış ile kapanış arasında ${(row.differenceMinor / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} fark var. `
        + 'Aktarım engellenmez; fark denetim kaydına yazılır.',
      );
    }
    uyarilar.push(...row.warnings.map(w => `${row.currency}: ${w}`));
  }

  // ── Açılış bakiyesi ─────────────────────────────────────────────────────
  const hesapHareketi = (db.bankTransactions || []).filter(t => t.bankAccountId === options.bankAccountId && !t.isCancelled).length;
  const acilis = reconciliation.find(r => r.currency === hesapCurrency)?.openingMinor ?? null;
  let openingWritable = false;
  let openingReason = 'Ekstrede açılış bakiyesi bulunamadı.';
  if (!hesap) {
    openingReason = 'Banka hesabı seçilmedi.';
  } else if (acilis === null) {
    openingReason = 'Ekstrede bakiye kolonu yok; açılış bakiyesi hesaplanamadı.';
  } else if (hesapHareketi > 0) {
    openingReason = 'Hesapta kayıtlı hareket var; açılış bakiyesi ikinci kez yazılmaz (çift sayım).';
  } else {
    openingWritable = true;
    openingReason = 'Hesap boş; ekstre açılış bakiyesi yazılabilir.';
  }
  if (openingWritable && Number(hesap?.openingBalance || 0) !== 0) {
    uyarilar.push('Hesabın kayıtlı açılış bakiyesi dolu; ekstre açılışı yazılırsa kayıtlı değer kullanılmaz.');
  }

  const counts = {
    ready: onizleme.filter(r => r.state === 'ready').length,
    needsReview: onizleme.filter(r => r.state === 'needs_review').length,
    duplicate: onizleme.filter(r => r.state === 'duplicate').length,
    error: onizleme.filter(r => r.state === 'error').length,
  };

  /**
   * ⚠️ Eşleme anahtarları SIRALANIR. Aksi hâlde aynı eşleme farklı anahtar
   * sırasıyla gönderildiğinde (istemci alan sırası değişince) hash değişiyor ve
   * geçerli onay `REVISION_STALE` ile reddediliyordu — ölçüldü.
   */
  const canonicalMap = Object.fromEntries(
    Object.entries(input.map).filter(([, value]) => value !== undefined && value !== null)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  const canonicalOverrides = [...overrides]
    .sort((a, b) => a.line - b.line)
    .map(o => [o.line, o.customerId ?? '', o.include === true, o.skip === true]);

  const revision = createHash('sha256')
    .update(JSON.stringify({
      tenantId: options.tenantId,
      bankAccountId: options.bankAccountId,
      transferDate: options.transferDate,
      defaultCurrency: currency,
      writeOpeningBalance: options.writeOpeningBalance === true,
      rows: input.rows,
      map: canonicalMap,
      overrides: canonicalOverrides,
      plan: onizleme.map(r => [r.line, r.state, r.matchedCustomerId, r.amountMinor, r.bankType, r.targetOccurrence]),
      opening: [acilis, openingWritable],
      reconciliation,
    }))
    .digest('hex');

  return {
    revision,
    rows: onizleme,
    counts,
    totalsByCurrency: [...paraToplam]
      .map(([cur, v]) => ({ currency: cur, ...v }))
      .sort((a, b) => a.currency.localeCompare(b.currency)),
    reconciliation,
    warnings: uyarilar,
    openingBalance: { minor: acilis, writable: openingWritable, reason: openingReason },
    kindCounts: kindSayac,
  };
}

// ── Yazma yardımcıları (çağıran transaction içinde kullanır) ───────────────

/**
 * Banka hareketi kaydını üretir. Defter bakiyesini `recalculateBalances`
 * commit sırasında hareketlerden yeniden hesaplar; burada bakiye ELLE
 * değiştirilmez (tek doğruluk kaynağı hareketlerdir).
 */
export function buildBankTransaction(input: {
  tenantId: string;
  draft: DatabaseState;
  account: { id: string; accountName?: string; bankName?: string; currency?: string };
  line: StatementImportPreviewRow;
  documentNo: string;
  userId: string;
  username: string;
  description: string;
  customer?: { id: string; title: string };
}): BankTransaction {
  const { line, account } = input;
  return {
    id: `btx-${randomUUID()}`,
    tenantId: input.tenantId,
    companyId: input.tenantId,
    bankAccountId: account.id,
    bankAccountName: account.accountName || account.bankName || '',
    documentNo: input.documentNo,
    type: line.bankType!,
    direction: line.direction!,
    amount: (line.amountMinor ?? 0) / 100,
    currency: line.currency,
    date: line.date!,
    customerId: input.customer?.id,
    customerTitle: input.customer?.title,
    description: input.description.slice(0, 300),
    referenceNo: line.reference ?? undefined,
    userId: input.userId,
    createdBy: input.username,
    createdAt: new Date().toISOString(),
  };
}

/** Açılış bakiyesi hareketi — yalnız hareketi olmayan hesaba yazılır. */
export function buildOpeningTransaction(input: {
  tenantId: string;
  account: { id: string; accountName?: string; bankName?: string; currency?: string };
  minor: number;
  date: string;
  documentNo: string;
  userId: string;
  username: string;
}): BankTransaction {
  const { minor } = input;
  return {
    id: `btx-${randomUUID()}`,
    tenantId: input.tenantId,
    companyId: input.tenantId,
    bankAccountId: input.account.id,
    bankAccountName: input.account.accountName || input.account.bankName || '',
    documentNo: input.documentNo,
    type: 'OPENING',
    direction: minor < 0 ? 'OUT' : 'IN',
    amount: Math.abs(minor) / 100,
    currency: normalizeCurrency(input.account.currency || 'TRY'),
    date: input.date,
    description: 'Ekstre açılış bakiyesi (banka ekstresi aktarımı)',
    userId: input.userId,
    createdBy: input.username,
    createdAt: new Date().toISOString(),
  };
}
