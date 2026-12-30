import { defaultWarehouseId } from '../../../utils/defaultWarehouse';
import { ProductPriceDefinitions } from '../../common/ProductPriceDefinitions';
import { validatePriceDefinitions, type ProductPriceDefinition } from '../../../types/productPricing';
import React, { useState, useEffect, useRef } from 'react';
import { Modal } from '../../common/Modal';
import { QuantityInput } from '../../common/QuantityInput';
import type { Product, ProductGroup, ProductVariant, VariantOption, Warehouse } from '../../../types';
import { api } from '../../../services/api';
import { downscaleImageFile } from '../../../utils/imageClient';
import { quantitySubunit, validQuantity } from '../../../utils/quantityUnits';

import { useToast } from '../../../context/ToastContext';
import { useApp } from '../../../context/AppContext';
import { useProductSalePrices } from '../../common/ProductSalePrices';
import { RefreshCw, Upload, X } from 'lucide-react';

interface ProductModalProps {
  isOpen: boolean;
  onClose: () => void;
  productToEdit?: Product | null;
  preferredWarehouseId?: string;
}

export const ProductModal: React.FC<ProductModalProps> = ({ isOpen, onClose, productToEdit, preferredWarehouseId }) => {
  const { showToast } = useToast();
  const { triggerRefresh } = useApp();

  const [priceDefinitions, setPriceDefinitions] = useState<ProductPriceDefinition[]>([]);
  const [groups, setGroups] = useState<ProductGroup[]>([]);
  // 2026-12-16: hiyerarşik ürün kategorileri (Logo Cloud uyarlaması).
  const [categories, setCategories] = useState<Array<{ id: string; name: string; status?: string }>>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const prices = useProductSalePrices(isOpen, productToEdit);
  // 2026-10-12: Sunucuya görsel yükleme durumu.
  const imageFileRef = useRef<HTMLInputElement>(null);
  const [imageUploading, setImageUploading] = useState(false);
  const [imageInfo, setImageInfo] = useState('');
  const [imageUrlDraft, setImageUrlDraft] = useState('');

  // 2026-10-12: VARYANTLAR. Ürünün kullandığı özellikler + varyant satırları.
  // Varyant YOKSA mevcut davranış aynen korunur (tek stok/fiyat/barkod).
  // 2026-12-22: Kalıcı modal-içi hata (toast 4 sn'de kayboluyordu).
  const [formError, setFormError] = useState('');
  const [variantOptions, setVariantOptions] = useState<VariantOption[]>([]);
  const [selectedOptionIds, setSelectedOptionIds] = useState<string[]>([]);
  const [variants, setVariants] = useState<Array<{
    id?: string;
    attributes: Record<string, string>;
    name: string;
    barcode: string;
    currentStock: number | '';
    salePrice: number | '';
  }>>([]);

  const initialForm = {
    code: '',
    barcode: '',
    name: '',
    groupId: '',
    unit: 'Adet',
    purchasePrice: 0,
    salePrice: '' as number | '',
    vatRate: 20,
    criticalStock: 5,
    initialStock: 0,
    warehouseId: '',
    description: '',
    imageUrl: '',
    categoryId: '',
    brand: '',
    model: '',
    sku: '',
    trackSerial: false,
    trackLot: false,
    allowNegativeStockSale: false,
    // 2026-12-17: raf ömrü (gün) — SKT önerisi = üretim tarihi + raf ömrü.
    shelfLifeDays: '' as string | number,
    // 2026-12-17: Ürün oranları (Logo Cloud "Oranlar" sekmesi uyarlaması) — boş = uygulanmaz.
    withholdingRate: '' as string | number,
    discount1: '' as string | number,
    discount2: '' as string | number,
    discount3: '' as string | number,
    discount4: '' as string | number,
    discount5: '' as string | number,
    vatExempt: false,
  };
  const [formData, setFormData] = useState(initialForm);

  useEffect(() => {
    if (isOpen) {
      loadMeta();
      setPriceDefinitions(productToEdit?.priceDefinitions || []);
      if (productToEdit) {
        setFormData({
          code: productToEdit.code,
          barcode: productToEdit.barcode,
          name: productToEdit.name,
          groupId: productToEdit.groupId,
          unit: productToEdit.unit,
          purchasePrice: productToEdit.purchasePrice,
          salePrice: productToEdit.salePrice,
          vatRate: productToEdit.vatRate,
          criticalStock: productToEdit.criticalStock,
          initialStock: productToEdit.currentStock,
          warehouseId: productToEdit.warehouseId,
          description: productToEdit.description || '',
          imageUrl: productToEdit.imageUrl || '',
          categoryId: productToEdit.categoryId || '',
          brand: productToEdit.brand || '',
          model: productToEdit.model || '',
          sku: productToEdit.sku || '',
          trackSerial: productToEdit.trackSerial === true,
          trackLot: productToEdit.trackLot === true,
          allowNegativeStockSale: productToEdit.allowNegativeStockSale === true,
          shelfLifeDays: productToEdit.shelfLifeDays ?? '',
          withholdingRate: productToEdit.withholdingRate ?? '',
          discount1: productToEdit.discount1 ?? '',
          discount2: productToEdit.discount2 ?? '',
          discount3: productToEdit.discount3 ?? '',
          discount4: productToEdit.discount4 ?? '',
          discount5: productToEdit.discount5 ?? '',
          vatExempt: productToEdit.vatExempt === true,
        });
      } else {
        setFormData(initialForm);
        setSelectedOptionIds([]);
        setVariants([]);
        generateRandomBarcode();
      }
      setImageInfo('');
      setImageUrlDraft(productToEdit?.imageUrl && !productToEdit.imageUrl.startsWith('/uploads/') ? productToEdit.imageUrl : '');
    }
  }, [isOpen, productToEdit]);

  const loadMeta = async () => {
    try {
      const [metaRes, variantRes, categoryRes] = await Promise.all([
        api.getProductMeta(),
        // Varyant özelliği yükleme hatası ürün kaydını ENGELLEMEZ.
        api.getVariantOptions({ activeOnly: true }).catch(() => ({ success: false as const, variantOptions: [] as VariantOption[] })),
        // 2026-12-16: kategori listesi hatası ürün kaydını engellemez (opsiyonel alan).
        api.getProductCategories().catch(() => ({ success: false as const, categories: [] as Array<{ id: string; name: string; status?: string }> })),
      ]);
      if (categoryRes.success) setCategories((categoryRes.categories || []).filter((c: { status?: string }) => c.status !== 'PASSIVE'));
      if (metaRes.success) {
        setGroups(metaRes.groups);
        setWarehouses(metaRes.warehouses);
        if (!productToEdit) {
          setFormData(prev => ({
            ...prev,
            groupId: metaRes.groups[0]?.id || '',
            warehouseId: defaultWarehouseId(metaRes.warehouses, preferredWarehouseId),
          }));
        }
      }
      if (variantRes.success) {
        setVariantOptions(variantRes.variantOptions);
        // Düzenlemede ürünün özellik + varyant seçimini forma yükle.
        if (productToEdit) {
          setSelectedOptionIds(productToEdit.variantOptionIds || []);
          setVariants(
            (productToEdit.variants || []).map(v => ({
              id: v.id,
              attributes: Object.fromEntries(v.attributes.map(a => [a.optionId, a.valueId])),
              name: v.name,
              barcode: v.barcode || '',
              currentStock: v.currentStock,
              salePrice: v.salePrice ?? '',
            }))
          );
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  /**
   * 2026-10-12: Seçili özelliklerden TÜM kombinasyonları üretir.
   * Mevcut varyant satırları (aynı kombinasyon) KORUNUR — fiyat/stok girilmiş
   * satırlar özellik değişince kaybolmaz. Yeni kombinasyonlar boş satır olur.
   */
  const generateVariants = () => {
    const selected = variantOptions.filter(o => selectedOptionIds.includes(o.id) && o.values.length > 0);
    if (selected.length === 0) {
      setVariants([]);
      return;
    }
    const combos: Array<Record<string, string>> = [{}];
    for (const opt of selected) {
      const next: Array<Record<string, string>> = [];
      for (const base of combos) {
        for (const val of opt.values) {
          next.push({ ...base, [opt.id]: val.id });
        }
      }
      combos.splice(0, combos.length, ...next);
    }
    if (combos.length > 200) {
      showToast(`Çok fazla kombinasyon (${combos.length}). En fazla 200 varyant oluşturulabilir.`, 'warning');
      return;
    }
    const keyOf = (attrs: Record<string, string>) =>
      selected.map(o => `${o.id}=${attrs[o.id] || ''}`).join('|');
    const existingByKey = new Map(variants.map(v => [keyOf(v.attributes), v]));
    const valueName = (optionId: string, valueId: string) =>
      variantOptions.find(o => o.id === optionId)?.values.find(v => v.id === valueId)?.name || '';

    setVariants(
      combos.map(attrs => {
        const key = keyOf(attrs);
        const existing = existingByKey.get(key);
        if (existing) return existing;
        return {
          attributes: attrs,
          name: selected.map(o => valueName(o.id, attrs[o.id])).filter(Boolean).join(' / '),
          barcode: '',
          currentStock: '' as number | '',
          salePrice: '' as number | '',
        };
      })
    );
  };

  const updateVariant = (index: number, patch: Partial<{ name: string; barcode: string; currentStock: number | ''; salePrice: number | '' }>) => {
    setVariants(prev => prev.map((v, i) => (i === index ? { ...v, ...patch } : v)));
  };

  const removeVariantRow = (index: number) => {
    setVariants(prev => prev.filter((_, i) => i !== index));
  };

  /**
   * 2026-10-12: Formdaki varyantları gövdeye çevirir. Eksik seçimli satır
   * ATLANIR (sessizce bozuk varyant yazılmaz). Varyant yoksa undefined döner
   * — sunucu ürünü varyantsız kabul eder.
   */
  const buildVariants = (): ProductVariant[] | undefined => {
    if (selectedOptionIds.length === 0 || variants.length === 0) return undefined;
    const out: ProductVariant[] = [];
    for (const v of variants) {
      const attrs = selectedOptionIds
        .map(optionId => ({ optionId, valueId: v.attributes[optionId] || '' }))
        .filter(a => a.valueId);
      if (attrs.length !== selectedOptionIds.length) continue;
      const stock = v.currentStock === '' ? 0 : Number(v.currentStock);
      const price = v.salePrice === '' ? undefined : Number(v.salePrice);
      out.push({
        ...productToEdit?.variants?.find(original => original.id === v.id),
        id: v.id || `var-${Date.now()}-${out.length}`,
        attributes: attrs,
        name: v.name.trim() || attrs.map(a => {
          const opt = variantOptions.find(o => o.id === a.optionId);
          return opt?.values.find(val => val.id === a.valueId)?.name || '';
        }).filter(Boolean).join(' / '),
        barcode: v.barcode.trim() || undefined,
        currentStock: Number.isFinite(stock) ? Math.max(0, stock) : 0,
        salePrice: price !== undefined && Number.isFinite(price) ? price : undefined,
        active: true,
      });
    }
    return out.length > 0 ? out : undefined;
  };

  const generateRandomBarcode = () => {
    const random10 = Math.floor(1000000000 + Math.random() * 9000000000);
    setFormData(prev => ({ ...prev, barcode: `869${random10}` }));
  };

  /**
   * 2026-10-12: Dosya seçilince önce İSTEMCİDE küçültülür (en uzun kenar
   * 1200px, JPEG 0.82), sonra sunucuya yüklenir. Böylece 8 MB'lık telefon
   * fotoğrafı ~150-300 KB olarak gider: hem yükleme hızlı hem disk korunur.
   * Küçültme başarısız olursa (canvas yoksa) ORİJİNAL dosya gönderilir —
   * sunucu 5 MB/4096px kapılarını zaten zorlar.
   */
  const handleImageFile = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      showToast('Yalnız görsel dosyası seçin (JPG, PNG, WebP, GIF).', 'warning');
      return;
    }
    setImageUploading(true);
    setImageInfo('');
    try {
      let toUpload: File = file;
      let note = '';
      try {
        const result = await downscaleImageFile(file, 1200, 0.82);
        toUpload = result.file;
        if (result.resized) {
          note = ` (${result.originalWidth}×${result.originalHeight} → ${result.width}×${result.height} küçültüldü)`;
        }
      } catch {
        // Canvas kullanılamazsa orijinal gönderilir; sunucu kapıları korur.
      }
      const res = await api.uploadProductImage(toUpload);
      setFormData(prev => ({ ...prev, imageUrl: res.url }));
      setImageUrlDraft('');
      const kb = Math.round(toUpload.size / 1024);
      setImageInfo(`Yüklendi: ${kb} KB${note}`);
      showToast(res.message, 'success');
    } catch (err: any) {
      showToast(err.message || 'Görsel yüklenemedi.', 'error');
    } finally {
      setImageUploading(false);
    }
  };

  /** Görseli formdan kaldırır; sunucudaki dosyayı da siler (kullanılmıyorsa). */
  const handleRemoveImage = async () => {
    const url = formData.imageUrl;
    setFormData(prev => ({ ...prev, imageUrl: '' }));
    setImageUrlDraft('');
    setImageInfo('');
    // Sunucuya yüklenmiş dosyaysa sil (dış URL'lere dokunulmaz).
    if (url && url.startsWith('/uploads/')) {
      try {
        await api.deleteProductImage(url);
      } catch {
        // Dosya silinemezse sessiz geç: ürün kaydı yine temiz kalır.
      }
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!formData.name.trim()) {
      const m = 'Lütfen ürün adını giriniz.';
      setFormError(m); showToast(m, 'warning');
      return;
    }
    if (quantitySubunit(formData.unit) && ((!productToEdit && formData.initialStock !== 0 && !validQuantity(formData.initialStock, formData.unit)) ||
      variants.some(variant => Number(variant.currentStock) !== 0 && !validQuantity(variant.currentStock, formData.unit)))) {
      showToast('Stok miktarını ürünün ana biriminde en fazla üç ondalıkla giriniz.', 'warning');
      return;
    }

    if (!Number.isFinite(formData.purchasePrice) || formData.purchasePrice < 0) {
      showToast('Geçerli bir satın alma fiyatı girin.', 'warning');
      return;
    }
    const payloadPrices = prices.build(formData.salePrice);
    if (!payloadPrices) return;
    const { salePrices, newSalePrices } = payloadPrices;
    if (!payloadPrices.salePrice && !salePrices.length && !newSalePrices.length && !priceDefinitions.some(p => p.kind === 'SALE')) {
      showToast('En az bir satış fiyatı girin (taban fiyat veya bir fiyat listesi).', 'warning');
      return;
    }

    let validatedDefinitions;
    try { validatedDefinitions = validatePriceDefinitions(priceDefinitions); }
    catch (error) { showToast((error as Error).message, 'warning'); return; }
    // 2026-12-17: Oranlar — boş string GÖNDERİLMEZ (mevcut değer korunur).
    const rateOrUndef = (v: string | number) => (v === '' || v === undefined ? undefined : Number(v));
    const { withholdingRate: _wr, discount1: _d1, discount2: _d2, discount3: _d3, discount4: _d4, discount5: _d5, vatExempt: _ve, allowNegativeStockSale: _neg, ...baseForm } = formData;
    const payload = {
      ...baseForm,
      ...(rateOrUndef(formData.withholdingRate) !== undefined ? { withholdingRate: rateOrUndef(formData.withholdingRate) } : {}),
      ...(rateOrUndef(formData.discount1) !== undefined ? { discount1: rateOrUndef(formData.discount1) } : {}),
      ...(rateOrUndef(formData.discount2) !== undefined ? { discount2: rateOrUndef(formData.discount2) } : {}),
      ...(rateOrUndef(formData.discount3) !== undefined ? { discount3: rateOrUndef(formData.discount3) } : {}),
      ...(rateOrUndef(formData.discount4) !== undefined ? { discount4: rateOrUndef(formData.discount4) } : {}),
      ...(rateOrUndef(formData.discount5) !== undefined ? { discount5: rateOrUndef(formData.discount5) } : {}),
      ...(formData.vatExempt ? { vatExempt: true } : {}),
      // 2026-12-30: Eksiden satış tiki — düzenlemede kapatılabilir diye her zaman gönderilir.
      allowNegativeStockSale: formData.allowNegativeStockSale === true,
      // 2026-12-17: raf ömrü (gün). Boş = öneri yok; düzenlemede boşaltmak için null.
      shelfLifeDays: rateOrUndef(formData.shelfLifeDays) !== undefined ? rateOrUndef(formData.shelfLifeDays) : (productToEdit ? null : undefined),
      priceDefinitions: validatedDefinitions,
      ...payloadPrices,
      // 2026-10-12: Varyantlar. Özellik seçilmediyse alanlar gönderilmez —
      // sunucu ürünü varyantsız kabul eder (mevcut davranış korunur).
      variantOptionIds: selectedOptionIds.length > 0 ? selectedOptionIds : undefined,
      variants: buildVariants(),
    };

    try {
      if (productToEdit) {
        const res = await api.updateProduct(productToEdit.id, payload);
        if (res.success) {
          showToast(res.message, 'success');
          triggerRefresh();
          onClose();
        }
      } else {
        const res = await api.createProduct(payload);
        if (res.success) {
          showToast(res.message, 'success');
          triggerRefresh();
          onClose();
        }
      }
    } catch (err: any) {
      const m = err?.message || 'Ürün kaydedilemedi.';
      setFormError(m);
      showToast(m, 'error');
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={productToEdit ? `Stok Kartı Düzenle: ${productToEdit.name}` : 'Yeni Stok Kartı Oluştur'}
      size="large"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            İptal
          </button>
          <button type="button" className="btn btn-primary" onClick={handleSubmit}>
            {productToEdit ? 'Güncelle' : 'Kaydet'}
          </button>
        </>
      }
    >
      <form onSubmit={handleSubmit}>
        {formError && (
          <div role="alert" className="alert alert-danger" style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', marginBottom: '10px' }}>
            <span style={{ flex: 1 }}>{formError}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFormError('')}>Kapat</button>
          </div>
        )}
        <div className="form-grid-3">
          <div className="form-group" style={{ gridColumn: 'span 2' }}>
            <label className="form-label required">Ürün / Hizmet Adı</label>
            <input
              type="text"
              className="form-input"
              required
              placeholder="Örn: 27 inç IPS Monitör"
              value={formData.name}
              onChange={e => setFormData({ ...formData, name: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label className="form-label">Stok Kodu</label>
            <input
              type="text"
              className="form-input"
              placeholder="Otomatik: STK-00X"
              value={formData.code}
              onChange={e => setFormData({ ...formData, code: e.target.value })}
            />
          </div>
        </div>

        <div className="form-grid-3">
          <div className="form-group">
            <label className="form-label">Barkod (EAN-13)</label>
            <div style={{ display: 'flex', gap: '4px' }}>
              <input
                type="text"
                className="form-input"
                placeholder="8690000000000"
                value={formData.barcode}
                onChange={e => setFormData({ ...formData, barcode: e.target.value })}
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={generateRandomBarcode}
                title="Yeni Barkod Üret"
              >
                <RefreshCw size={13} />
              </button>
            </div>
          </div>
          <div className="form-group">
            <label className="form-label required">Ürün Grubu / Kategori</label>
            <select
              className="form-select"
              value={formData.groupId}
              onChange={e => setFormData({ ...formData, groupId: e.target.value })}
            >
              {groups.map(g => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Ürün Kategorisi</label>
            <select
              className="form-select"
              aria-label="Ürün kategorisi"
              value={formData.categoryId || ''}
              onChange={e => setFormData({ ...formData, categoryId: e.target.value })}
            >
              <option value="">(Kategori seçilmedi)</option>
              {categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {categories.length === 0 && <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)' }}>Kategori eklemek için Stok → Kategoriler sekmesini kullanın.</span>}
          </div>
        </div>

          {/* 2026-12-16: SINIFLANDIRMA + SERİ/LOT (Logo Cloud uyarlaması) */}

        <div className="form-grid-3">
          <div className="form-group">
              <label className="form-label">Marka</label>
              <input type="text" className="form-input" aria-label="Marka" placeholder="örn. Samsung" value={formData.brand} onChange={e => setFormData({ ...formData, brand: e.target.value })} />
            </div>
          <div className="form-group">
              <label className="form-label">Model</label>
              <input type="text" className="form-input" aria-label="Model" placeholder="örn. S24 Ultra" value={formData.model} onChange={e => setFormData({ ...formData, model: e.target.value })} />
            </div>
          <div className="form-group">
              <label className="form-label">SKU</label>
              <input type="text" className="form-input" aria-label="SKU" placeholder="Stok takip birimi" value={formData.sku} onChange={e => setFormData({ ...formData, sku: e.target.value })} />
            </div>
          </div>

        <div className="form-grid-3">
          <div className="form-group">
              <label className="form-label">Seri Numarası Takibi</label>
              <select className="form-select" aria-label="Seri numarası takibi" value={formData.trackSerial ? 'EVET' : 'HAYIR'} onChange={e => setFormData({ ...formData, trackSerial: e.target.value === 'EVET' })}>
                <option value="HAYIR">Hayır</option>
                <option value="EVET">Evet — her birim için seri no zorunlu</option>
              </select>
            </div>
          <div className="form-group">
              <label className="form-label">Lot Numarası Takibi</label>
              <select className="form-select" aria-label="Lot numarası takibi" value={formData.trackLot ? 'EVET' : 'HAYIR'} onChange={e => setFormData({ ...formData, trackLot: e.target.value === 'EVET' })}>
                <option value="HAYIR">Hayır</option>
                <option value="EVET">Evet — lot no zorunlu, lot bakiyesi izlenir</option>
              </select>
            </div>
          <div className="form-group">
              {/* 2026-12-30: Eksiden satış tiki — işaretliyse yetersiz stokta da satış geçer; işaretsizse satış anında uyarı + kabul istenir. */}
              <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                <input type="checkbox" aria-label="Eksiden satışa izin ver" checked={formData.allowNegativeStockSale === true}
                  onChange={e => setFormData({ ...formData, allowNegativeStockSale: e.target.checked })} />
                <span>Eksiden Satışa İzin Ver</span>
              </label>
              <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Yetersiz stokta da satış yapılmasına izin verir. Seri/lot kuralları yine geçerlidir.</span>
            </div>
          <div className="form-group">
              {/* 2026-12-17: Raf ömrü (gün) — Logo Cloud "Raf Ömrü (gün)":
                  SKT önerisi = üretim tarihi + raf ömrü. Yalnız seri/lot takipli
                  ürünlerde anlamlı; boş bırakılırsa öneri üretilmez. */}
              <label className="form-label">Raf Ömrü (gün)</label>
              <input type="number" min={0} step={1} className="form-input" aria-label="Raf ömrü (gün)"
                placeholder="örn. 365 — boş: öneri yok"
                value={formData.shelfLifeDays}
                onChange={e => setFormData({ ...formData, shelfLifeDays: e.target.value === '' ? '' : Number(e.target.value) })} />
            </div>
          </div>

        <div className="form-grid-3">
          <div className="form-group">
            <label className="form-label required">Birim</label>
            <select
              className="form-select"
              value={formData.unit}
              onChange={e => setFormData({ ...formData, unit: e.target.value })}
            >
              <option value="Adet">Adet</option>
              <option value="Koli">Koli</option>
              <option value="Kg">Kg</option>
              <option value="Paket">Paket</option>
              <option value="Metre">Metre</option>
              <option value="Litre">Litre</option>
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Satın Alma Fiyatı (TL)</label>
            <input
              type="number"
              aria-label="Satın alma fiyatı" min="0" step="any"
              className="form-input"
              value={formData.purchasePrice}
              onChange={e => setFormData({ ...formData, purchasePrice: Number(e.target.value) })}
            />
          </div>
          <div className="form-group">
            {/* 2026-10-12: `required` kaldırıldı — ürün yalnız fiyat listesi
                fiyatlarıyla da tanımlanabilir. Zorunluluk artık "iki kanaldan
                en az biri dolu" biçiminde ve handleSubmit'te denetleniyor. */}
            <label className="form-label">Taban Satış Fiyatı (TL)</label>
            <input
              type="number"
              aria-label="Taban satış fiyatı" min="0" step="any"
              className="form-input"
              value={formData.salePrice}
              onChange={e => setFormData({ ...formData, salePrice: e.target.value === '' ? '' : Number(e.target.value) })}
              style={{ fontWeight: 'bold', color: 'var(--primary)' }}
            />
            <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)' }}>
              Liste fiyatı yoksa geçerli
            </span>
          </div>
        </div>

        <ProductPriceDefinitions value={priceDefinitions} onChange={setPriceDefinitions} />
        {prices.editor}

        {/* 2026-10-12: VARYANTLAR
            Ürünün özelliklerini seçin (Renk, Ebat…), kombinasyonları üretin,
            her varyanta stok + fiyat + barkod girin. Varyantlı üründe ürün
            stoğu = varyant toplamıdır. Özellik seçilmezse bölüm kapalı kalır
            ve ürün varyantsız kaydedilir. */}
        <div className="form-group" style={{ marginTop: '4px' }}>
          <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            Varyantlar
            <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)', fontWeight: 400 }}>
              (isteğe bağlı — örn. Renk × Ebat)
            </span>
          </label>
          {variantOptions.length === 0 ? (
            <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>
              Henüz varyant özelliği tanımlanmadı. Önce Ürünler &gt; Varyantlar sekmesinden özellik ekleyin (örn. Renk, Ebat).
            </span>
          ) : (
            <>
              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '8px' }}>
                {variantOptions.map(opt => {
                  const selected = selectedOptionIds.includes(opt.id);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`btn btn-sm ${selected ? 'btn-primary' : 'btn-secondary'}`}
                      onClick={() => {
                        setSelectedOptionIds(prev =>
                          prev.includes(opt.id) ? prev.filter(id => id !== opt.id) : [...prev, opt.id]
                        );
                      }}
                      title={`${opt.values.length} değer: ${opt.values.map(v => v.name).join(', ')}`}
                    >
                      {opt.name} ({opt.values.length})
                    </button>
                  );
                })}
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={generateVariants}
                  disabled={selectedOptionIds.length === 0}
                  title="Seçili özelliklerden tüm kombinasyonları üret"
                >
                  Kombinasyonları Üret
                </button>
              </div>
              {variants.length > 0 && (
                <div style={{ border: '1px solid var(--border-color)', borderRadius: 'var(--radius-sm)', overflowX: 'auto' }}>
                  <div
                    style={{
                      display: 'grid',
                      minWidth: '520px',
                      gridTemplateColumns: '2fr 1fr 0.7fr 0.9fr 28px',
                      gap: '8px',
                      padding: '5px 8px',
                      background: 'var(--bg-surface-secondary)',
                      fontSize: 'var(--fs-2xs)',
                      fontWeight: 600,
                      color: 'var(--text-muted)',
                    }}
                  >
                    <span>Varyant</span>
                    <span>Barkod</span>
                    <span style={{ textAlign: 'right' }}>Stok</span>
                    <span style={{ textAlign: 'right' }}>Satış Fiyatı (TL)</span>
                    <span />
                  </div>
                  {variants.map((v, i) => (
                    <div
                      key={i}
                      style={{
                        display: 'grid',
                        minWidth: '520px',
                        gridTemplateColumns: '2fr 1fr 0.7fr 0.9fr 28px',
                        gap: '8px',
                        padding: '4px 8px',
                        alignItems: 'center',
                        borderTop: '1px solid var(--border-light)',
                      }}
                    >
                      <input
                        type="text"
                        className="form-input"
                        value={v.name}
                        onChange={e => updateVariant(i, { name: e.target.value })}
                        title={selectedOptionIds.map(optionId => {
                          const opt = variantOptions.find(o => o.id === optionId);
                          const val = opt?.values.find(val => val.id === v.attributes[optionId]);
                          return `${opt?.name}: ${val?.name}`;
                        }).join(' • ')}
                      />
                      <input
                        type="text"
                        className="form-input"
                        placeholder="—"
                        value={v.barcode}
                        onChange={e => updateVariant(i, { barcode: e.target.value })}
                      />
                      <QuantityInput unit={formData.unit} label={`${v.name || 'Varyant'} stok miktarı`} allowZero value={v.currentStock}
                        onChange={value => updateVariant(i, { currentStock: value === '' ? '' : Number(value) })} />
                      <input
                        type="number"
                        step="0.01"
                        className="form-input"
                        style={{ textAlign: 'right' }}
                        placeholder="Taban fiyat"
                        value={v.salePrice}
                        onChange={e => updateVariant(i, { salePrice: e.target.value === '' ? '' : Number(e.target.value) })}
                      />
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => removeVariantRow(i)}
                        title="Varyantı kaldır"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {variants.length > 0 && (
                <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)' }}>
                  {variants.length} varyant • Toplam stok: {variants.reduce((s, v) => s + (Number(v.currentStock) || 0), 0)} • Boş fiyat = taban satış fiyatı geçerli
                </span>
              )}
            </>
          )}
        </div>

        <div className="form-grid-3">
          <div className="form-group">
            <label className="form-label required">KDV Oranı</label>
            <select
              className="form-select"
              value={formData.vatRate}
              onChange={e => setFormData({ ...formData, vatRate: Number(e.target.value) })}
            >
              <option value="0">%0</option>
              <option value="1">%1</option>
              <option value="10">%10</option>
              <option value="20">%20</option>
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">Kritik Stok Uyarısı</label>
            <input
              type="number"
              className="form-input"
              value={formData.criticalStock}
              onChange={e => setFormData({ ...formData, criticalStock: Number(e.target.value) })}
            />
          </div>

          {!productToEdit && (
            <div className="form-group">
              <label className="form-label">Açılış Devir Stoğu</label>
              <QuantityInput unit={formData.unit} label="Açılış Devir Stoğu" allowZero value={formData.initialStock}
                onChange={value => setFormData({ ...formData, initialStock: Number(value) })} />
            </div>
          )}

          <div className="form-group" style={{ gridColumn: !productToEdit ? 'span 3' : undefined }}>
            <label className="form-label" htmlFor="product-home-warehouse">Ana Depo</label>
            <select
              id="product-home-warehouse"
              className="form-select"
              value={formData.warehouseId}
              onChange={e => setFormData({ ...formData, warehouseId: e.target.value })}
            >
              <option value="">{warehouses.length ? 'Depo seçin' : 'Erişilebilir depo yok'}</option>
              {warehouses.map(w => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* 2026-10-12: ÜRÜN GÖRSELİ — SUNUCUYA YÜKLEME
            Dış URL yerine dosya seçilir; sunucu `data/uploads/products/`
            altına kaydeder. Yükleme ÖNCESİ istemcide küçültülür (en uzun kenar
            1200px, JPEG kalite 0.82): hem disk hem bant genişliği korunur.
            Eski dış URL'ler hâlâ çalışır (geriye dönük uyum). */}
        <div className="form-group">
          <label className="form-label">Ürün Görseli</label>
          <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            {formData.imageUrl ? (
              <img
                src={formData.imageUrl}
                alt="Önizleme"
                style={{ width: '48px', height: '48px', borderRadius: '6px', objectFit: 'cover', border: '1px solid var(--border-color)', flexShrink: 0 }}
                onError={(e) => { (e.target as HTMLElement).style.display = 'none'; }}
              />
            ) : null}
            <input
              ref={imageFileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              style={{ display: 'none' }}
              onChange={e => {
                const file = e.target.files?.[0];
                if (file) void handleImageFile(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => imageFileRef.current?.click()}
              disabled={imageUploading}
              title="Bilgisayarınızdan görsel seçin (otomatik küçültülür)"
            >
              <Upload size={13} />
              {imageUploading ? 'Yükleniyor…' : formData.imageUrl ? 'Görseli Değiştir' : 'Görsel Yükle'}
            </button>
            {formData.imageUrl && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleRemoveImage}
                title="Görseli kaldır"
              >
                <X size={12} />
              </button>
            )}
          </div>
          {imageUploading && (
            <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)' }}>
              Görsel küçültülüp yükleniyor…
            </span>
          )}
          {!formData.imageUrl && (
            <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)' }}>
              Öneri: 1200px altı JPG/PNG. Dış URL de yapıştırılabilir:
            </span>
          )}
          {!formData.imageUrl && (
            <input
              type="url"
              className="form-input"
              style={{ marginTop: '4px' }}
              placeholder="https://… (isteğe bağlı, dış bağlantı)"
              value={imageUrlDraft}
              onChange={e => setImageUrlDraft(e.target.value)}
              onBlur={() => {
                if (imageUrlDraft.trim()) {
                  setFormData(prev => ({ ...prev, imageUrl: imageUrlDraft.trim() }));
                }
              }}
            />
          )}
          {imageInfo && (
            <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)' }}>
              {imageInfo}
            </span>
          )}
        </div>

        {/* 2026-12-17: ÜRÜN ORANLARI (Logo Cloud "Oranlar" sekmesi uyarlaması).
            Boş bırakılan alan hesaplamayı DEĞİŞTİRMEZ; yalnız bilgi/ön dolgudur. */}
        <div className="form-group" style={{ marginTop: '4px' }}>
          <label className="form-label">Oranlar <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)', fontWeight: 400 }}>(isteğe bağlı — bilgi)</span></label>
          <div className="form-grid-3">
            <div className="form-group">
              <label className="form-label" style={{ fontSize: 'var(--fs-xs)' }}>Tevkifat Oranı (%)</label>
              <input className="form-input" type="number" min="0" max="100" step="any" aria-label="Tevkifat oranı"
                value={formData.withholdingRate} onChange={e => setFormData({ ...formData, withholdingRate: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label" style={{ fontSize: 'var(--fs-xs)' }}>Satır İskontosu 1 (%)</label>
              <input className="form-input" type="number" min="0" max="100" step="any" aria-label="İskonto 1"
                value={formData.discount1} onChange={e => setFormData({ ...formData, discount1: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label" style={{ fontSize: 'var(--fs-xs)' }}>Satır İskontosu 2 (%)</label>
              <input className="form-input" type="number" min="0" max="100" step="any" aria-label="İskonto 2"
                value={formData.discount2} onChange={e => setFormData({ ...formData, discount2: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label" style={{ fontSize: 'var(--fs-xs)' }}>Satır İskontosu 3 (%)</label>
              <input className="form-input" type="number" min="0" max="100" step="any" aria-label="İskonto 3"
                value={formData.discount3} onChange={e => setFormData({ ...formData, discount3: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label" style={{ fontSize: 'var(--fs-xs)' }}>Satır İskontosu 4 (%)</label>
              <input className="form-input" type="number" min="0" max="100" step="any" aria-label="İskonto 4"
                value={formData.discount4} onChange={e => setFormData({ ...formData, discount4: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label" style={{ fontSize: 'var(--fs-xs)' }}>Satır İskontosu 5 (%)</label>
              <input className="form-input" type="number" min="0" max="100" step="any" aria-label="İskonto 5"
                value={formData.discount5} onChange={e => setFormData({ ...formData, discount5: e.target.value })} />
            </div>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: 'var(--fs-xs)', marginTop: '4px', cursor: 'pointer' }}>
            <input type="checkbox" checked={formData.vatExempt} onChange={e => setFormData({ ...formData, vatExempt: e.target.checked })} />
            <span>KDV Uygulanmaz (bilgi)</span>
          </label>
        </div>

        <div className="form-group">
          <label className="form-label">Ürün Açıklaması / Özellikler</label>
          <textarea
            className="form-textarea"
            rows={2}
            placeholder="Teknik özellikler, model veya raf bilgisi"
            value={formData.description}
            onChange={e => setFormData({ ...formData, description: e.target.value })}
          />
        </div>
      </form>
    </Modal>
  );
};
