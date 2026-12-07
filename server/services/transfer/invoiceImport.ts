/**
 * FATURA AKTARIMI — ÖNİZLEME, EŞLEME DÜZELTME, ONAYLI YAZMA (2026-12-06)
 * =====================================================================
 * MEVCUT MALİ YOL KULLANILIR: yazma `DocumentConversionService.createInvoice`
 * üzerinden yapılır. Bu servis faturayı + stok hareketini + cari hareketi
 * KENDİ içinde, TEK transaction'da yazar. Burada İKİNCİ bir mali kayıt
 * sistemi KURULMAZ; yalnız aktarım planı üretilir ve onaylanınca mevcut
 * servis çağrılır.
 *
 * AKIŞ: dosya → satırlar → cari/stok eşleme (kanıt hiyerarşisi) → ÖNİZLEME
 *       (oluşacak / eşlenecek / atlanacak, mükerrer, çelişki) → kullanıcı
 *       eşleşmeyenleri DÜZELTİR → onay → `createInvoice` → sonuç.
 *
 * MÜKERRERLİK: belge UUID'si VEYA (firma + tür + belge no + karşı taraf VKN)
 * ile engellenir. Yereldeki belgeler de karşılaştırılır: aynı belge başka
 * kanaldan gelmişse İKİNCİ kayıt oluşmaz.
 *
 * İÇE AKTARMA YENİ BELGE KESMEZ/GÖNDERMEZ: `createInvoice` yalnız ERP kaydı
 * oluşturur; e-belge gönderimi ayrı ve açık bir eylemdir.
 */
import { createHash } from 'node:crypto';
import type { DatabaseState, Invoice, Product } from '../../db/schema';
import { normalizeCurrency } from '../../../src/utils/financeCurrency';
import { parseAmount, parseDate, normalizeTaxId } from './normalize';
import { matchCustomer, type TransferOperation } from './matching';
import { isOwnedBy } from '../../security/tenantOwnership';

// ── Satır şekli ────────────────────────────────────────────────────────────

export interface InvoiceImportRow {
  /** Dosyadaki satır numarası (1 tabanlı). */
  line: number;
  /** Belge kimliği — mükerrerlik anahtarı. Varsa en güçlü kanıt. */
  uuid?: string;
  documentNo?: string;
  date?: string;
  /** 'SATIS' | 'ALIS' | 'SATIS_IADE' | 'ALIS_IADE' */
  documentType?: string;
  customerTitle?: string;
  customerTaxId?: string;
  /** Satır kalemleri. */
  items?: Array<{
    productCode?: string;
    productName?: string;
    quantity?: string;
    unitPrice?: string;
    vatRate?: string;
    discount1?: string;
    discount2?: string;
  }>;
  /** Belge toplamı (kalem yoksa). */
  total?: string;
  currency?: string;
  status?: string;
}

export interface InvoiceImportPreviewRow {
  line: number;
  documentNo: string | null;
  date: string | null;
  operation: TransferOperation;
  customerMatched: boolean;
  matchedCustomerCode?: string;
  matchedCustomerId?: string;
  customerCandidates?: Array<{ id: string; code: string; title: string; reason: string }>;
  itemCount: number;
  unmatchedProducts: string[];
  totalMinor: number | null;
  currency: string;
  state: 'ready' | 'needs_review' | 'duplicate' | 'error';
  messages: string[];
}

export interface InvoiceImportPreview {
  revision: string;
  rows: InvoiceImportPreviewRow[];
  counts: { ready: number; needsReview: number; duplicate: number; error: number };
  /** Para birimi bazında toplamlar — TOPLANMAZ, ayrı gösterilir. */
  totalsByCurrency: Array<{ currency: string; totalMinor: number; count: number }>;
  /** Belge türü dağılımı. */
  operationCounts: Record<string, number>;
}

/** Kullanıcı onayında düzeltmeler: satır → cari kimliği. */
export interface InvoiceImportOverride {
  line: number;
  customerId?: string;
  /** Satırı aktarımdan çıkar. */
  skip?: boolean;
}

// ── İşlem türü eşlemesi ────────────────────────────────────────────────────

