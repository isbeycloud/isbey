import { randomUUID } from 'node:crypto';
import { normalizeCurrency } from '../../src/utils/financeCurrency';
import type { DatabaseState, Invoice, Product, ProductVariant, PriceList, ProductPriceEntry } from '../db/schema';
import type { PriceBasis, PriceCurrency, PriceOrigin, LastPrices, ProductPricing } from '../../src/types/productPricing';
import { isOwnedBy } from '../security/tenantOwnership';
import { inWarehouseScope } from '../security/warehouseAccess';

export function resolveProductPrice(state: DatabaseState, tenantId: string, product: Product, options: {
  basis: PriceBasis; currency: PriceCurrency; date: string; exchangeRate: number; quantity?: number; variantId?: string; warehouseId?: string; periodStart?: string; purchase?: boolean;
  /** 2026-12-17: "bu müşteri/bu satıcı" son fiyat kapsamı (yalnız LAST_* için). */
  customerId?: string;
  /**
   * 2026-12-19: KAYNAK DÖVİZ KURLARI — 1 birim kaynak döviz = kaç TL.
   * Belge para birimi TRY iken USD/EUR/GBP fiyatın TL'ye çevrilebilmesi (veya
   * çapraz döviz çevrimi) için günlük TCMB kuru burada verilir. Verilmezse
   * dönüşüm `RATE_REQUIRED` + `currency` bilgisiyle açık hata verir (kur
   * UYDURULMAZ; çağıran gerçek kuru sağlayıcıdan alıp yeniden dener).
   */
  sourceRates?: Partial<Record<string, number>>;
}): { unitPrice: number; origin: PriceOrigin } {
  const { currency, basis, date } = options;
  const convert = (amount: number, source: string) => {
    const from=normalizeCurrency(source);
    if (!Number.isFinite(amount) || amount < 0) throw new Error('Kaynak fiyat geçersiz.');
    if (from === currency) return amount;
    // 1 birim para birimi = kaç TL. TRY=1; belge dövizi=exchangeRate; diğer
    // kaynak dövizler `sourceRates`ten (günlük TCMB kuru).
    const rateOf = (code: string): number | undefined => {
      if (code === 'TRY') return 1;
      if (code === currency) return Number.isFinite(options.exchangeRate) && options.exchangeRate > 0 ? options.exchangeRate : undefined;
      const r = options.sourceRates?.[code];
      return Number.isFinite(r) && (r as number) > 0 ? Number(r) : undefined;
    };
    const fromRate = rateOf(from);
    const toRate = rateOf(currency);
    if (fromRate === undefined || toRate === undefined) {
      const missing = fromRate === undefined ? from : currency;
      const err = new Error(`${missing} için günlük döviz kuru gereklidir.`) as Error & { code?: string; currency?: string };
      err.code = 'RATE_REQUIRED'; err.currency = missing;
      throw err;
    }
    return amount * fromRate / toRate;
  };
  const done = (amount: number, from: string, definitionId?: string, extra?: { customerTitle?: string; invoiceNo?: string; date?: string }) => ({
    unitPrice: Math.round(convert(amount, from) * 1e6) / 1e6,
    origin: { basis, amount, currency: from as PriceCurrency, definitionId, ...(extra || {}) } as PriceOrigin,
  });
  const definitions = (product.priceDefinitions || []).filter(p => p.validFrom <= date && p.currency === currency)
    .sort((a,b) => b.validFrom.localeCompare(a.validFrom));
  // 2026-12-19: BELGE PARA BİRİMİNDE TANIM YOKSA ama ürünün BAŞKA dövizde
  // geçerli bir tanımı varsa, o tanım günlük kurla çevrilecek (aşağıda
  // `done(...)` convert). Aynı para birimindeki tanım HER ZAMAN önceliklidir.
  // Fiyat tanımları tür başına en fazla bir para birimi tanımı taşıyabilir
  // (validatePriceDefinitions anahtarı kind+currency+validFrom); birden çok
  // yabancı döviz varsa en güncel validFrom'lı, eşitse kod sırasına göre seçilir
  // (belirsizlik sessizce kabul edilmez).
  const foreignDefinitions = (kind: 'SALE' | 'PURCHASE') => (product.priceDefinitions || [])
    .filter(p => p.kind === kind && p.validFrom <= date && p.currency !== currency)
    .sort((a, b) => b.validFrom.localeCompare(a.validFrom) || String(a.currency).localeCompare(String(b.currency)));
  if (['AUTO','DEFINED_SALE','DEFINED_PURCHASE','HISTORICAL'].includes(basis)) {
    const kind = basis === 'DEFINED_PURCHASE' || ((basis === 'AUTO' || basis === 'HISTORICAL') && options.purchase) ? 'PURCHASE' : 'SALE';
    const ownVariant=product.variants?.find(v=>v.id===options.variantId);
    const variantValue=kind==='PURCHASE'?ownVariant?.purchasePrice:ownVariant?.salePrice;
    if(basis==='AUTO' && variantValue!=null)return done(variantValue,product.currency||'TRY');
    const definition = definitions.find(p => p.kind === kind);
    if (definition) return done(definition.amount, definition.currency, definition.id);
    // Aynı para biriminde tanım yok: farklı dövizdeki tanımı kullan (günlük kurla
    // çevrilir). DEFİNED_* açıkça seçildiyse bu her zaman istenir; AUTO'da da
    // belge para biriminde taban fiyat yoksa yabancı döviz tanımı yol gösterir.
    const foreign = foreignDefinitions(kind)[0];
    if (foreign && (basis === 'DEFINED_SALE' || basis === 'DEFINED_PURCHASE' || basis === 'HISTORICAL' || basis === 'AUTO')) {
      if (basis === 'HISTORICAL' && foreign.validFrom > date) throw new Error('Bu tarih ve para birimi için fiyat tanımı yok.');
      return done(foreign.amount, foreign.currency, foreign.id);
    }
    if (basis === 'HISTORICAL') throw new Error('Bu tarih ve para birimi için fiyat tanımı yok.');
    if (product.priceDefinitions?.some(p=>p.kind===kind && p.validFrom<=date) && !(kind==='SALE'?product.salePrice:product.purchasePrice)) throw new Error('Seçilen para biriminde geçerli fiyat tanımı yok.');
    const variant = product.variants?.find(v => v.id === options.variantId);
    return done(kind === 'PURCHASE' ? variant?.purchasePrice ?? product.purchasePrice : variant?.salePrice ?? product.salePrice, product.currency || 'TRY');
  }
  if (basis === 'PHYSICAL') { const cost=definitions.find(p=>p.kind==='PHYSICAL'); if(cost)return done(cost.amount,cost.currency,cost.id); throw new Error('Bu tarih ve döviz için ürün kartında fiziksel maliyet tanımı bulunmuyor.'); }
  const invoices = state.invoices.filter(i => isOwnedBy(i,tenantId) && !i.isDeleted && !['CANCELLED','DRAFT'].includes(i.status)
    && ['SALES','PURCHASE','RETAIL_POS'].includes(i.type) && i.invoiceCategory !== 'IADE' && i.date.slice(0,10) <= date && (!options.warehouseId || i.warehouseId === options.warehouseId)
    && inWarehouseScope(tenantId,i.warehouseId));
  const lines = invoices.flatMap(i => i.items.filter(line => line.productId === product.id && (line.variantId || '') === (options.variantId || ''))
    .filter(line => line.quantity > 0).map(line => ({ invoice:i, line })))
    .sort((a,b) => b.invoice.date.localeCompare(a.invoice.date) || b.invoice.createdAt.localeCompare(a.invoice.createdAt));
  if (basis.startsWith('LAST_') || basis === 'AVERAGE' || basis === 'PERIOD_AVERAGE') {
    const type = basis.includes('PURCHASE') ? 'PURCHASE' : basis.includes('SALE') ? 'SALES' : undefined;
    const rows = lines.filter(row => (!type || row.invoice.type === type || (type==='SALES' && row.invoice.type==='RETAIL_POS')) && (basis !== 'PERIOD_AVERAGE' || row.invoice.date >= (options.periodStart || date.slice(0,7)+'-01')));
    if (!rows.length) throw new Error('Seçilen fiyat kaynağı için kayıtlı fatura hareketi yok.');
    // 2026-12-17: "Bu müşteri / tüm müşteriler" ayrımı (Logo Cloud: "son alış/
    // satış fiyatı … bu müşteriye/bu satıcıdan ve tüm müşterilere/tüm satıcılardan").
    // `options.customerId` verilirse yalnız o carinin fatura satırlarından
    // hesaplanır; yoksa davranış ESKİSİYLE AYNIDIR (tüm cariler).
    // Değer: `options.customerId` yalnız LAST_* için anlamlıdır; AVERAGE'da yok sayılır.
    const scoped = (basis.startsWith('LAST_') && options.customerId)
      ? rows.filter(row => row.invoice.customerId === options.customerId)
      : rows;
    if (basis.startsWith('LAST_') && options.customerId && !scoped.length) {
      throw new Error('Bu müşterinin bu ürün için son fiyat kaydı yok.');
    }
    const unit = (row: typeof rows[number]) => convert(basis.endsWith('_NET') ? row.line.lineTotal/row.line.quantity : row.line.unitPrice/(row.line.vatIncluded ? 1+row.line.vatRate/100 : 1), row.invoice.currency || 'TRY');
    const amount = basis.startsWith('LAST_') ? unit(scoped[0]) : rows.reduce((sum,row)=>sum+unit(row)*row.line.quantity,0)/rows.reduce((sum,row)=>sum+row.line.quantity,0);
    return done(amount,currency, undefined, scoped[0] ? { customerTitle: scoped[0].invoice.customerTitle, invoiceNo: scoped[0].invoice.invoiceNo, date: scoped[0].invoice.date } : undefined);
  }
  const moves = state.stockMovements.filter(m => isOwnedBy(m,tenantId) && m.productId === product.id && (m.variantId||'') === (options.variantId||'')
    && m.date.slice(0,10) <= date && (!options.warehouseId || m.warehouseId === options.warehouseId) && inWarehouseScope(tenantId,m.warehouseId))
    .sort((a,b)=>a.date.localeCompare(b.date)||a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id));
  const layers: { quantity:number; price:number }[] = [];
  let inQuantity=0,inValue=0,onHand=0,onHandValue=0;
  for (const movement of moves) {
    const qty=Number(movement.quantity);
    if (!(qty > 0)) continue;
    if (movement.direction === 'IN') {
      const sourceInvoice=invoices.find(i=>i.id===movement.documentId || i.invoiceNo===movement.documentNo);
      const candidates=sourceInvoice?.items.filter(line=>line.productId===product.id && (line.variantId||'')===(options.variantId||'') && line.unitPrice===movement.unitPrice) || [];
      if(candidates.length>1)throw new Error('Maliyet kaynağında birden çok satır var; maliyet kesin eşlenemiyor.');
      const sourceLine=candidates[0];
      const cost=sourceLine ? sourceLine.lineTotal/sourceLine.quantity : movement.unitPrice;
      const value=convert(cost,movement.currency || sourceInvoice?.currency || 'TRY');
      layers.push({quantity:qty,price:value});inQuantity+=qty;inValue+=qty*value;onHand+=qty;onHandValue+=qty*value;
    } else {
      if (onHand+1e-9 < qty) throw new Error('Maliyet için stok geçmişi eksik veya negatif.');
      onHandValue-=qty*(onHandValue/onHand);onHand-=qty;
      let remaining=qty;
      while (remaining>1e-9) {
        const index=basis==='LIFO'?layers.length-1:0, layer=layers[index];
        if (!layer) throw new Error('Maliyet katmanı bulunamadı.');
        const used=Math.min(layer.quantity,remaining);layer.quantity-=used;remaining-=used;
        if(layer.quantity<1e-9)layers.splice(index,1);
      }
    }
  }
  if (basis==='IN_AVERAGE' && inQuantity>0) return done(inValue/inQuantity,currency);
  if (basis==='ON_HAND_AVERAGE' && onHand>0) return done(onHandValue/onHand,currency);
  if (basis==='FIFO' || basis==='LIFO') {
    let needed=options.quantity || 1,value=0;const quantity=needed;
    for(const layer of basis==='LIFO'?[...layers].reverse():layers){const used=Math.min(needed,layer.quantity);value+=used*layer.price;needed-=used;if(needed<1e-9)break;}
    if(needed>1e-9)throw new Error('Seçilen miktar için yeterli maliyet katmanı yok.');
    return done(value/quantity,currency);
  }
  throw new Error('Seçilen yöntem için yeterli fiyat veya maliyet kaydı yok.');
}

