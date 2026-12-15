import type { ProductPriceDefinition } from '../../types/productPricing';
import { priceCurrencies } from '../../types/productPricing';

export function ProductPriceDefinitions({ value, onChange }: { value: ProductPriceDefinition[]; onChange: (value: ProductPriceDefinition[]) => void }) {
  const patch = (id: string, changes: Partial<ProductPriceDefinition>) => onChange(value.map(row => row.id === id ? { ...row, ...changes } : row));
  return <section aria-labelledby="product-price-definitions" style={{ marginBlock: 24 }}>
    <h3 id="product-price-definitions">Tarihli ve dövizli fiyat tanımları</h3>
    <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>Bu fiyatlar seçtiğiniz para biriminde saklanır. Mevcut TL taban fiyatları ayrıca korunur.</p>
    {value.map((row, index) => <div key={row.id} className="form-grid-3" style={{ paddingBlock: 12, borderBottom: '1px solid var(--border-color)' }}>
      <label className="form-label">Fiyat türü {index + 1}<select aria-label={`Fiyat türü ${index+1}`} className="form-select" value={row.kind} onChange={e => patch(row.id, { kind: e.target.value as ProductPriceDefinition['kind'] })}><option value="PURCHASE">Tanımlı satınalma fiyatı</option><option value="SALE">Tanımlı satış fiyatı</option><option value="PHYSICAL">Fiziksel maliyet (elle tanımlı)</option></select></label>
      <label className="form-label">Tutar {index + 1}<input className="form-input" type="number" min="0" step="0.000001" required value={Number.isFinite(row.amount) ? row.amount : ''} onChange={e => patch(row.id, { amount: e.target.valueAsNumber })} /></label>
      <label className="form-label">Para birimi {index + 1}<select aria-label={`Para birimi ${index+1}`} className="form-select" value={row.currency} onChange={e => patch(row.id, { currency: e.target.value as ProductPriceDefinition['currency'] })}>{priceCurrencies.map(currency => <option key={currency} value={currency}>{currency === 'TRY' ? 'TRY — Türk Lirası' : currency}</option>)}</select></label>
      <label className="form-label">Geçerlilik başlangıcı {index + 1}<input className="form-input" required type="date" value={row.validFrom} onChange={e => patch(row.id, { validFrom: e.target.value })} /></label>
      <button type="button" className="btn btn-secondary" onClick={() => onChange(value.filter(item => item.id !== row.id))} aria-label={`Fiyat tanımını kaldır ${index + 1}`}>Kaldır</button>
    </div>)}
    <button type="button" className="btn btn-secondary" style={{ marginTop: 12 }} disabled={value.length >= 100} onClick={() => onChange([...value, { id: crypto.randomUUID(), kind: 'SALE', amount: 0, currency: 'USD', validFrom: new Date().toISOString().slice(0, 10) }])}>Fiyat tanımı ekle</button>
  </section>;
}
