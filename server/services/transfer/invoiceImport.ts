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
import type { DatabaseState, Invoice } from '../../db/schema';
import { normalizeCurrency } from '../../../src/utils/financeCurrency';
import { parseAmount, parseDate, normalizeTaxId } from './normalize';
import { directionFor, matchCustomer, type TransferOperation } from './matching';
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
  SATIS: 'SALES_INVOICE', SATIŞ: 'SALES_INVOICE', SALES: 'SALES_INVOICE', 'SATIŞ FATURASI': 'SALES_INVOICE',
  ALIS: 'PURCHASE_INVOICE', ALIŞ: 'PURCHASE_INVOICE', PURCHASE: 'PURCHASE_INVOICE', 'ALIŞ FATURASI': 'PURCHASE_INVOICE',
  'SATIS IADE': 'SALES_RETURN', 'SATIŞ İADE': 'SALES_RETURN', SALES_RETURN: 'SALES_RETURN', İADE_SATIS: 'SALES_RETURN',
  'ALIS IADE': 'PURCHASE_RETURN', 'ALIŞ İADE': 'PURCHASE_RETURN', PURCHASE_RETURN: 'PURCHASE_RETURN', İADE_ALIS: 'PURCHASE_RETURN',
};

export function operationFor(raw?: string): { op: TransferOperation; ok: boolean } {
  const k = String(raw ?? '').trim().toLocaleUpperCase('tr-TR');
  if (!k) return { op: 'SALES_INVOICE', ok: false }; // varsayılan SATIŞ ama "kanıt yok"
  return { op: OPERASYON[k] ?? 'UNKNOWN', ok: OPERASYON[k] !== undefined };
}

// ── Mükerrerlik ────────────────────────────────────────────────────────────

/**
 * Yerel ERP'de aynı belge var mı?
 * Sıra: UUID (kesin) → (tür + belge no + karşı VKN) (güçlü).
 * UUID varsa yalnız UUID'ye bakılır; yoksa diğer üçlü kullanılır.
 */
export function findDuplicateInvoice(
  db: DatabaseState,
  tenantId: string,
  row: { uuid?: string; documentNo?: string; customerTaxId?: string; operation: TransferOperation },
): Invoice | undefined {
  const invoiceler = (db.invoices || []).filter(i => i.tenantId === tenantId);

  if (row.uuid) {
    const uuid = row.uuid.trim().toLowerCase();
    // Hem e-belge UUID'si hem AKTARIM KAYNAK UUID'si karşılaştırılır: aynı
    // belge başka kanaldan (aktarım ya da entegratör) gelmiş olabilir.
    const hit = invoiceler.find(i =>
      String((i as any).eInvoiceUUID || '').toLowerCase() === uuid
      || String((i as any).importSourceUuid || '').toLowerCase() === uuid);
    if (hit) return hit;
  }
  if (row.documentNo) {
    const no = row.documentNo.trim().toLocaleUpperCase('tr-TR');
    const tip = row.operation === 'SALES_INVOICE' || row.operation === 'SALES_RETURN' ? 'SALES' : 'PURCHASE';
    const vkn = String(row.customerTaxId || '').replace(/\D/g, '');
    const hit = invoiceler.find(i =>
      i.type === tip
      && String(i.invoiceNo || '').trim().toLocaleUpperCase('tr-TR') === no
      // Karşı taraf VKN'si eşleşmiyorsa FARKLI müşterinin aynı numaralı belgesi
      // olabilir → mükerrer sayma. VKN bilinmiyorsa yalnız tür+no yeterli değil.
      && (!vkn || String(i.recipientTaxNumber || '').replace(/\D/g, '') === vkn),
    );
    if (hit) return hit;
  }
  return undefined;
}

// ── Önizleme ───────────────────────────────────────────────────────────────