export function addPriceList(draft: DatabaseState, tenantId: string, input: Partial<PriceList> & { name: string }, fromProduct = false) {
  const name = input.name.trim();
  if (!name) throw new Error('Fiyat listesi adı zorunludur.');
  const lists = (draft.priceLists ??= []).filter(list => isOwnedBy(list, tenantId));
  if (lists.some(list => list.name.toLocaleLowerCase('tr') === name.toLocaleLowerCase('tr'))) {
    throw new Error(`Bu adda bir fiyat listesi zaten var: ${name}`);
  }
  // Karttan eklenen alternatif fiyat, listesiz carilerin taban fiyatını değiştirmemeli.
  const isDefault = !fromProduct && (Boolean(input.isDefault) || !lists.length);
  if (isDefault) for (const list of lists) list.isDefault = false;
  const now = new Date().toISOString();
  const list: PriceList = {
    id: `pl-${randomUUID()}`, tenantId, name, isDefault, active: true, sortOrder: lists.length + 1,
    code: input.code?.trim() || `FL-${String(lists.length + 1).padStart(3, '0')}`,
    description: input.description || '', defaultDiscountRate: input.defaultDiscountRate ?? 0,
    createdAt: now, updatedAt: now,
  };
  draft.priceLists.push(list);
  return list;
}

