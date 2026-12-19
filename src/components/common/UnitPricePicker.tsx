import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { api } from '../../services/api';
import type { LastPrices, LastUnitPrice, ProductPricing } from '../../types/productPricing';
import { formatUnitLabel } from '../../utils/unitDisplay';
import './ProductPricing.css';

type PriceLine = {
  productId: string; variantId?: string; productName: string; unit: string; vatIncluded?: boolean;
  unitPrice: number; vatRate: number; priceListId?: string; discount1: number;
};

export type SelectedPrice = { unitPrice: number; priceListId?: string; discount1: number; priceLocked: true };
interface Props {
  item: PriceLine;
  customerId?: string;
  currency?: string;
  exchangeRate?: number;
  disabled?: boolean;
  onSelect: (price: SelectedPrice) => void;
  children: ReactNode;
}

function money(value: number, currency: string) {
  return value.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 6 }) + (currency === 'TRY' ? ' ₺' : ' ' + currency);
}

export function UnitPricePicker({ children, ...props }: Props) {
  const [open, setOpen] = useState(false);
  return <div className="unit-price-input">
    {children}
    <button type="button" title="Fiyatlar ve son işlemler" aria-label={`${props.item.productName} için fiyat seç`}
      aria-haspopup="dialog" disabled={props.disabled} onClick={() => setOpen(true)}>
      <ChevronDown size={15} />
    </button>
    {open && createPortal(<PriceDialog {...props} key={JSON.stringify([props.item.productId, props.item.variantId, props.customerId, props.currency])}
      close={() => setOpen(false)} />, document.body)}
  </div>;
}