const OPERASYON: Record<string, TransferOperation> = {
  SATIS: 'SALES_INVOICE', SALES: 'SALES_INVOICE', 'SATIS FATURASI': 'SALES_INVOICE',
  ALIS: 'PURCHASE_INVOICE', PURCHASE: 'PURCHASE_INVOICE', 'ALIS FATURASI': 'PURCHASE_INVOICE',
  'SATIS IADE': 'SALES_RETURN', 'SALES RETURN': 'SALES_RETURN', 'IADE SATIS': 'SALES_RETURN',
  'ALIS IADE': 'PURCHASE_RETURN', 'PURCHASE RETURN': 'PURCHASE_RETURN', 'IADE ALIS': 'PURCHASE_RETURN',
};

function normalizeLabel(raw?: string) {
  return raw?.trim().normalize('NFKD').replace(/\p{M}/gu, '').toUpperCase().replace(/_/g, ' ') || '';
}

export function operationFor(raw?: string): { op: TransferOperation; ok: boolean } {
  const k = normalizeLabel(raw);
  return { op: OPERASYON[k] ?? 'UNKNOWN', ok: OPERASYON[k] !== undefined };
}

// ── Mükerrerlik ────────────────────────────────────────────────────────────

/**
 * Yerel ERP'de aynı belge var mı?
 * Sıra: UUID (kesin) → (tür + belge no + karşı VKN) (güçlü).
 * UUID varsa yalnız UUID'ye bakılır; yoksa diğer üçlü kullanılır.
 */
export function findDuplicateInvoice(db: DatabaseState, tenantId: string, row: InvoiceImportRow, customerId?: string): Invoice | undefined {
  const uuid = row.uuid?.trim().toLowerCase();
  const no = row.documentNo?.trim().toLocaleUpperCase('tr-TR');
  const operation = operationFor(row.documentType).op;
  const type = operation === 'SALES_INVOICE' ? 'SALES' : 'PURCHASE';
  const suppliedTax = normalizeTaxId(row.customerTaxId);
  const customer = db.customers.find(c => c.id === customerId && isOwnedBy(c, tenantId));
  const taxId = suppliedTax.value || normalizeTaxId(customer?.taxNumber || customer?.nationalId).value;
  return db.invoices.find(invoice => {
    if (!isOwnedBy(invoice, tenantId)) return false;
    if (uuid && [invoice.eInvoiceUUID, invoice.importSourceUuid].some(id => id?.trim().toLowerCase() === uuid)) return true;
    const partyTax = normalizeTaxId(invoice.recipientTaxNumber).value;
    return !!no && invoice.type === type &&
      [invoice.invoiceNo, invoice.importSourceDocumentNo].some(number => number?.trim().toLocaleUpperCase('tr-TR') === no) &&
      ((!!taxId && taxId === partyTax) || (!!customerId && invoice.customerId === customerId));
  });
}

type ImportItem = NonNullable<InvoiceImportRow['items']>[number];

function resolveProduct(products: readonly Product[], item: ImportItem) {
  const code = item.productCode?.trim();
  const name = item.productName?.trim();
  const matches = code ? products.filter(product => product.code === code)
    : name ? products.filter(product => product.name === name) : [];
  return matches.length === 1 ? matches[0] : undefined;
}

function resolveItem(item: ImportItem, product: Product) {
  const rawQuantity = item.quantity?.trim() || '';
  const quantity = /^\d+(?:[.,]\d{1,4})?$/.test(rawQuantity)
    ? Number(rawQuantity.replace(',', '.')) : NaN;
  const unitPrice = parseAmount(item.unitPrice);
  const vatRate = item.vatRate?.trim() ? parseAmount(item.vatRate) : { ok: true, value: product.vatRate || 20 };
  const discount1 = parseAmount(item.discount1);
  const discount2 = parseAmount(item.discount2);
  if (!Number.isFinite(quantity) || quantity <= 0 || !item.unitPrice?.trim() ||
      !unitPrice.ok || unitPrice.value === null || unitPrice.value < 0 ||
      [vatRate, discount1, discount2].some(rate => !rate.ok || rate.value === null || rate.value < 0 || rate.value > 100)) return null;
  return {
    productId: product.id, quantity, unitPrice: unitPrice.value,
    vatRate: vatRate.value!, discount1: discount1.value!, discount2: discount2.value!,
  };
}

