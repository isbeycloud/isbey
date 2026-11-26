import type { Product } from '../../../types';

export function StockVariantSelect({ product, value, onChange }: {
  product?: Product;
  value: string;
  onChange: (id: string) => void;
}) {
  if (!product?.variants?.length) return null;
  return <label className="form-group">Varyant
    <select className="form-select" value={value} required onChange={e => onChange(e.target.value)}>
      <option value="">Varyant seçin</option>
      {product.variants.filter(variant => variant.active !== false).map(variant =>
        <option key={variant.id} value={variant.id}>{variant.name}</option>)}
    </select>
  </label>;
}