function PriceDialog({ item, customerId, currency = 'TRY', exchangeRate, onSelect, close }: Omit<Props, 'children'> & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [data, setData] = useState<ProductPricing>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  // 2026-12-19: GÜNLÜK DÖVİZ KURU — farklı para birimindeki fiyat seçenekleri
  // (örn. USD tanımlı satış fiyatı, TL belge) günlük TCMB kuruyla çevrilebilir.
  // Kur alınamazsa seçenek KİLİTLİ kalır (kur UYDURULMAZ).
  const [rates, setRates] = useState<Record<string, number | null>>({});
  const targetCurrency = (currency || 'TRY').toUpperCase();

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    api.getProductPrices(item.productId, { variantId: item.variantId, customerId }, controller.signal)
      .then(response => { if (!controller.signal.aborted) setData(response); })
      .catch(err => { if (!controller.signal.aborted) setError(err.message || 'Fiyatlar yüklenemedi.'); });
    return () => controller.abort();
  }, [item.productId, item.variantId, customerId, attempt]);

  // Fiyat verisindeki döviz cinsleri + hedef para birimi (TRY değilse) için günlük kur.
  useEffect(() => {
    if (!data) return;
    const needed = new Set<string>();
    const add = (c?: string) => { const u = (c || '').toUpperCase(); if (u && u !== 'TRY') needed.add(u); };
    add(data.currency);
    (data.priceDefinitions || []).forEach(d => add(d.currency));
    if (data.history) for (const scope of [data.history.all, data.history.customer]) {
      add(scope.purchase?.currency); add(scope.sale?.currency);
    }
    if (exchangeRate !== undefined) needed.delete(targetCurrency);
    else add(targetCurrency);
    let active = true;
    for (const code of needed) {
      void api.getDailyExchangeRate(code, 'SatisKur')
        .then(r => r.success && r.currency === code && r.rate != null && Number.isFinite(r.rate) && r.rate > 0 ? r.rate : null)
        .catch(() => null)
        .then(rate => { if (active) setRates(prev => ({ ...prev, [code]: rate })); });
    }
    return () => { active = false; };
  }, [data, targetCurrency, exchangeRate]);

  const rateOf = (code: string): number | null | undefined => {
    const u = code.toUpperCase();
    if (u === 'TRY') return 1;
    if (u === targetCurrency && exchangeRate !== undefined) return Number.isFinite(exchangeRate) && exchangeRate > 0 ? exchangeRate : null;
    return rates[u];
  };
  const unit = formatUnitLabel(item.unit, '');
  const option = (label: string, value: number, sourceUnit: string, sourceCurrency: string,
    details?: string, priceListId?: string, discount = 0, key?: string) => {
    const differentUnit = !sourceUnit || formatUnitLabel(sourceUnit, '').toLocaleLowerCase('tr') !== unit.toLocaleLowerCase('tr');
    const src = (sourceCurrency || 'TRY').toUpperCase();
    const sameCurrency = src === targetCurrency;
    let converted: number | null = null;
    let reason = '';
    if (differentUnit) reason = 'Farklı birim';
    else if (!Number.isFinite(value) || value < 0 || discount < 0 || discount > 100) reason = 'Geçersiz fiyat';
    else if (!sameCurrency) {
      const fromRate = rateOf(src); const toRate = rateOf(targetCurrency);
      if (fromRate === undefined || toRate === undefined) reason = 'Kur yükleniyor…';
      else if (fromRate == null || toRate == null) reason = 'Günlük kur alınamadı';
      else {
        const result = Math.round(value * fromRate / toRate * 1e6) / 1e6;
        if (Number.isFinite(result)) converted = result;
        else reason = 'Geçersiz dönüşüm';
      }
    }
    const finalValue = sameCurrency ? value : converted ?? value;
    return <button type="button" key={key || priceListId || label} disabled={!!reason} className="price-option" onClick={() => {
      onSelect({ unitPrice: finalValue, priceListId, discount1: discount, priceLocked: true });
      close();
    }}>
      <span>{label}{details && <small>{details}</small>}{reason && <small>{reason}</small>}</span>
      <strong>{Number.isFinite(value) ? money(value, src) : '—'}
        {!sameCurrency && converted != null && <small>≈ {money(converted, targetCurrency)} ({targetCurrency !== 'TRY' && exchangeRate !== undefined ? 'belge kuru' : 'günlük kur'})</small>}
        {differentUnit && <small>{formatUnitLabel(sourceUnit, 'Birim yok')}</small>}
        {!!discount && <small>%{discount} iskonto</small>}
      </strong>
      <ChevronRight size={15} />
    </button>;
  };
  const last = (label: string, price?: LastUnitPrice) => {
    if (!price) return <div className="price-empty">{label}<span>Kayıt yok</span></div>;
    let value = price.unitPrice;
    // KDV dahil perakende satırı ve hariç fatura arasında aynı tutarı iki kez vergileme.
    if (price.vatIncluded !== !!item.vatIncluded) {
      value = price.vatIncluded ? value / (1 + price.vatRate / 100) : value * (1 + Number(item.vatRate) / 100);
      value = Number(value.toFixed(6));
    }
    const date = price.date.slice(0, 10).split('-').reverse().join('.');
    return option(label, value, price.unit, price.currency, [price.customerTitle, date, price.invoiceNo].filter(Boolean).join(' · '));
  };
  const history = (label: string, prices: LastPrices) => <section aria-label={label}>
    <h3>{label}</h3>
    {last('Son satın alma', prices.purchase)}
    {last('Son satış', prices.sale)}
  </section>;
  // 2026-12-17: Logo Cloud "Tanımlı satış/satınalma fiyatı" — ürün kartındaki
  // tarihli/dövizli fiyat tanımları fiyat seçicide listelenir (daha önce yalnız
  // otomatik çözümlemede görünüyordu). Seçilince satıra o tutar yazılır.
  const kindLabel = (kind: string) => kind === 'PURCHASE' ? 'Tanımlı satınalma fiyatı' : kind === 'SALE' ? 'Tanımlı satış fiyatı' : 'Fiziksel maliyet (elle tanımlı)';
  const definitions = (data?.priceDefinitions || []);
  return <dialog className="unit-price-dialog" ref={dialog} aria-labelledby={title}
    onKeyDown={event => event.stopPropagation()} onCancel={close}
    onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) close(); }}>
    <div className="modal-header">
      <div>
        <h2 className="modal-title" id={title}>{item.productName} · Fiyat seç</h2>
        <small>{targetCurrency === 'TRY' ? 'TL' : targetCurrency} / {unit} · KDV {item.vatIncluded ? 'dahil' : 'hariç'} · İskonto öncesi</small>
      </div>
      <button type="button" className="modal-close-btn" onClick={close} aria-label="Fiyatları kapat"><X size={18} /></button>
    </div>
    <div className="price-options">
      {error ? <p role="alert">{error} <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAttempt(n => n + 1)}>Tekrar dene</button></p>
        : !data ? <p role="status">Fiyatlar yükleniyor…</p> : <>
          <section aria-label="Ürün kartı">
            <h3>Ürün kartı</h3>
            {option('Satın alma fiyatı', data.purchasePrice, data.unit, data.currency)}
            {option('Satış fiyatı', data.salePrice, data.unit, data.currency)}
            {data.salePrices.map(entry => option(entry.name, entry.salePrice, data.unit, 'TRY', undefined, entry.priceListId, entry.discountRate))}
          </section>
          {definitions.length > 0 && <section aria-label="Tanımlı fiyatlar">
            <h3>Tanımlı fiyatlar</h3>
            {definitions.map(d => option(kindLabel(d.kind), d.amount, data.unit, d.currency, `Geçerlilik: ${d.validFrom.slice(0, 10).split('-').reverse().join('.')} · ${d.currency}`, undefined, 0, d.id))}
          </section>}
          {data.history ? <>
            {customerId ? history('Bu müşteri', data.history.customer)
              : <p>Bu müşterinin son fiyatlarını görmek için önce bir cari seçin.</p>}
            {history('Tüm müşteriler', data.history.all)}
          </> : <p>Fiyat geçmişi için fatura görüntüleme yetkisi gerekir.</p>}
          <small>Seçilen fiyat ve varsa liste iskontosu satıra uygulanır. Geçmiş faturaların iskontoları aktarılmaz. Kaynak döviz günlük TCMB kuruyla TL’ye çevrilir. Dövizli faturada hedef para birimi için belge kuru kullanılır.</small>
        </>}
    </div>
  </dialog>;
}