// ── Önizleme ───────────────────────────────────────────────────────────────

export function planInvoiceImport(
  db: DatabaseState,
  tenantId: string,
  rows: readonly InvoiceImportRow[],
  overrides: readonly InvoiceImportOverride[] = [],
  transferDate?: string,
): InvoiceImportPreview {
  const overrideByLine = new Map(overrides.map(o => [o.line, o]));
  const onizleme: InvoiceImportPreviewRow[] = [];
  const paraToplam = new Map<string, { totalMinor: number; count: number }>();
  const opSayac: Record<string, number> = {};
  const products = db.products.filter(product => isOwnedBy(product, tenantId));
  const approvedItems = new Map<number, ReturnType<typeof resolveItem>[]>();
  const documentKeys = new Map<string, number>();
  const keysByLine = new Map<number, string[]>();
  for (const row of rows) {
    if (overrideByLine.get(row.line)?.skip) continue;
    const uuid = row.uuid?.trim().toLowerCase();
    const number = row.documentNo?.trim().toLocaleUpperCase('tr-TR');
    const party = normalizeTaxId(row.customerTaxId).value || row.customerTitle?.trim().toLocaleUpperCase('tr-TR') || '';
    const keys: string[] = [];
    if (uuid) keys.push(JSON.stringify(['uuid', uuid]));
    if (number) keys.push(JSON.stringify(['document', operationFor(row.documentType).op, number, party]));
    keysByLine.set(row.line, keys);
    for (const key of keys) documentKeys.set(key, (documentKeys.get(key) || 0) + 1);
  }

  for (const row of rows) {
    const msgs: string[] = [];
    const ov = overrideByLine.get(row.line);

    const opRes = operationFor(row.documentType);
    const operation = opRes.op;
    const isInvoice = opRes.ok && (operation === 'SALES_INVOICE' || operation === 'PURCHASE_INVOICE');
    if (!isInvoice) msgs.push('Belge türü alış veya satış faturası olmalıdır. İade belgeleri bu akışta yazılamaz.');

    const tarih = parseDate(row.date);
    if (!tarih.ok) msgs.push(`Tarih: ${tarih.reason}`);
    const hasReference = !!row.documentNo?.trim() || !!row.uuid?.trim();
    if (!hasReference) msgs.push('Mükerrer kontrolü için kaynak belge numarası veya UUID gerekli.');
    const hasInFileConflict = (keysByLine.get(row.line) || []).some(key => (documentKeys.get(key) || 0) > 1);
    if (hasInFileConflict) msgs.push('Aynı kaynak belge dosyada birden fazla satırda. Belge kalemlerini tek kayıtta birleştirin.');

    // Cari eşleme — kanıt hiyerarşisi
    const taxId = normalizeTaxId(row.customerTaxId);
    /**
     * 2026-12-06: GEÇERSİZ VKN SESSİZCE YOK SAYILMAZ.
     * VKN algoritmadan geçmezse eşleme o kanıtı kullanamaz; kullanıcı bunu
     * görmeli (yoksa "VKN yazdım ama eşleşmedi" belirsizliği kalır).
     */
    if (String(row.customerTaxId ?? '').trim() && !taxId.ok) {
      msgs.push(`VKN/TCKN geçersiz (${taxId.reason}) — eşlemede kullanılmadı.`);
    }
    /**
     * KULLANICI DÜZELTMESİ EN ÜST ÖNCELİKTİR (2026-12-06).
     * ⚠️ ÖLÇÜLEN KUSUR: düzeltme yalnız `documentCustomerId` üzerinden
     * geçiriliyordu; VKN eşleşmediğinde `matchCustomer` VKN adımında
     * `matched:null` dönüyor ve düzeltme HİÇ uygulanmıyordu. Artık düzeltme
     * doğrudan kullanılır ve `ambiguous` listesi de boşaltılır.
     */
    const duzeltilmisCari = ov?.customerId
      ? db.customers.find(c => c.id === ov.customerId && isOwnedBy(c, tenantId))
      : undefined;
    if (ov?.customerId && !duzeltilmisCari) msgs.push('Seçilen cari bulunamadı (bu firmada yok).');
    const match = duzeltilmisCari
      ? { matched: { customer: duzeltilmisCari, tier: 'SOURCE_ID' as const, reason: 'Kullanıcı seçimi' }, ambiguous: [], tier: 'SOURCE_ID' as const, reason: 'Kullanıcı seçimi' }
      : matchCustomer(db, {
        tenantId,
        taxId: taxId.ok ? taxId.value : null,
        title: row.customerTitle ?? null,
        documentNo: row.documentNo ?? null,
      });
    const musteri = match.matched?.customer ?? null;

    const eslesmeyenUrunler: string[] = [];
    const kalemler = row.items ?? [];
    const resolved = kalemler.map(item => {
      const product = resolveProduct(products, item);
      if (!product) {
        eslesmeyenUrunler.push(item.productCode?.trim() || item.productName?.trim() || '(boş)');
        return null;
      }
      return resolveItem(item, product);
    });
    approvedItems.set(row.line, resolved);
    if (!kalemler.length) msgs.push('Fatura yazımı için ürün ve kalem bilgileri gerekli.');
    if (eslesmeyenUrunler.length) msgs.push(`${eslesmeyenUrunler.length} ürün eşleşmedi: ${eslesmeyenUrunler.slice(0, 3).join(', ')}`);
    else if (resolved.some(item => !item)) msgs.push('Ürün miktarı, fiyat, KDV veya iskonto geçersiz.');

    const currency = normalizeCurrency(row.currency);
    if (currency !== 'TRY') msgs.push('Bu aktarımda yalnız TRY faturalar yazılabilir.');
    /**
     * 2026-12-07 ÖLÇÜLEN KUSUR: ödeme durumu BOŞ olan satır sessizce "açık
     * hesap" VARSAYILIYORDU (`!status || ...`). Bu bir VARSAYIMDIR: kaynak
     * programda ödenmiş bir fatura, durum kolonu eşlenmediği için "açık" gibi
     * aktarılır ve cari bakiyeyi şişirir. Kapsam yalnız AÇIK HESAP olduğu için
     * durum BOŞSA satır hazır sayılmaz; kullanıcı kolonu eşlemeli ya da satırı
     * elle işaretlemeli.
     */
    const status = normalizeLabel(row.status);
    const ACIK_DURUMLAR = ['OPEN', 'UNPAID', 'ACTIVE', 'ACIK', 'ODENMEDI', 'AKTIF'];
    const isOpen = !!status && ACIK_DURUMLAR.includes(status);
    if (!status) {
      msgs.push('Ödeme durumu belirtilmemiş. Bu aktarım yalnız AÇIK HESAP faturaları içindir; '
        + 'durum kolonunu eşleyin veya satırı işaretleyin (varsayım yapılmaz).');
    } else if (!isOpen) {
      msgs.push('Bu aktarım açık hesap faturaları içindir. Kapalı, ödenmiş veya iptal durumunu kontrol edin.');
    }
    const toplamHesaplandi = resolved.length > 0 && resolved.every(item => item !== null);
    const amounts = resolved.reduce((totals, item) => {
      if (!item) return totals;
      const { quantity, unitPrice, discount1, discount2, vatRate } = item;
      const gross = quantity * unitPrice;
      const firstDiscount = gross * (discount1 / 100);
      const secondDiscount = (gross - firstDiscount) * (discount2 / 100);
      const net = gross - (firstDiscount + secondDiscount);
      totals.net += net;
      totals.vat += net * (vatRate / 100);
      return totals;
    }, { net: 0, vat: 0 });
    const toplam = Math.round((amounts.net + amounts.vat) * 100);
    const declared = row.total?.trim() ? parseAmount(row.total) : undefined;
    const amountMismatch = !!declared && (!declared.ok || (toplamHesaplandi && declared.minor !== toplam));
    if (amountMismatch) msgs.push('Belge toplamı hesaplanan kalem toplamıyla uyuşmuyor.');
    if (toplamHesaplandi && (!Number.isSafeInteger(toplam) || toplam <= 0)) msgs.push('Fatura toplamı sıfırdan büyük ve geçerli olmalıdır.');

    const mukerrer = findDuplicateInvoice(db, tenantId, row, musteri?.id);
    if (mukerrer) msgs.push(`Bu belge ERP'de zaten kayıtlı (${mukerrer.invoiceNo || mukerrer.id}).`);

    let state: InvoiceImportPreviewRow['state'];
    if (ov?.skip) { state = 'duplicate'; msgs.push('Kullanıcı bu satırı aktarımdan çıkardı.'); }
    else if (mukerrer) state = 'duplicate';
    else if (!tarih.ok || !isInvoice || currency !== 'TRY' || !isOpen || !hasReference || hasInFileConflict || !kalemler.length ||
        amountMismatch || (toplamHesaplandi && (!Number.isSafeInteger(toplam) || toplam <= 0))) state = 'error';
    else if (ov?.customerId && !duzeltilmisCari) state = 'error';
    else if (!musteri && match.ambiguous.length) state = 'needs_review';
    else if (!musteri) state = 'error';
    else if (eslesmeyenUrunler.length) state = 'needs_review';
    else if (!toplamHesaplandi) state = 'error';
    else state = 'ready';

    if (state === 'ready') {
      const mevcut = paraToplam.get(currency) ?? { totalMinor: 0, count: 0 };
      mevcut.totalMinor += toplam;
      mevcut.count += 1;
      paraToplam.set(currency, mevcut);
    }
    if (state !== 'duplicate') opSayac[operation] = (opSayac[operation] || 0) + 1;

    onizleme.push({
      line: row.line,
      documentNo: row.documentNo ?? null,
      date: tarih.value,
      operation,
      customerMatched: !!musteri,
      matchedCustomerCode: musteri?.code,
      matchedCustomerId: musteri?.id,
      customerCandidates: match.matched ? undefined : match.ambiguous.map(a => ({ id: a.customer.id, code: a.customer.code, title: a.customer.title, reason: a.reason })),
      itemCount: kalemler.length,
      unmatchedProducts: eslesmeyenUrunler,
      totalMinor: toplamHesaplandi ? toplam : null,
      currency,
      state,
      messages: msgs,
    });
  }

  const counts = {
    ready: onizleme.filter(r => r.state === 'ready').length,
    needsReview: onizleme.filter(r => r.state === 'needs_review').length,
    duplicate: onizleme.filter(r => r.state === 'duplicate').length,
    error: onizleme.filter(r => r.state === 'error').length,
  };

  // Revizyon: plan + düzeltmeler. Onay bu hash'e bağlanır.
  const revision = createHash('sha256')
    .update(JSON.stringify({ tenantId, transferDate, rows, overrides,
      onizleme: onizleme.map(r => [r.line, r.state, r.matchedCustomerId, r.totalMinor, approvedItems.get(r.line)]),
    }))
    .digest('hex');

  return {
    revision,
    rows: onizleme,
    counts,
    totalsByCurrency: [...paraToplam].map(([currency, v]) => ({ currency, ...v })).sort((a, b) => a.currency.localeCompare(b.currency)),
    operationCounts: opSayac,
  };
}

