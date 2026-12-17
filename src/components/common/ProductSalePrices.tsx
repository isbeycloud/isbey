import { useEffect, useState } from 'react';
import { Plus, Star, X } from 'lucide-react';
import type { PriceList, Product, ProductPriceEntry } from '../../types';
import { api } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import './ProductPricing.css';

type PriceInput = { name: string; salePrice: number | ''; discountRate: number | '' };
const empty = (): PriceInput => ({ name: '', salePrice: '', discountRate: '' });

export function useProductSalePrices(isOpen: boolean, product?: Product | null) {
  const [lists, setLists] = useState<PriceList[]>([]);
  const [existing, setExisting] = useState<Record<string, PriceInput>>({});
  const [extra, setExtra] = useState<PriceInput[]>([]);
  const { showToast } = useToast();
  const { user } = useAuth();
  const canCreate = user?.permissionCodes?.some(code => ['*', 'products.*', 'products.create'].includes(code));

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setLists([]);
    setExtra([]);
    setExisting(Object.fromEntries((product?.salePrices || []).map(entry => [entry.priceListId, {
      name: '', salePrice: entry.salePrice, discountRate: entry.discountRate ?? '',
    }])));
    api.getPriceLists({ activeOnly: true }).then(response => {
      if (active) setLists(response.priceLists);
    }).catch(() => { if (active) showToast('Fiyat listeleri yüklenemedi. Kayıtlı fiyatlar korunacak.', 'warning'); });
    return () => { active = false; };
  }, [isOpen, product, showToast]);

  const build = (basePrice: number | '') => {
    const salePrices: ProductPriceEntry[] = [];
    const newSalePrices: { name: string; salePrice: number; discountRate?: number }[] = [];
    const names = new Set(lists.map(list => list.name.toLocaleLowerCase('tr')));
    const invalid = (message: string) => { showToast(message, 'warning'); return null; };
    for (const [id, row] of [...Object.entries(existing), ...extra.map(row => ['', row] as const)]) {
      if (id && row.salePrice === '') continue;
      const name = row.name.trim();
      if (!id && !name) return invalid('Yeni satış fiyatına bir ad verin.');
      if (!id && names.has(name.toLocaleLowerCase('tr'))) return invalid(`“${name}” zaten var. Mevcut fiyat satırını kullanın.`);
      if (row.salePrice === '' || !Number.isFinite(row.salePrice) || row.salePrice < 0) return invalid('Geçerli bir satış fiyatı girin.');
      const discountRate = row.discountRate === '' ? undefined : row.discountRate;
      if (discountRate !== undefined && (!Number.isFinite(discountRate) || discountRate < 0 || discountRate > 100)) {
        return invalid('İskonto 0 ile 100 arasında olmalı.');
      }
      if (id) {
        const original = product?.salePrices?.find(entry => entry.priceListId === id);
        salePrices.push({ ...original, priceListId: id, salePrice: row.salePrice, discountRate });
      } else {
        names.add(name.toLocaleLowerCase('tr'));
        newSalePrices.push({ name, salePrice: row.salePrice, discountRate });
      }
    }
    if (basePrice !== '' && (!Number.isFinite(basePrice) || basePrice < 0)) return invalid('Geçerli bir taban satış fiyatı girin.');
    const active = new Set(lists.map(list => list.id));
    const alternatives = [...salePrices.filter(row => active.has(row.priceListId)), ...newSalePrices];
    const salePrice = basePrice === '' && alternatives.length ? Math.min(...alternatives.map(row => row.salePrice)) : Number(basePrice);
    return { salePrice, salePrices, newSalePrices };
  };

  const fields = (row: PriceInput, index: number, list?: PriceList) => {
    const label = list?.name ?? `Yeni fiyat ${index + 1}`;
    const change = (patch: Partial<PriceInput>) => {
      if (list) setExisting(prev => ({ ...prev, [list.id]: { ...row, ...patch } }));
      else setExtra(prev => prev.map((value, i) => i === index ? { ...value, ...patch } : value));
    };
    return <div key={list?.id ?? `new-${index}`} className="sale-price-row">
      {list ? <span>{list.name} {list.isDefault && <Star size={12} aria-label="Varsayılan liste" />}</span>
        : <input className="form-input" placeholder="Örn. Toptan" aria-label={`Fiyat adı ${index + 1}`} value={row.name}
            onChange={event => change({ name: event.target.value })} />}
      <input type="number" step="any" min="0" className="form-input" placeholder="—" aria-label={`${label} satış fiyatı`}
        value={row.salePrice} onChange={event => change({ salePrice: event.target.value === '' ? '' : event.target.valueAsNumber })} />
      <input type="number" step="any" min="0" max="100" className="form-input" placeholder="—" aria-label={`${label} iskonto oranı`}
        value={row.discountRate} onChange={event => change({ discountRate: event.target.value === '' ? '' : event.target.valueAsNumber })} />
      <button type="button" className="btn btn-sm" aria-label={`${label} fiyatını kaldır`} disabled={!!list && row.salePrice === '' && row.discountRate === ''}
        onClick={() => list ? change(empty()) : setExtra(prev => prev.filter((_, i) => i !== index))}><X size={14} /></button>
    </div>;
  };

  const editor = (canCreate || lists.length > 0) && <section className="sale-price-editor">
    <div className="sale-price-title">
      <strong>Satış fiyat listeleri</strong>
      {canCreate && <button className="btn btn-secondary btn-sm" type="button" onClick={() => setExtra(prev => [...prev, empty()])}>
        <Plus size={14} /> Satış fiyatı ekle
      </button>}
    </div>
    {!!(lists.length || extra.length) && <>
      <div className="sale-price-row sale-price-labels"><span>Liste adı</span><span>Fiyat (TL)</span><span>İskonto (%)</span></div>
      {lists.map((list, i) => fields(existing[list.id] ?? empty(), i, list))}
      {extra.map((row, i) => fields(row, i))}
    </>}
    <small>{extra.length ? 'Yeni listeler ürünle birlikte kaydedilir ve diğer ürünlerde de kullanılabilir.'
      : 'Bayi veya toptan satış gibi farklı fiyatlar tanımlayabilirsiniz.'}
      {!!(lists.length || extra.length) && ' Taban fiyatı boş bırakırsanız en düşük liste fiyatı kullanılır.'}</small>
  </section>;
  return { editor, build };
}
