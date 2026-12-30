import { defaultWarehouseId } from '../../../utils/defaultWarehouse';
import React, { useState, useEffect } from 'react';
import { Modal } from '../../common/Modal';
import type { Product, Warehouse, StockSlipType } from '../../../types';
import { STOCK_SLIP_DEFINITIONS } from '../../../types';
import { api } from '../../../services/api';

import { useToast } from '../../../context/ToastContext';
import { useApp } from '../../../context/AppContext';
import { StockVariantSelect } from './StockVariantSelect';
import { QuantityInput } from '../../common/QuantityInput';
import { validQuantity } from '../../../utils/quantityUnits';
import { formatUnitLabel } from '../../../utils/unitDisplay';

interface StockMovementModalProps {
  isOpen: boolean;
  onClose: () => void;
  product?: Product | null;
  /** 2026-12-30: Açılışta ön-seçilecek fiş türü (ör. stok listesindeki fiş menüsü). */
  initialSlipType?: StockSlipType | '';
}

export const StockMovementModal: React.FC<StockMovementModalProps> = ({ isOpen, onClose, product, initialSlipType = '' }) => {
  const { showToast } = useToast();
  const { triggerRefresh } = useApp();

  const [products, setProducts] = useState<Product[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);

  const [productId, setProductId] = useState(product?.id || '');
  const [variantId, setVariantId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [direction, setDirection] = useState<'IN' | 'OUT'>('IN');
  const [slipType, setSlipType] = useState<StockSlipType | ''>('');
  const slipDefinition = STOCK_SLIP_DEFINITIONS.find(d => d.code === slipType);
  const [quantity, setQuantity] = useState<number | string>('');
  const [unitPrice, setUnitPrice] = useState<number | string>('');
  const [notes, setNotes] = useState('');
  // 2026-12-17: SERİ / LOT — manuel giriş/çıkış da takipli üründe seri/lot ister
  // (Logo Cloud "sarf, fire, sayım fazlası/eksiği" seri/lot ile kaydedilir).
  const [lotNo, setLotNo] = useState('');
  const [serialInput, setSerialInput] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [productionDate, setProductionDate] = useState('');

  useEffect(() => {
    if (isOpen) {
      loadMeta();
      // 2026-12-30: Fiş türü ön-seçimi (menüden gelindiyse) yönü de belirler.
      const initialSlip = STOCK_SLIP_DEFINITIONS.find(d => d.code === initialSlipType);
      setSlipType(initialSlip ? initialSlip.code : '');
      setDirection(initialSlip ? initialSlip.direction : 'IN');
      setVariantId('');
      setLotNo('');
      setSerialInput('');
      setExpiryDate('');
      setProductionDate('');
      if (product) {
        setProductId(product.id);
        setUnitPrice(product.purchasePrice);
      }
    }
  }, [isOpen, product]);

  const loadMeta = async () => {
    try {
      const [pRes, mRes] = await Promise.all([api.getProducts(), api.getProductMeta()]);
      if (pRes.success) setProducts(pRes.products);
      if (mRes.success) {
        setWarehouses(mRes.warehouses);
        setWarehouseId(defaultWarehouseId(mRes.warehouses, product?.warehouseId));
      }
    } catch (err) {
      console.error(err);
    }
  };

  const selectedProduct = products.find(p => p.id === productId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const qty = Number(quantity);
    if (!productId || !validQuantity(quantity, selectedProduct?.unit)) {
      showToast('Lütfen geçerli bir ürün ve miktar giriniz.', 'warning');
      return;
    }
    if (selectedProduct?.variants?.length && !variantId) {
      showToast('İşlem yapılacak varyantı seçin.', 'warning');
      return;
    }
    // 2026-10-17: Depo ZORUNLU. Eski hâlde `<select>` boşken gövdede
    // `warehouseId: ''` gidiyor ve sunucu varsayılan depoya düşüyordu.
    // Sunucu artık boş değeri reddediyor; kullanıcıya bunu burada, kaydetmeden
    // önce ve anlaşılır biçimde söylüyoruz.
    if (!warehouseId) {
      showToast('Depo seçimi zorunludur. Lütfen önce bir depo tanımlayın.', 'warning');
      return;
    }

    try {
      const serialNumbers = serialInput.split(/[,\n;]+/).map(v => v.trim()).filter(Boolean);
      const res = await api.adjustStock({
        productId,
        variantId: variantId || undefined,
        warehouseId,
        type: direction,
        quantity: qty,
        unitPrice: Number(unitPrice) || selectedProduct?.purchasePrice || 0,
        notes,
        ...(slipType ? { slipType } : {}),
        // 2026-12-17: takipli ürünlerde seri/lot alanları sunucuya taşınır.
        ...(selectedProduct?.trackLot ? { lotNo: lotNo.trim() || undefined } : {}),
        ...(selectedProduct?.trackSerial ? { serialNumbers } : {}),
        ...(expiryDate ? { expiryDate } : {}),
        ...(productionDate ? { productionDate } : {}),
      });

      if (res.success) {
        showToast(res.message, 'success');
        triggerRefresh();
        onClose();
      }
    } catch (err: any) {
      showToast(err.message || 'Stok hareketi işlenemedi.', 'error');
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={slipDefinition
        ? `${slipDefinition.label} (${slipDefinition.erpNo})`
        : direction === 'IN' ? 'Manuel Stok Girişi (Mal Girişi / Sayım Artışı)' : 'Manuel Stok Çıkışı (Zayi / İade / Düzeltme)'}
      size="medium"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            İptal
          </button>
          <button
            type="button"
            className={`btn ${direction === 'IN' ? 'btn-success' : 'btn-danger'}`}
            onClick={handleSubmit}
          >
            {direction === 'IN' ? 'Stok Girişini Kaydet' : 'Stok Çıkışını Kaydet'}
          </button>
        </>
      }
    >
      <form onSubmit={handleSubmit}>
        <div className="form-group">
          <label className="form-label" htmlFor="stock-slip-type">Fiş Türü</label>
          <select id="stock-slip-type" className="form-select" value={slipType}
            onChange={e => {
              const code = e.target.value as StockSlipType | '';
              setSlipType(code);
              const def = STOCK_SLIP_DEFINITIONS.find(d => d.code === code);
              if (def) setDirection(def.direction);
            }}>
            <option value="">Manuel Giriş / Çıkış (fişsiz)</option>
            {STOCK_SLIP_DEFINITIONS.map(d => (
              <option key={d.code} value={d.code}>({d.erpNo}) {d.label}</option>
            ))}
            <option value="TRANSFER" disabled>Depo Transferi — üstteki "Depo Transferi" düğmesinden yapılır</option>
          </select>
          {slipDefinition && <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Bu fiş {slipDefinition.direction === 'IN' ? 'stok girişi' : 'stok çıkışı'} olarak işlenir; yön otomatik belirlendi.</span>}
        </div>
        <div className="form-group">
          <label className="form-label required">İşlem Yönü</label>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              className={`btn ${direction === 'IN' ? 'btn-success' : 'btn-secondary'}`}
              style={{ flex: 1 }}
              disabled={!!slipType}
              onClick={() => setDirection('IN')}
            >
              (+) Stok Girişi
            </button>
            <button
              type="button"
              className={`btn ${direction === 'OUT' ? 'btn-danger' : 'btn-secondary'}`}
              style={{ flex: 1 }}
              disabled={!!slipType}
              onClick={() => setDirection('OUT')}
            >
              (-) Stok Çıkışı
            </button>
          </div>
        </div>

        <div className="form-group">
          <label className="form-label required">Ürün / Stok Kartı</label>
          <select
            className="form-select"
            required
            value={productId}
            onChange={e => {
              setProductId(e.target.value);
              setVariantId('');
              const p = products.find(x => x.id === e.target.value);
              if (p) setUnitPrice(p.purchasePrice);
            }}
          >
            <option value="">-- Ürün Seçiniz --</option>
            {products.map(p => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.code}) - Mevcut Stok: {p.currentStock} {p.unit}
              </option>
            ))}
          </select>
        </div>
        <StockVariantSelect product={selectedProduct} value={variantId} onChange={setVariantId} />

        {selectedProduct && (
          <div style={{ background: 'var(--bg-surface-secondary)', padding: '8px 12px', borderRadius: '6px', marginBottom: '12px', fontSize: '12px', display: 'flex', justifyContent: 'space-between' }}>
            <span>Mevcut Stok: <strong>{selectedProduct.currentStock} {selectedProduct.unit}</strong></span>
            <span>Kritik Eşik: <strong>{selectedProduct.criticalStock} {selectedProduct.unit}</strong></span>
          </div>
        )}

        <div className="form-grid-2">
          <div className="form-group">
            <label className="form-label required">Miktar</label>
            <QuantityInput key={productId} unit={selectedProduct?.unit} label="Miktar" value={quantity} onChange={setQuantity} />
          </div>

          <div className="form-group">
            <label className="form-label">Birim Maliyet (TL / {formatUnitLabel(selectedProduct?.unit)})</label>
            <input
              type="number"
              step="0.01"
              className="form-input"
              value={unitPrice}
              onChange={e => setUnitPrice(e.target.value)}
            />
          </div>
        </div>

        {/* 2026-12-17: SERİ / LOT — takipli ürünlerde manuel fişte zorunlu. */}
        {(selectedProduct?.trackLot || selectedProduct?.trackSerial) && (
          <div style={{ background: 'var(--bg-surface-secondary)', border: '1px solid var(--border-color)', borderRadius: '6px', padding: '10px 12px', marginBottom: '12px', display: 'grid', gap: '10px' }}>
            <div style={{ fontSize: '12px', fontWeight: 700, color: 'var(--primary)' }}>Seri / Lot Bilgileri</div>
            {selectedProduct?.trackLot && (
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label required">Lot No</label>
                <input type="text" className="form-input" aria-label="Lot numarası" placeholder="Örn. LOT-2026-A"
                  value={lotNo} onChange={e => setLotNo(e.target.value)} />
              </div>
            )}
            {selectedProduct?.trackSerial && (
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label required">Seri Numaraları ({Number(quantity) || 0} adet)</label>
                <textarea className="form-input" aria-label="Seri numaraları" rows={2}
                  placeholder="Seri numaralarını virgülle veya satır satır ayırın"
                  value={serialInput} onChange={e => setSerialInput(e.target.value)} />
                <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Her birim için benzersiz seri no; {direction === 'OUT' ? 'stokta bulunan' : 'yeni'} seri numaraları girin.</span>
              </div>
            )}
            <div className="form-grid-2">
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">Son Kullanma Tarihi</label>
                <input type="date" className="form-input" aria-label="Son kullanma tarihi" value={expiryDate} onChange={e => setExpiryDate(e.target.value)} />
              </div>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label">Üretim Tarihi</label>
                <input type="date" className="form-input" aria-label="Üretim tarihi" value={productionDate} onChange={e => setProductionDate(e.target.value)} />
              </div>
            </div>
          </div>
        )}

        <div className="form-group">
          <label className="form-label required">Depo</label>
          {/* 2026-10-17: Depo yoksa liste BOŞ kalır ve `warehouseId` '' olur;
              kaydetmeye çalışınca yukarıdaki kapı anlaşılır hata verir.
              Sessizce başka firmaya yazmak yerine kullanıcı yönlendirilir. */}
          <select
            className="form-select"
            value={warehouseId}
            onChange={e => setWarehouseId(e.target.value)}
            disabled={warehouses.length === 0}
          >
            <option value="">{warehouses.length ? 'Depo seçin' : 'Erişilebilir depo yok'}</option>
            {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
          {warehouses.length === 0 && (
            <div style={{ fontSize: '11px', color: 'var(--danger, #ef4444)', marginTop: '4px' }}>
              Stok hareketi için erişilebilir bir depo gerekli.
            </div>
          )}
        </div>

        <div className="form-group">
          <label className="form-label">Açıklama / Belge Referansı</label>
          <input
            type="text"
            className="form-input"
            placeholder="Örn: Yıl sonu sayım farkı, hasarlı ürün fire kaydı"
            value={notes}
            onChange={e => setNotes(e.target.value)}
          />
        </div>
      </form>
    </Modal>
  );
};