export function toCreateInvoiceParams(input: {
  tenantId: string; row: InvoiceImportRow; customerId: string;
  products: readonly Product[]; warehouseId: string; jobId: string;
}) {
  const { row, tenantId, customerId, warehouseId, jobId } = input;
  const operation = operationFor(row.documentType);
  if (!operation.ok || (operation.op !== 'SALES_INVOICE' && operation.op !== 'PURCHASE_INVOICE') ||
      normalizeCurrency(row.currency) !== 'TRY') return null;
  const products = input.products.filter(product => isOwnedBy(product, tenantId));
  const items = (row.items ?? []).map(item => {
    const product = resolveProduct(products, item);
    return product ? resolveItem(item, product) : null;
  });
  if (!items.length || items.some(item => item === null)) return null;

  return {
    type: operation.op === 'SALES_INVOICE' ? 'SALES' as const : 'PURCHASE' as const,
    customerId, date: parseDate(row.date).value ?? undefined,
    items: items.filter(item => item !== null),
    notes: `Aktarım: ${row.documentNo ?? row.uuid ?? ''}`.trim(),
    warehouseId,
    recipientTaxNumber: normalizeTaxId(row.customerTaxId).value ?? undefined,
    importSourceUuid: row.uuid?.trim() || undefined,
    importSourceDocumentNo: row.documentNo?.trim() || undefined,
    importJobId: jobId,
  };
}