// Ürün ve yeni listeler aynı işlemde kaydedilir. İptal veya hatada boş liste kalmaz.
export function addProductPrices(draft: DatabaseState, tenantId: string, rows: unknown): ProductPriceEntry[] {
  if (rows === undefined) return [];
  if (!Array.isArray(rows)) throw new Error('Satış fiyatlarını kontrol edin.');
  return rows.map(row => {
    if (typeof row?.name !== 'string' || !Number.isFinite(row.salePrice) || row.salePrice < 0
      || (row.discountRate !== undefined && (!Number.isFinite(row.discountRate) || row.discountRate < 0 || row.discountRate > 100))) {
      throw new Error('Fiyat adını, satış fiyatını ve iskonto oranını kontrol edin.');
    }
    const list = addPriceList(draft, tenantId, { name: row.name }, true);
    return { priceListId: list.id, salePrice: row.salePrice, discountRate: row.discountRate, updatedAt: list.createdAt };
  });
}

export function productCardPrices(product: Product, variant: ProductVariant | undefined, lists: PriceList[], tenantId: string) {
  // Varyantın aynı listedeki fiyatı ürünün fiyatını geçersiz kılar.
  const entries = new Map([...(product.salePrices || []), ...(variant?.salePrices || [])].map(entry => [entry.priceListId, entry]));
  // 2026-12-17: Logo Cloud "Tanımlı satış/satınalma fiyatı" — tarihli ve dövizli
  // fiyat tanımları fiyat seçicide görünsün (bugüne kadar yalnız AUTO çözümlemede
  // kullanılıyordu, seçicide hiç listelenmiyordu). EK ALAN; mevcut yanıt aynen.
  const priceDefinitions = [...(product.priceDefinitions || [])]
    .filter(d => d && (d.kind === 'SALE' || d.kind === 'PURCHASE' || d.kind === 'PHYSICAL'))
    .sort((a, b) => String(b.validFrom).localeCompare(String(a.validFrom)))
    .map(d => ({ id: d.id, kind: d.kind, amount: d.amount, currency: d.currency, validFrom: d.validFrom }));
  return {
    unit: product.unit,
    currency: normalizeCurrency(product.currency),
    purchasePrice: variant?.purchasePrice ?? product.purchasePrice,
    salePrice: variant?.salePrice ?? product.salePrice,
    salePrices: lists.filter(list => list.active !== false && isOwnedBy(list, tenantId) && entries.has(list.id))
      .sort((a, b) => (a.sortOrder ?? 100) - (b.sortOrder ?? 100) || a.name.localeCompare(b.name, 'tr'))
      .map(({ id, name }) => {
        const { salePrice, discountRate } = entries.get(id)!;
        return { priceListId: id, name, salePrice, discountRate };
      }),
    priceDefinitions,
  };
}

