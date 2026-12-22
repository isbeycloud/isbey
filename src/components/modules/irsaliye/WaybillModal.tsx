import { defaultWarehouseId } from '../../../utils/defaultWarehouse';
import React, { useState, useEffect, useRef } from 'react';
import { Modal } from '../../common/Modal';
import type { Customer, Product, Warehouse, WaybillItem, WaybillType } from '../../../types';
import { api } from '../../../services/api';
import { useToast } from '../../../context/ToastContext';
import { useApp } from '../../../context/AppContext';
import { usePriceListPricing } from '../../../hooks/usePriceListPricing';
import { loadDraftCustomer, useWorkspaceDraft } from '../../../hooks/useWorkspaceDraft';
import { CustomerSelectorModal } from '../../common/CustomerSelectorModal';
import { ProductSelectorModal } from '../../common/ProductSelectorModal';
import { QuickCustomerCreateModal } from '../../common/QuickCustomerCreateModal';
import { UnitPricePicker } from '../../common/UnitPricePicker';
import { needsAutomaticQuote } from '../../../utils/priceResolver';
import { calculateDocumentLine } from '../../../utils/priceResolver';
import { priceBases, type PriceBasis } from '../../../types/productPricing';
import { QuantityInput } from '../../common/QuantityInput';
import { validQuantity } from '../../../utils/quantityUnits';
import { QuickProductCreateModal } from '../../common/QuickProductCreateModal';
import { Plus, Trash2, Truck, Search, Package, Building } from 'lucide-react';

interface WaybillModalProps {
  isOpen: boolean;
  onClose: () => void;
  waybillType?: WaybillType;
}