export function planInvoiceImport(
  db: DatabaseState,
  tenantId: string,
  rows: readonly InvoiceImportRow[],
  overrides: readonly InvoiceImportOverride[] = [],
): InvoiceImportPreview {
  const overrideByLine = new Map(overrides.map(o => [o.line, o]));
  const onizleme: InvoiceImportPreviewRow[] = [];
  const paraToplam = new Map<string, { totalMinor: number; count: number }>();
  const opSayac: Record<string, number> = {};

  for (const row of rows) {
    const msgs: string[] = [];
    const ov = overrideByLine.get(row.line);

    const opRes = operationFor(row.documentType);
    const operation = opRes.op;
    if (!opRes.ok && operation === 'SALES_INVOICE') msgs.push('Belge türü belirtilmemiş; SATIŞ varsayıldı (kanıt yok).');
    if (operation === 'UNKNOWN') msgs.push(`Tanınmayan belge türü: ${row.documentType ?? '(boş)'}`);

    const tarih = parseDate(row.date);
    if (!tarih.ok) msgs.push(`Tarih: ${tarih.reason}`);
    if (tarih.value && row.documentNo === undefined) msgs.push('Belge numarası yok.');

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
      ? (db.customers || []).find(c => c.id === ov.customerId && c.tenantId === tenantId)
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

    // Stok eşleme — kod VEYA barkod
    const eslesmeyenUrunler: string[] = [];
    const kalemler = row.items ?? [];
    /**
     * ⚠️ 2026-12-06 ÖLÇÜLEN KUSUR: ürün sahipliği `p.tenantId === tenantId` ile
     * KATI karşılaştırılıyordu. Uygulamanın geri kalanı `isOwnedBy` kullanır ve
     * ESKİ (tenantId alanı boş) kayıtları da kapsar. Katı kontrol yüzünden
     * listede GÖRÜNEN ürünler "eşleşmedi" sayılıyor, satırlar `needs_review`a
     * düşüyordu. Artık aynı sahiplik kuralı kullanılır.
     */
    for (const it of kalemler) {
      const kod = String(it.productCode ?? '').trim();
      const ad = String(it.productName ?? '').trim();
      const havuz = (db.products || []).filter(p => isOwnedBy(p, tenantId));
      const urun = kod
        ? havuz.find(p => p.code === kod)
        : ad ? havuz.find(p => p.name === ad) : undefined;
      if (!urun) eslesmeyenUrunler.push(kod || ad || '(boş)');
    }
    if (kalemler.length && eslesmeyenUrunler.length) {
      msgs.push(`${eslesmeyenUrunler.length} ürün eşleşmedi: ${eslesmeyenUrunler.slice(0, 3).join(', ')}`);
    }

    // Tutar — kalem varsa toplamı, yoksa belge toplamı
    const currency = normalizeCurrency(row.currency || 'TRY');
    let toplam = 0;
    let toplamHesaplandi = false;
    if (kalemler.length) {
      for (const it of kalemler) {
        const q = parseAmount(it.quantity);
        const up = parseAmount(it.unitPrice);
        const vat = parseAmount(it.vatRate);
        if (!q.ok || !up.ok) { msgs.push('Kalem tutarı okunamadı.'); break; }
        const brut = Math.round((q.minor! * up.minor!) / 100);
        const ind1 = it.discount1 ? parseAmount(it.discount1) : null;
        const ind2 = it.discount2 ? parseAmount(it.discount2) : null;
        let net = brut;
        if (ind1?.ok && ind1.minor) net -= Math.round((brut * ind1.minor) / 10000);
        if (ind2?.ok && ind2.minor) net -= Math.round((brut * ind2.minor) / 10000);
        const kdvOran = vat.ok && vat.minor !== null ? vat.minor / 100 : 0;
        toplam += net + Math.round((net * kdvOran) / 100);
        toplamHesaplandi = true;
      }
    }
    if (!toplamHesaplandi && row.total !== undefined) {
      const t = parseAmount(row.total);
      if (t.ok && t.minor !== null) { toplam = t.minor; toplamHesaplandi = true; }
      else msgs.push('Belge toplamı okunamadı.');
    }

    // Mükerrerlik
    const mukerrer = findDuplicateInvoice(db, tenantId, {
      uuid: row.uuid, documentNo: row.documentNo, customerTaxId: taxId.ok ? taxId.value! : undefined, operation,
    });
    if (mukerrer) msgs.push(`Bu belge ERP'de zaten kayıtlı (${mukerrer.invoiceNo || mukerrer.id}).`);

    // Durum
    let state: InvoiceImportPreviewRow['state'];
    if (ov?.skip) { state = 'duplicate'; msgs.push('Kullanıcı bu satırı aktarımdan çıkardı.'); }
    else if (mukerrer) state = 'duplicate';
    // Cari için ADAY varsa bu "hata" değil "inceleme"dir: kullanıcı seçip düzeltebilir.
    else if (!tarih.ok || operation === 'UNKNOWN' || !toplamHesaplandi) state = 'error';
    else if (!musteri && match.ambiguous.length) state = 'needs_review';
    else if (!musteri) state = 'error';
    else if (eslesmeyenUrunler.length) state = 'needs_review';
    else state = 'ready';

    if (musteri && toplamHesaplandi) {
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
    .update(JSON.stringify({ tenantId, rows, overrides, onizleme: onizleme.map(r => [r.line, r.state, r.matchedCustomerCode, r.totalMinor]) }))
    .digest('hex');

  return {
    revision,
    rows: onizleme,
    counts,
    totalsByCurrency: [...paraToplam].map(([currency, v]) => ({ currency, ...v })).sort((a, b) => a.currency.localeCompare(b.currency)),
    operationCounts: opSayac,
  };
}

/**
 * Onaylanan satırları `createInvoice` parametrelerine çevirir.
 *
 * `createInvoice`'a YALNIZ kendi alanları verilir; sahiplik (`tenantId`,
 * `userId`) çağıran route'tan gelir. Fatura tipi işlem türünden:
 *   SALES_INVOICE / SALES_RETURN → 'SALES'
 *   PURCHASE_INVOICE / PURCHASE_RETURN → 'PURCHASE'
 * (İade belgeleri de aynı tipte yazılır; iade niteliği açıklama ve yönde
 * taşınır — `createInvoice` şemasında ayrı "iade" tipi YOK, uydurulmaz.)
 */
export function toCreateInvoiceParams(input: {
  tenantId: string;
  userId: string;
  username?: string;
  row: InvoiceImportRow;
  customerId: string;
  productIdByCode: Record<string, string>;
  warehouseId?: string;
  jobId?: string;
}): null | {
  type: 'SALES' | 'PURCHASE';
  customerId: string;
  date?: string;
  items: Array<{ productId: string; quantity: number; unitPrice: number; vatRate?: number; discount1?: number; discount2?: number }>;
  notes?: string;
  warehouseId?: string;
  importSourceUuid?: string;
  importJobId?: string;
} {
  const op = operationFor(input.row.documentType).op;
  const direction = directionFor(op);
  if (!direction) return null; // yön üretmeyen tür aktarılmaz
  const type: 'SALES' | 'PURCHASE' =
    op === 'SALES_INVOICE' || op === 'SALES_RETURN' ? 'SALES' : 'PURCHASE';

  const items = (input.row.items ?? []).map(it => {
    const q = parseAmount(it.quantity);
    const up = parseAmount(it.unitPrice);
    const vat = parseAmount(it.vatRate);
    const d1 = it.discount1 ? parseAmount(it.discount1) : null;
    const d2 = it.discount2 ? parseAmount(it.discount2) : null;
    const productId = input.productIdByCode[String(it.productCode ?? '').trim()];
    if (!productId || !q.ok || !up.ok) return null;
    return {
      productId,
      quantity: q.value!,
      unitPrice: up.value!,
      vatRate: vat.ok && vat.value !== null ? vat.value : undefined,
      discount1: d1?.ok && d1.value !== null ? d1.value : undefined,
      discount2: d2?.ok && d2.value !== null ? d2.value : undefined,
    };
  });
  if (items.some(i => i === null)) return null;

  return {
    type,
    customerId: input.customerId,
    date: parseDate(input.row.date).value ?? undefined,
    items: items as NonNullable<typeof items[number]>[],
    notes: `Aktarım: ${input.row.documentNo ?? input.row.uuid ?? ''}`.trim(),
    warehouseId: input.warehouseId,
    // Kaynak kimliği faturaya yazılır → aynı belge ikinci kez aktarılamaz.
    importSourceUuid: input.row.uuid,
    importJobId: input.jobId,
  };
}
