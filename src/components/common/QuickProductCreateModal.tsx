import { defaultWarehouseId } from '../../utils/defaultWarehouse';
import React, { useState, useEffect } from 'react';
import { Modal } from './Modal';
import { useProductSalePrices } from './ProductSalePrices';
import { ProductPriceDefinitions } from './ProductPriceDefinitions';
import { validatePriceDefinitions, type ProductPriceDefinition } from '../../types/productPricing';
import type { Product, ProductGroup, Warehouse } from '../../types';
import { api } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { PackagePlus, Save, Barcode, Hash } from 'lucide-react';

interface QuickProductCreateModalProps {
  isOpen: boolean;
  onClose: () => void;
  onProductCreated: (product: Product) => void;
  initialBarcode?: string;
  initialName?: string;
}

export const QuickProductCreateModal: React.FC<QuickProductCreateModalProps> = ({
  isOpen,
  onClose,
  onProductCreated,
  initialBarcode = '',
  initialName = '',
}) => {
  const { showToast } = useToast();
  const prices = useProductSalePrices(isOpen);

  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [barcode, setBarcode] = useState('');
  const [groupId, setGroupId] = useState('');
  const [unit, setUnit] = useState('Adet');
  const [purchasePrice, setPurchasePrice] = useState<number | ''>(0);
  const [salePrice, setSalePrice] = useState<number | ''>('');
  const [vatRate, setVatRate] = useState<number>(20);
  const [criticalStock, setCriticalStock] = useState<number>(5);
  // 2026-10-17: Eski hâlde varsayılan `'wh-1'` idi — canlıda VAR OLMAYAN bir
  // depo kimliği. Sunucu artık depo kapısını (assertOwnedWarehouse) uyguluyor;
  // bu kimlik 400 (WAREHOUSE_NOT_FOUND) ile reddedilir. Depo, gerçek listeden
  // seçilir; liste boşsa alan BOŞ kalır ve kayıt denemesi açık hata verir.
  const [warehouseId, setWarehouseId] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  // 2026-12-17: Logo Cloud "Tanımlı satış/satınalma fiyatı" — fatura/irsaliyede
  // ürün tanımlanırken tarihli/dövizli fiyat tanımı girilebilir (opsiyonel).
  const [priceDefinitions, setPriceDefinitions] = useState<ProductPriceDefinition[]>([]);

  const [groups, setGroups] = useState<ProductGroup[]>([]);
  // 2026-12-22: Hızlı ürün kartında KATEGORİ seçimi (ilk kayıtta kategori).
  const [categories, setCategories] = useState<Array<{ id: string; name: string; status?: string }>>([]);
  const [categoryId, setCategoryId] = useState('');
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [submitting, setSubmitting] = useState(false);
  // 2026-12-22: Kalıcı modal-içi hata.
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setName(initialName);
      setBarcode(initialBarcode);
      setCode('STK-' + Date.now().toString().slice(-4));
      setPurchasePrice(0);
      setSalePrice('');
      setVatRate(20);
      setCriticalStock(5);
      setDescription('');
      setPriceDefinitions([]);
      setCategoryId('');
      loadMeta();
    }
  }, [isOpen, initialBarcode, initialName]);

  const loadMeta = async () => {
    try {
      const [res, catRes] = await Promise.all([
        api.getProductMeta(),
        // 2026-12-22: Kategori listesi sunucudan gelir; firma kategorisi yoksa
        // sunucu varsayılanları üretir (ilk kayıtta kategori seçilebilsin).
        api.getProductCategories().catch(() => ({ success: false as const, categories: [] as Array<{ id: string; name: string; status?: string }> })),
      ]);
      if (res.success) {
        setGroups(res.groups);
        setWarehouses(res.warehouses);
        if (res.groups.length > 0) setGroupId(res.groups[0].id);
        setWarehouseId(defaultWarehouseId(res.warehouses));
      }
      if (catRes.success) {
        const active = (catRes.categories || []).filter((c: { status?: string }) => c.status !== 'PASSIVE');
        setCategories(active);
        if (active.length > 0) setCategoryId(active[0].id);
      }
    } catch (err) {
      console.error('Error loading product meta:', err);
    }
  };

  const handleGenerateBarcode = () => {
    const randomEan = '869' + Math.floor(1000000000 + Math.random() * 9000000000).toString();
    setBarcode(randomEan);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!name.trim()) {
      const m = 'Lütfen ürün adını giriniz.';
      setFormError(m); showToast(m, 'warning');
      return;
    }

    const payloadPrices = prices.build(salePrice);
    if (!payloadPrices) return;
    // 2026-12-17: tanımlı fiyatlar — yalnız girildiyse gönderilir; doğrulama
    // sunucudaki kuralla aynı (validatePriceDefinitions).
    let validatedDefinitions: ProductPriceDefinition[] = [];
    try { validatedDefinitions = validatePriceDefinitions(priceDefinitions); }
    catch (error) { showToast((error as Error).message, 'warning'); return; }
    // Taban fiyat zorunluluğu: satış fiyatı/listesi yoksa "tanımlı satış fiyatı"
    // varsa yeterli (sunucu da aynı kuralı uygular).
    if (!payloadPrices.salePrice && !payloadPrices.salePrices.length && !payloadPrices.newSalePrices.length
      && !validatedDefinitions.some(d => d.kind === 'SALE')) {
      showToast('En az bir satış fiyatı girin (taban fiyat, liste ya da tanımlı satış fiyatı).', 'warning');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        name: name.trim(),
        code: code.trim() || 'STK-' + Date.now().toString().slice(-4),
        barcode: barcode.trim(),
        groupId: groupId || 'grp-1',
        ...(categoryId ? { categoryId } : {}),
        unit,
        purchasePrice: Number(purchasePrice) || 0,
        ...payloadPrices,
        ...(validatedDefinitions.length ? { priceDefinitions: validatedDefinitions } : {}),
        vatRate,
        criticalStock: Number(criticalStock) || 5,
        // Depo seçilmemişse `warehouseId` GÖNDERİLMEZ (undefined) — sunucu
        // firmanın TEK deposu varsa onu kullanır, yoksa açık hata verir.
        // Canlıda VAR OLMAYAN bir kimliğe sessizce düşülmez.
        ...(warehouseId ? { warehouseId } : {}),
        description: description.trim(),
        imageUrl: imageUrl.trim() || undefined,
        initialStock: 0,
      };

      const res = await api.createProduct(payload);
      if (res.success && res.product) {
        showToast(`"${res.product.name}" başarıyla oluşturuldu ve seçildi.`, 'success');
        onProductCreated(res.product);
        onClose();
      }
    } catch (err: any) {
      const m = err?.message || 'Ürün oluşturulurken hata oluştu.';
      setFormError(m);
      showToast(m, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Hızlı Yeni Ürün / Stok Kartı Ekle"
      size="medium"
    >
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {formError && (
          <div role="alert" className="alert alert-danger" style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
            <span style={{ flex: 1 }}>{formError}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFormError('')}>Kapat</button>
          </div>
        )}
        <div style={{ background: 'var(--primary-light)', padding: '10px 14px', borderRadius: '8px', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <PackagePlus size={18} color="var(--primary)" />
          <span style={{ fontSize: '12px', color: 'var(--text-main)' }}>
            Kaydettiğiniz yeni ürün otomatik olarak faturaya/belgeye aktarılacaktır.
          </span>
        </div>

        <div className="form-group">
          <label className="form-label" style={{ fontWeight: 700 }}>
            Ürün / Hizmet Adı <span style={{ color: 'var(--danger-text)' }}>*</span>
          </label>
          <input
            type="text"
            className="form-input"
            placeholder="Örn: 27 inç 144Hz IPS Monitör veya A4 Kağıdı"
            value={name}
            onChange={e => setName(e.target.value)}
            required
            autoFocus
          />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
          <div className="form-group">
            <label className="form-label">Stok Kodu</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Hash size={15} color="var(--text-muted)" />
              <input
                type="text"
                className="form-input"
                value={code}
                onChange={e => setCode(e.target.value)}
                placeholder="STK-XXXX"
              />
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">Barkod (EAN-13 / Code128)</label>
            <div style={{ display: 'flex', gap: '6px' }}>
              <input
                type="text"
                className="form-input"
                value={barcode}
                onChange={e => setBarcode(e.target.value)}
                placeholder="8690000000000"
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleGenerateBarcode}
                title="Otomatik Barkod Üret"
                style={{ whiteSpace: 'nowrap', padding: '0 8px' }}
              >
                <Barcode size={14} /> Üret
              </button>
            </div>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
          <div className="form-group">
            <label className="form-label" htmlFor="quick-product-category">Ürün Kategorisi</label>
            <select
              id="quick-product-category"
              className="form-select"
              aria-label="Ürün kategorisi"
              value={categoryId}
              onChange={e => setCategoryId(e.target.value)}
            >
              <option value="">(Kategori seçilmedi)</option>
              {categories.map(c => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            {categories.length === 0 && (
              <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)' }}>
                Kategori listesi yüklenemedi; Stok → Kategoriler sekmesinden ekleyebilirsiniz.
              </span>
            )}
          </div>

          <div className="form-group">
            <label className="form-label">Ürün Grubu</label>
            <select
              className="form-select"
              value={groupId}
              onChange={e => setGroupId(e.target.value)}
            >
              {groups.map(g => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
              {groups.length === 0 && <option value="grp-1">Genel</option>}
            </select>
          </div>

          <div className="form-group">
            <label className="form-label">Birim</label>
            <select
              className="form-select"
              value={unit}
              onChange={e => setUnit(e.target.value)}
            >
              <option value="Adet">Adet</option>
              <option value="Koli">Koli</option>
              <option value="Paket">Paket</option>
              <option value="Kg">Kg</option>
              <option value="Metre">Metre</option>
              <option value="Litre">Litre</option>
              <option value="Hizmet">Hizmet</option>
            </select>
          </div>

          <div className="form-group">
            <label className="form-label">KDV Oranı (%)</label>
            <select
              className="form-select"
              value={vatRate}
              onChange={e => setVatRate(Number(e.target.value))}
            >
              <option value={20}>%20 (Standart)</option>
              <option value={10}>%10 (Gıda vb.)</option>
              <option value={1}>%1 (Özel)</option>
              <option value={0}>%0 (Muaf)</option>
            </select>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
          <div className="form-group">
            <label className="form-label">Satın Alma Fiyatı (KDV Hariç)</label>
            <input
              type="number"
              className="form-input"
              aria-label="Satın alma fiyatı" step="any"
              min="0"
              value={purchasePrice}
              onChange={e => setPurchasePrice(e.target.value === '' ? '' : Number(e.target.value))}
              placeholder="0.00"
            />
          </div>

          <div className="form-group">
            <label className="form-label" style={{ fontWeight: 700, color: 'var(--primary)' }}>
              Taban Satış Fiyatı (KDV Hariç)
            </label>
            <input
              type="number"
              className="form-input"
              aria-label="Taban satış fiyatı" step="any"
              min="0"
              value={salePrice}
              onChange={e => setSalePrice(e.target.value === '' ? '' : Number(e.target.value))}
              placeholder="0.00"
            />
          </div>

          <div className="form-group">
            <label className="form-label">Kritik Stok Uyarısı</label>
            <input
              type="number"
              className="form-input"
              min="0"
              value={criticalStock}
              onChange={e => setCriticalStock(Number(e.target.value))}
            />
          </div>
        </div>

        {prices.editor}
        {/* 2026-12-17: Tanımlı satış/satınalma fiyatları (tarihli/dövizli) — opsiyonel. */}
        <ProductPriceDefinitions value={priceDefinitions} onChange={setPriceDefinitions} />
        <div className="form-group">
          <label className="form-label">Giriş Yapılacak Varsayılan Depo</label>
          <select
            className="form-select"
            value={warehouseId}
            onChange={e => setWarehouseId(e.target.value)}
            disabled={warehouses.length === 0}
          >
            {warehouses.length === 0 ? (
              <option value="">Depo tanımlı değil — önce depo tanımlayın</option>
            ) : (
              <>
                <option value="">-- Depo Seçiniz --</option>
                {warehouses.map(w => (
                  <option key={w.id} value={w.id}>{w.name} ({w.code})</option>
                ))}
              </>
            )}
          </select>
          {warehouses.length === 0 && (
            <div style={{ fontSize: '11px', color: 'var(--danger, #ef4444)', marginTop: '4px' }}>
              Bu firma için tanımlı depo yok. Ürün kaydedilebilir; açılış stoğu
              girmek için önce Depolar ekranından bir depo tanımlayın.
            </div>
          )}
        </div>

        <div className="form-group">
          <label className="form-label">Ürün Görseli (URL)</label>
          <input
            type="url"
            className="form-input"
            placeholder="https://images.unsplash.com/... (İsteğe bağlı)"
            value={imageUrl}
            onChange={e => setImageUrl(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '12px' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
            İptal
          </button>
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            <Save size={16} />
            <span>{submitting ? 'Kaydediliyor...' : 'Kaydet ve Belgeye Ekle'}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
};