// Aynı fatura gününde son kayıt, belgenin içinde ise son eşleşen satır kazanır.
export function lastProductPrices(invoices: Invoice[], tenantId: string, productId: string, variantId?: string, customerId?: string) {
  const history: NonNullable<ProductPricing['history']> = { all: {}, customer: {} };
  const keys = { all: { sale: '', purchase: '' }, customer: { sale: '', purchase: '' } };
  for (const invoice of invoices) {
    const direction = invoice.type === 'PURCHASE' ? 'purchase'
      : invoice.type === 'SALES' || invoice.type === 'RETAIL_POS' ? 'sale' : undefined;
    if (!direction || !invoice.date || invoice.isDeleted || invoice.status === 'DRAFT' || invoice.status === 'CANCELLED'
      || invoice.invoiceCategory === 'IADE' || invoice.eInvoiceStatus === 'CANCELLED' || invoice.eInvoiceStatus === 'REJECTED'
      || invoice.commercialResponseStatus === 'REJECTED' || !isOwnedBy(invoice, tenantId)
      || !inWarehouseScope(tenantId, invoice.warehouseId)) continue;

    const sameCustomer = !!customerId && invoice.customerId === customerId;
    const key = [invoice.date.slice(0, 10), invoice.createdAt || invoice.date, invoice.invoiceNo, invoice.id].join('|');
    if (key <= keys.all[direction] && (!sameCustomer || key <= keys.customer[direction])) continue;
    const item = invoice.items?.findLast(row => row.productId === productId && (row.variantId || undefined) === variantId
      && row.quantity > 0 && Number.isFinite(row.unitPrice) && row.unitPrice >= 0);
    if (!item) continue;
    const price = {
      unitPrice: item.unitPrice, unit: item.unit, currency: invoice.currency || 'TRY',
      vatIncluded: !!item.vatIncluded, vatRate: item.vatRate,
      date: invoice.date, invoiceNo: invoice.invoiceNo, customerTitle: invoice.customerTitle,
    };
    const store = (scope: keyof typeof history, field: keyof LastPrices) => {
      if (key <= keys[scope][field]) return;
      keys[scope][field] = key;
      history[scope][field] = price;
    };
    store('all', direction);
    if (sameCustomer) store('customer', direction);
  }
  return history;
}