export const WaybillModal: React.FC<WaybillModalProps> = ({
  isOpen,
  onClose,
  waybillType: initialType = 'SALES_DESPATCH',
}) => {
  const { showToast } = useToast();
  const { triggerRefresh } = useApp();
  const [waybillType, setWaybillType] = useState<WaybillType>(initialType);
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);

  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  // 2026-10-12: Fiyat listesi mantığı tek kaynakta (bkz. hooks/usePriceListPricing).
  const { resolvePrice, trackProduct, repriceItems } = usePriceListPricing({
    isOpen,
    customer: selectedCustomer,
    isPurchase: waybillType === 'PURCHASE_DESPATCH',
  });
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [shipmentDate, setShipmentDate] = useState(new Date().toISOString().split('T')[0]);
  const [carrierTitle, setCarrierTitle] = useState('');
  const [plateNumber, setPlateNumber] = useState('');
  const [driverName, setDriverName] = useState('');
  // 2026-12-17: taşıyıcı VKN / dorse plakası / şoför telefonu (Logo Cloud uyarlaması).
  const [carrierTaxNumber, setCarrierTaxNumber] = useState('');
  const [trailerPlate, setTrailerPlate] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<(WaybillItem & { priceLocked?: boolean; trackSerial?: boolean; trackLot?: boolean })[]>([]);
  // 2026-12-17: SERİ / LOT — seçilen ürünlerin takip bayrakları (satırda giriş
  // alanlarını göstermek için). Ürün listesi ürün seçicide tazelenir.
  const [trackingByProduct, setTrackingByProduct] = useState<Map<string, { trackSerial?: boolean; trackLot?: boolean }>>(new Map());
  // 2026-12-22: Kalıcı modal-içi hata (toast 4 sn'de kayboluyordu).
  const [formError, setFormError] = useState('');
  // 2026-10-17: Depo seçimi. Eski hâlde irsaliye ekranı `warehouseId`
  // GÖNDERMİYORDU; sunucu sabit `'wh-1'` varsayıyordu — canlıda var olmayan
  // bir kimlik. Sunucu artık depoyu zorunlu tutuyor, bu yüzden seçim buraya
  // eklenmiştir. Liste firmanın KENDİ depolarıyla sınırlıdır (sunucu süzer).
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [warehouseId, setWarehouseId] = useState('');
  // 2026-12-17: Logo Cloud "Birim fiyat seçenekleri" — irsaliyede de yeni
  // eklenecek ürünler için fiyat kaynağı seçilebilir (tanımlı satış/satınalma,
  // son satış/satınalma, ortalama, FIFO/LIFO…). Varsayılan AUTO = eski davranış.
  const [priceBasis, setPriceBasis] = useState<PriceBasis>('AUTO');
  const [pricingItems, setPricingItems] = useState(false);
  const quoteBatch = useRef({ pending: 0 });
  useEffect(() => {
    quoteBatch.current = { pending: 0 };
    setPricingItems(false);
    return () => { quoteBatch.current = { pending: 0 }; };
  }, [isOpen, selectedCustomer?.id, waybillType, priceBasis, date, warehouseId]);
  const resumedCustomerId = useRef<string | undefined>(undefined);
  const customerId = selectedCustomer?.id ?? resumedCustomerId.current;
  const today = new Date().toISOString().slice(0, 10);
  const hasDraft = !!(customerId || items.length || notes || carrierTitle || plateNumber || driverName ||
    carrierTaxNumber || trailerPlate || driverPhone ||
    waybillType !== initialType || date !== today || shipmentDate !== today);
  const draft = useWorkspaceDraft(`waybill-${initialType}`, isOpen, {
    customerId, priceBasis, waybillType, date, shipmentDate, warehouseId, carrierTitle, plateNumber, driverName, carrierTaxNumber, trailerPlate, driverPhone, notes, items,
  }, hasDraft);

  // Modals state
  const [isCustomerSelectorOpen, setIsCustomerSelectorOpen] = useState(false);
  const [isProductSelectorOpen, setIsProductSelectorOpen] = useState(false);
  const [isQuickCustomerOpen, setIsQuickCustomerOpen] = useState(false);
  const [isQuickProductOpen, setIsQuickProductOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    resumedCustomerId.current = undefined;
    resetForm();
    setWaybillType(initialType);
    draft.start(saved => {
      if (!Array.isArray(saved.items)) return;
      setWaybillType(saved.waybillType);
      setPriceBasis(saved.priceBasis || 'AUTO');
      setDate(saved.date);
      setShipmentDate(saved.shipmentDate);
      setWarehouseId(saved.warehouseId);
      setCarrierTitle(saved.carrierTitle);
      setPlateNumber(saved.plateNumber);
      setDriverName(saved.driverName);
      setCarrierTaxNumber(typeof saved.carrierTaxNumber === 'string' ? saved.carrierTaxNumber : '');
      setTrailerPlate(typeof saved.trailerPlate === 'string' ? saved.trailerPlate : '');
      setDriverPhone(typeof saved.driverPhone === 'string' ? saved.driverPhone : '');
      setNotes(saved.notes);
      setItems(saved.items);
      if (saved.customerId) {
        resumedCustomerId.current = saved.customerId;
        void loadDraftCustomer(saved.customerId).then(customer => {
          if (active && resumedCustomerId.current === customer.id) {
            setSelectedCustomer(current => current ?? customer);
          }
        }).catch(() => { if (active) showToast('Taslağın cari kartı yüklenemedi. Cari kartı yeniden seçin.', 'warning'); });
      }
    });
    void loadWarehouses(() => active);
    return () => { active = false; };
  }, [isOpen, initialType]);

  /**
   * 2026-10-17: Depo listesi firmanın KENDİ depolarıyla sınırlıdır — sunucu
   * (`/products/meta/groups-warehouses` → `filterOwned`) süzer. Liste boşsa
   * kaydetme engellenir ve kullanıcı depo tanımlamaya yönlendirilir; başka
   * firmanın deposuna sessizce yazılması söz konusu değildir.
   */
  const loadWarehouses = async (active: () => boolean) => {
    try {
      const mRes = await api.getProductMeta();
      if (active() && mRes.success) {
        const list = mRes.warehouses || [];
        setWarehouses(list);
        setWarehouseId(current => defaultWarehouseId(list, current));
      }
    } catch (err) {
      console.warn('Depo listesi alinamadi:', err);
    }
  };

  const resetForm = () => {
    setSelectedCustomer(null);
    setPriceBasis('AUTO');
    setDate(new Date().toISOString().split('T')[0]);
    setShipmentDate(new Date().toISOString().split('T')[0]);
    setCarrierTitle('');
    setPlateNumber('');
    setDriverName('');
    setNotes('');
    setItems([]);
    setWarehouseId('');
  };

  const selectCustomer = (customer: Customer) => {
    resumedCustomerId.current = undefined;
    setSelectedCustomer(customer);
    setPriceBasis(customer.defaultPriceBasis || 'AUTO');
  };

  const handleAddProductToItems = (p: Product, variant?: import('../../../types').ProductVariant) => {
    // 2026-12-17: takip bayrakları satır bazında hatırlanır (seri/lot girişi).
    if (p.trackSerial || p.trackLot) {
      setTrackingByProduct(prev => new Map(prev).set(p.id, { trackSerial: p.trackSerial === true, trackLot: p.trackLot === true }));
    }
    // 2026-10-12: Fiyat carinin listesine + VARYANTA göre çözülür.
    const resolved = resolvePrice(p, variant);
    const needsQuote = priceBasis !== 'AUTO' || needsAutomaticQuote(p, variant, waybillType === 'PURCHASE_DESPATCH', date, resolved.priceListId);
    let unitPrice = resolved.unitPrice;
    let discount1 = resolved.discountRate;
    const label = variant ? `${p.name} (${variant.name})` : p.name;
    const push = () => {
      const newItem = calculateDocumentLine({
        productId: p.id, variantId: variant?.id, variantName: variant?.name,
        productCode: p.code, productName: label, quantity: 1, unit: p.unit,
        unitPrice, discount1, discount2: 0, vatRate: p.vatRate ?? 20,
        priceListId: needsQuote ? undefined : resolved.priceListId, priceLocked: needsQuote,
      });
      setItems(prev => {
        const existing = prev.find(row => row.productId === p.id && row.variantId === variant?.id);
        if (!existing) return [...prev, newItem];
        return prev.map(row => row === existing ? calculateDocumentLine({ ...row, quantity: Number(row.quantity) + 1 }) : row);
      });
      trackProduct(p);
    };
    // 2026-12-17: fiyat kaynağı AUTO değilse sunucudan fiyat teklifi alınır
    // (tanımlı satış/satınalma, son satış/satınalma, ortalama, FIFO/LIFO…).
    // İrsaliye TL'dir: kur 1, para birimi TRY. Teklif alınamazsa satır eklenmez;
    // kullanıcıya açık uyarı gösterilir (sessiz düşüş yok).
    if (!needsQuote) {
      push();
      showToast(`"${label}" irsaliyeye eklendi.`, 'success');
      return;
    }
    const batch = quoteBatch.current;
    batch.pending++;
    setPricingItems(true);
    api.getProductPrice(p.id, {
      basis: priceBasis, currency: 'TRY', date, exchangeRate: 1,
      quantity: 1, warehouseId: warehouseId || undefined, variantId: variant?.id,
      purchase: waybillType === 'PURCHASE_DESPATCH', customerId,
    }).then(quote => {
      if (batch !== quoteBatch.current) return;
      unitPrice = quote.unitPrice;
      discount1 = 0;
      push();
      showToast(`"${label}" irsaliyeye eklendi (${priceBases.find(([id]) => id === priceBasis)?.[1] || priceBasis}).`, 'success');
    }).catch(err => {
      if (batch !== quoteBatch.current) return;
      showToast(err instanceof Error ? err.message : 'Fiyat alınamadı.', 'warning');
    }).finally(() => {
      batch.pending--;
      if (batch === quoteBatch.current && !batch.pending) setPricingItems(false);
    });
  };

  useEffect(() => {
    setItems(previous => repriceItems(previous, calculateDocumentLine));
  }, [repriceItems]);

  const handleUpdateItem = (index: number, field: keyof WaybillItem, value: any) => {
    setItems(rows => rows.map((item, i) => i !== index ? item : calculateDocumentLine({
      ...item, [field]: value,
      ...(field === 'unitPrice' ? { priceListId: undefined, priceLocked: true } : {}),
      ...(field === 'discount1' ? { priceLocked: true } : {}),
    })));
  };

  const handleRemoveItem = (index: number) => {
    setItems(items.filter((_, i) => i !== index));
  };

  const grandTotal = items.reduce((sum, it) => sum + it.lineTotal, 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRef.current || quoteBatch.current.pending) return;
    setFormError('');
    if (!selectedCustomer) {
      const m = 'Lütfen sevk edilecek cariyi seçiniz.';
      setFormError(m); showToast(m, 'warning');
      setIsCustomerSelectorOpen(true);
      return;
    }
    if (items.length === 0) {
      const m = 'En az bir ürün satırı eklemelisiniz.';
      setFormError(m); showToast(m, 'warning');
      setIsProductSelectorOpen(true);
      return;
    }
    if (items.some(item => !validQuantity(item.quantity, item.unit))) {
      showToast('Her ürün için geçerli bir miktar giriniz.', 'warning');
      return;
    }
    // 2026-10-17: Depo ZORUNLU. Eski hâlde irsaliye ekranı `warehouseId`
    // hiç göndermiyordu; sunucu `'wh-1'` varsayıyordu (canlıda YOK).
    // Artık seçim yoksa kayıt başlatılmaz — başka firmaya yazma yolu kapalı.
    if (!warehouses.some(warehouse => warehouse.id === warehouseId)) {
      showToast('Depo seçimi zorunludur. Bu firma için tanımlı depo yoksa önce Depolar ekranından depo tanımlayın.', 'warning');
      return;
    }

    savingRef.current = true;
    draft.clear();
    setSaving(true);
    try {
      const res = await api.createWaybill({
        type: waybillType,
        customerId: selectedCustomer.id,
        date,
        shipmentDate,
        warehouseId,
        carrierTitle,
        plateNumber,
        driverName,
        carrierTaxNumber: carrierTaxNumber || undefined,
        trailerPlate: trailerPlate || undefined,
        driverPhone: driverPhone || undefined,
        notes,
        items: items.map(({ priceLocked: _locked, ...item }) => item),
      });

      if (res.success && res.waybill) {
        showToast(res.message, 'success');
        triggerRefresh();
        onClose();
      }
    } catch (err: any) {
      draft.keepIfRejected(err);
      const m = err?.message || 'İrsaliye kaydedilemedi.';
      setFormError(m);
      showToast(m, 'error');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={saving ? () => {} : onClose}
        title={`Yeni ${waybillType === 'SALES_DESPATCH' ? 'Sevk İrsaliyesi (Müşteriye)' : 'Alış İrsaliyesi (Tedarikçiden)'} Oluştur`}
        size="full"
        footer={
          <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
              İrsaliye kaydedildiğinde ilgili ürünlerin stok çıkışı/girişi otomatik gerçekleşir.
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
                {hasDraft && draft.canKeep ? 'Taslağı sakla ve kapat' : 'İptal'}
              </button>
              {hasDraft && draft.canKeep && <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => {
                if (window.confirm('Bu irsaliye taslağı silinsin mi?')) { draft.clear(); onClose(); }
              }}>Taslağı sil</button>}
              <button type="button" className="btn btn-primary" onClick={handleSubmit} disabled={saving || pricingItems}>
                <Truck size={14} />
                <span>{saving ? 'Kaydediliyor…' : 'İrsaliyeyi Kaydet'}</span>
              </button>
            </div>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {draft.restored && <p role="status">İrsaliye taslağı geri yüklendi.</p>}
          {formError && (
            <div role="alert" className="alert alert-danger" style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
              <span style={{ flex: 1 }}>{formError}</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFormError('')}>Kapat</button>
            </div>
          )}
          <label>İrsaliye türü <select className="form-select" value={waybillType} onChange={event => {
            setWaybillType(event.target.value as WaybillType);
            resumedCustomerId.current = undefined;
            setSelectedCustomer(null);
            setPriceBasis('AUTO');
          }} disabled={saving}>
            <option value="SALES_DESPATCH">Satış İrsaliyesi</option>
            <option value="PURCHASE_DESPATCH">Alış İrsaliyesi</option>
          </select></label>
          
          {/* Üst Paneller */}
          <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '14px' }}>
            {/* Cari Seçim */}
            <div style={{ background: 'var(--bg-surface-secondary)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Building size={16} />
                  Sevk Edilecek Muhatap Cari
                </span>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => setIsCustomerSelectorOpen(true)}
                    style={{ fontSize: '11px', padding: '3px 8px' }}
                  >
                    <Search size={13} /> Cari Seç
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setIsQuickCustomerOpen(true)}
                    style={{ fontSize: '11px', padding: '3px 8px' }}
                  >
                    <Plus size={13} /> Yeni Cari
                  </button>
                </div>
              </div>

              {selectedCustomer ? (
                <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-color)', borderRadius: '6px', padding: '10px' }}>
                  <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-main)' }}>
                    {selectedCustomer.title}
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                    Kod: <strong>{selectedCustomer.code}</strong> | Tel: {selectedCustomer.phone || '-'} | {selectedCustomer.city || 'Şehir Yok'}
                  </div>
                </div>
              ) : (
                <div
                  onClick={() => setIsCustomerSelectorOpen(true)}
                  style={{
                    border: '2px dashed var(--border-color)',
                    borderRadius: '6px',
                    padding: '14px',
                    textAlign: 'center',
                    cursor: 'pointer',
                    background: 'var(--bg-surface)',
                    color: 'var(--text-muted)',
                  }}
                >
                  <Search size={20} style={{ margin: '0 auto 4px auto', opacity: 0.6 }} />
                  <div style={{ fontSize: '12px', fontWeight: 600 }}>Cari Kart Seçmek İçin Tıklayın</div>
                </div>
              )}
            </div>

            {/* Tarihler & Lojistik */}
            <div style={{ background: 'var(--bg-surface-secondary)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '12px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div className="form-group">
                <label className="form-label required">İrsaliye Tarihi</label>
                <input
                  type="date"
                  className="form-input"
                  value={date}
                  onChange={e => setDate(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label required">Fiili Sevk Tarihi</label>
                <input
                  type="date"
                  className="form-input"
                  value={shipmentDate}
                  onChange={e => setShipmentDate(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Taşıyıcı Firma / Araç</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Örn: Aras Kargo / Öz Mal"
                  value={carrierTitle}
                  onChange={e => setCarrierTitle(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Araç Plakası</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Örn: 34 ABC 123"
                  value={plateNumber}
                  onChange={e => setPlateNumber(e.target.value)}
                />
              </div>

              {/* 2026-12-17: Taşıyıcı VKN / dorse / şoför telefonu (opsiyonel). */}
              <div className="form-group">
                <label className="form-label">Taşıyıcı VKN</label>
                <input type="text" className="form-input" placeholder="Örn: 1234567890" value={carrierTaxNumber} onChange={e => setCarrierTaxNumber(e.target.value)} />
              </div>

              <div className="form-group">
                <label className="form-label">Dorse Plakası</label>
                <input type="text" className="form-input" placeholder="Örn: 34 DRS 456" value={trailerPlate} onChange={e => setTrailerPlate(e.target.value)} />
              </div>

              <div className="form-group">
                <label className="form-label">Şoför Adı Soyadı</label>
                <input type="text" className="form-input" placeholder="Örn: Ahmet Yılmaz" value={driverName} onChange={e => setDriverName(e.target.value)} />
              </div>

              <div className="form-group">
                <label className="form-label">Şoför Telefonu</label>
                <input type="tel" className="form-input" placeholder="Örn: 0532 000 00 00" value={driverPhone} onChange={e => setDriverPhone(e.target.value)} />
              </div>

              {/* 2026-10-17: Depo seçimi (ZORUNLU). Stok bu depodan düşer/eklenir;
                  liste yalnız firmanın kendi depolarını içerir. */}
              <div className="form-group" style={{ gridColumn: '1 / -1' }}>
                <label className="form-label required" htmlFor="waybill-warehouse">{waybillType === 'PURCHASE_DESPATCH' ? 'Malın gireceği depo' : 'Malın çıkacağı depo'}</label>
                <select
                  id="waybill-warehouse"
                  className="form-select"
                  value={warehouseId}
                  onChange={e => setWarehouseId(e.target.value)}
                  disabled={warehouses.length === 0}
                >
                  {warehouses.length === 0 ? (
                    <option value="">Depo tanımlı değil — önce depo tanımlayın</option>
                  ) : (
                    warehouses.map(w => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))
                  )}
                </select>
                {warehouses.length === 0 && (
                  <div style={{ fontSize: '11px', color: 'var(--danger, #ef4444)', marginTop: '4px' }}>
                    Bu firma için tanımlı depo yok. İrsaliye kaydedilemez; lütfen Depolar
                    ekranından bir depo tanımlayın.
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Kalemler Tablosu */}
          <div style={{ border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden' }}>
            <div style={{ padding: '8px 14px', background: 'var(--bg-surface-secondary)', borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 700, fontSize: '13px' }}>Sevk Kalemleri ({items.length})</span>
              <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                {/* 2026-12-17: Logo Cloud "Birim Fiyat Seçenekleri" — yeni eklenecek
                    ürünlerin fiyat kaynağı (tanımlı/son alış-satış/ortalama…). */}
                <label style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  Fiyat kaynağı
                  <select className="form-select" aria-label="İrsaliye fiyat kaynağı" style={{ padding: '2px 6px', fontSize: '11px', width: 'auto' }}
                    value={priceBasis} disabled={pricingItems} onChange={e => setPriceBasis(e.target.value as PriceBasis)}>
                    {priceBases.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                  </select>
                </label>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setIsProductSelectorOpen(true)} disabled={pricingItems}>
                  <Package size={14} />
                  <span>Ürünler Penceresinden Ekle</span>
                </button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setIsQuickProductOpen(true)}>
                  <Plus size={14} />
                  <span>+ Yeni Ürün</span>
                </button>
              </div>
            </div>

            <table className="datagrid-table" style={{ width: '100%', fontSize: '12px' }}>
              <thead>
                <tr>
                  <th style={{ width: '35px', textAlign: 'center' }}>#</th>
                  <th style={{ width: '100px' }}>Stok Kodu</th>
                  <th>Mal / Malzeme Cinsi</th>
                  <th style={{ width: '90px', textAlign: 'center' }}>Miktar</th>
                  <th style={{ width: '80px', textAlign: 'center' }}>Birim</th>
                  <th style={{ width: '135px', textAlign: 'right' }}>Birim Fiyat</th>
                  <th style={{ width: '120px', textAlign: 'right' }}>Tutar</th>
                  <th style={{ width: '40px' }}></th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)' }}>
                      İrsaliyeye malzeme eklemek için <strong>"Ürünler Penceresinden Ekle"</strong> butonuna tıklayın.
                    </td>
                  </tr>
                ) : (
                  items.map((item, idx) => (
                    <tr key={idx}>
                      <td style={{ textAlign: 'center', color: 'var(--text-muted)' }}>{idx + 1}</td>
                      <td style={{ fontWeight: 600, color: 'var(--primary)', fontFamily: 'var(--font-mono)' }}>
                        {item.productCode}
                      </td>
                      <td style={{ fontWeight: 600 }}>
                        {item.productName}
                        {/* 2026-12-17: SERİ / LOT — takipli üründe irsaliye satırı da
                            lot/seri taşır (Logo Cloud "Malzeme Fişlerinde Seri/Lot"). */}
                        {(trackingByProduct.get(item.productId)?.trackLot) && (
                          <input type="text" className="form-input" aria-label={`${item.productName} lot numarası`} placeholder="Lot No (zorunlu)"
                            style={{ marginTop: '4px', width: '100%', padding: '3px 6px', fontSize: '11px' }}
                            value={item.lotNo || ''} onChange={e => handleUpdateItem(idx, 'lotNo', e.target.value)} />
                        )}
                        {(trackingByProduct.get(item.productId)?.trackSerial) && (
                          <textarea className="form-input" aria-label={`${item.productName} seri numaraları`} placeholder={`Seri No (${Number(item.quantity) || 1} adet, virgülle ayırın)`}
                            rows={1} style={{ marginTop: '4px', width: '100%', padding: '3px 6px', fontSize: '11px', resize: 'vertical' }}
                            value={(item.serialNumbers || []).join(', ')}
                            onChange={e => handleUpdateItem(idx, 'serialNumbers', e.target.value.split(/[,\n;]+/).map(v => v.trim()).filter(Boolean))} />
                        )}
                      </td>
                      <td>
                        <QuantityInput
                          key={`${item.productId}:${item.variantId || ''}`}
                          unit={item.unit}
                          label={`${item.productName} miktarı`}
                          value={item.quantity}
                          onChange={value => handleUpdateItem(idx, 'quantity', value)}
                        />
                      </td>
                      <td style={{ textAlign: 'center' }}>{item.unit}</td>
                      <td>
                        <UnitPricePicker item={item} customerId={customerId} disabled={saving}
                          onSelect={price => setItems(rows => rows.map((row, i) => i === idx ? calculateDocumentLine({ ...row, ...price }) : row))}>
                          <input type="number" min="0" step="any" className="form-input"
                            aria-label={`${item.productName} birim fiyatı`}
                            style={{ width: '100%', padding: '4px', textAlign: 'right', fontSize: '12px' }}
                            value={item.unitPrice} onChange={e => handleUpdateItem(idx, 'unitPrice', e.target.value)} />
                        </UnitPricePicker>
                        {!!item.discount1 && <small>%{item.discount1} iskonto</small>}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700 }}>
                        {item.lineTotal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <button
                          type="button"
                          onClick={() => handleRemoveItem(idx)}
                          style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--danger-text)' }}
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div className="form-group" style={{ flex: 1, maxWidth: '500px' }}>
              <label className="form-label">İrsaliye Özel Notu / Teslimat Açıklaması</label>
              <input
                type="text"
                className="form-input"
                placeholder="Örn: Saat 14:00'e kadar arka kapıdan teslim edilecek."
                value={notes}
                onChange={e => setNotes(e.target.value)}
              />
            </div>

            <div style={{ background: 'var(--bg-surface-secondary)', padding: '12px 20px', borderRadius: '8px', border: '1px solid var(--border-color)', textAlign: 'right' }}>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Toplam Sevk Tutarı</div>
              <div style={{ fontSize: '18px', fontWeight: 800, color: 'var(--primary)' }}>
                {grandTotal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺
              </div>
            </div>
          </div>
        </div>
      </Modal>

      {/* Ortak Modallar */}
      <CustomerSelectorModal
        isOpen={isCustomerSelectorOpen}
        onClose={() => setIsCustomerSelectorOpen(false)}
        onSelect={selectCustomer}
        filterType={waybillType === 'PURCHASE_DESPATCH' ? 'SUPPLIER' : 'CUSTOMER'}
      />

      <ProductSelectorModal
        isOpen={isProductSelectorOpen}
        onClose={() => setIsProductSelectorOpen(false)}
        onSelect={handleAddProductToItems}
        onSelectMany={selection => selection.forEach(({ product, variant }) => handleAddProductToItems(product, variant))}
        priceType={waybillType === 'PURCHASE_DESPATCH' ? 'PURCHASE' : 'SALE'}
      />

      <QuickCustomerCreateModal
        isOpen={isQuickCustomerOpen}
        onClose={() => setIsQuickCustomerOpen(false)}
        onCustomerCreated={selectCustomer}
      />

      <QuickProductCreateModal
        isOpen={isQuickProductOpen}
        onClose={() => setIsQuickProductOpen(false)}
        onProductCreated={handleAddProductToItems}
      />
    </>
  );
};

