import React, { useState, useEffect, useRef } from 'react';
import { Modal } from '../../common/Modal';
import type { Customer, Product, Quote, QuoteItem } from '../../../types';
import { api } from '../../../services/api';
import { useToast } from '../../../context/ToastContext';
import { useApp } from '../../../context/AppContext';
import { usePriceListPricing } from '../../../hooks/usePriceListPricing';
import { loadDraftCustomer, useWorkspaceDraft } from '../../../hooks/useWorkspaceDraft';
import { CustomerSelectorModal } from '../../common/CustomerSelectorModal';
import { ProductSelectorModal } from '../../common/ProductSelectorModal';
import { QuickCustomerCreateModal } from '../../common/QuickCustomerCreateModal';
import { UnitPricePicker } from '../../common/UnitPricePicker';
import { calculateDocumentLine } from '../../../utils/priceResolver';
import { QuantityInput } from '../../common/QuantityInput';
import { validQuantity } from '../../../utils/quantityUnits';
import { QuickProductCreateModal } from '../../common/QuickProductCreateModal';
import { Plus, Trash2, Search, Package, Building, Upload } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { CUSTOMER_QUOTE_TEMPLATE_OPTIONS } from '../../../utils/customerRegistration';

interface QuoteModalProps {
  isOpen: boolean;
  onClose: () => void;
  quoteType?: 'SALES_QUOTE' | 'PURCHASE_QUOTE';
  initialCustomer?: Customer;
  orderEntry?: { warehouseId: string };
  quoteToEdit?: Quote | null;
}

const defaultTerms = '1. Fiyatlarımıza KDV dahildir.\n2. Teklifimiz 15 gün süreyle geçerlidir.\n3. Ödeme peşin veya 30 gün vadeli çek ile yapılacaktır.';

export const QuoteModal: React.FC<QuoteModalProps> = ({
  isOpen,
  onClose,
  quoteType = 'SALES_QUOTE',
  initialCustomer,
  orderEntry,
  quoteToEdit,
}) => {
  const isEdit = !!quoteToEdit && !orderEntry;
  const effectiveQuoteType = quoteToEdit?.type ?? quoteType;
  const { showToast } = useToast();
  const { triggerRefresh, openPrintModal } = useApp();
  const { user } = useAuth();

  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  // 2026-10-12: Fiyat listesi mantığı tek kaynakta (bkz. hooks/usePriceListPricing).
  const { resolvePrice, trackProduct, repriceItems } = usePriceListPricing({
    isOpen,
    customer: selectedCustomer,
    isPurchase: effectiveQuoteType === 'PURCHASE_QUOTE',
  });
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [validUntil, setValidUntil] = useState(
    new Date(Date.now() + 15 * 86400000).toISOString().split('T')[0]
  );
  const [termsAndConditions, setTermsAndConditions] = useState(defaultTerms);
  const [paymentTerms, setPaymentTerms] = useState('');
  const [deliveryTerms, setDeliveryTerms] = useState('');
  const [exclusions, setExclusions] = useState('');
  const [preparedBy, setPreparedBy] = useState('');
  const [quoteLogoDataUrl, setQuoteLogoDataUrl] = useState('');
  const quoteLogoInputRef = useRef<HTMLInputElement>(null);
  const [notes, setNotes] = useState('');
  // 2026-12-21: bu teklifin basılacağı şablon. Boş = cari varsayılanı / firma varsayılanı.
  const [quoteTemplate, setQuoteTemplate] = useState('');
  const [items, setItems] = useState<(QuoteItem & { priceLocked?: boolean })[]>([]);
  const [saving, setSaving] = useState(false);
  // 2026-12-22: Kalıcı modal-içi hata (toast 4 sn'de kayboluyordu).
  const [formError, setFormError] = useState('');
  const resumedCustomerId = useRef<string | undefined>(undefined);
  const customerId = selectedCustomer?.id ?? resumedCustomerId.current;
  const hasDraft = !!customerId || !!notes || items.length > 0 || termsAndConditions !== defaultTerms || !!paymentTerms || !!deliveryTerms || !!exclusions || !!preparedBy || !!quoteLogoDataUrl ||
    date !== new Date().toISOString().slice(0, 10) || validUntil !== new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10);
  const draft = useWorkspaceDraft(`quote-${effectiveQuoteType}-${orderEntry?.warehouseId ?? 'offer'}-${initialCustomer?.id ?? ''}${quoteToEdit ? `-${quoteToEdit.id}` : ''}`,
    isOpen, { customerId, date, validUntil, termsAndConditions, paymentTerms, deliveryTerms, exclusions, preparedBy, quoteLogoDataUrl, notes, quoteTemplate, items }, hasDraft && !isEdit);

  // Modals state
  const [isCustomerSelectorOpen, setIsCustomerSelectorOpen] = useState(false);
  const [isProductSelectorOpen, setIsProductSelectorOpen] = useState(false);
  const [isQuickCustomerOpen, setIsQuickCustomerOpen] = useState(false);
  const [isQuickProductOpen, setIsQuickProductOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    resumedCustomerId.current = undefined;
    if (isEdit && quoteToEdit) {
      setDate(quoteToEdit.date || new Date().toISOString().split('T')[0]);
      setValidUntil(quoteToEdit.validUntil || new Date(Date.now() + 15 * 86400000).toISOString().split('T')[0]);
      setTermsAndConditions(quoteToEdit.termsAndConditions || defaultTerms);
      setPaymentTerms(quoteToEdit.paymentTerms || '');
      setDeliveryTerms(quoteToEdit.deliveryTerms || '');
      setExclusions(quoteToEdit.exclusions || '');
      setPreparedBy(quoteToEdit.preparedBy || '');
      setQuoteLogoDataUrl(quoteToEdit.quoteLogoDataUrl || '');
      setNotes(quoteToEdit.notes || '');
      setQuoteTemplate(quoteToEdit.quoteTemplate || '');
      setItems((quoteToEdit.items || []).map(item => calculateDocumentLine({ ...item, priceListId: item.priceListId, priceLocked: true })));
      void loadDraftCustomer(quoteToEdit.customerId).then(customer => {
        if (active) setSelectedCustomer(customer);
      }).catch(() => {
        if (active) showToast('Teklifin cari kartı yüklenemedi. Cari kartını yeniden seçin.', 'warning');
      });
      return () => { active = false; };
    }
    resetForm();
    draft.start(saved => {
      if (!Array.isArray(saved.items)) return;
      setDate(saved.date);
      setValidUntil(saved.validUntil);
      setTermsAndConditions(saved.termsAndConditions);
      setPaymentTerms(saved.paymentTerms || '');
      setDeliveryTerms(saved.deliveryTerms || '');
      setExclusions(saved.exclusions || '');
      setPreparedBy(saved.preparedBy || '');
      setQuoteLogoDataUrl(saved.quoteLogoDataUrl || '');
      setNotes(saved.notes);
      setQuoteTemplate(saved.quoteTemplate || '');
      setItems(saved.items);
      if (saved.customerId && saved.customerId !== initialCustomer?.id) {
        resumedCustomerId.current = saved.customerId;
        setSelectedCustomer(null);
        void loadDraftCustomer(saved.customerId).then(customer => {
          if (active) setSelectedCustomer(current => current ?? customer);
        }).catch(() => { if (active) showToast('Taslağın cari kartı yüklenemedi. Cari kartı yeniden seçin.', 'warning'); });
      }
    });
    return () => { active = false; };
  }, [isOpen, initialCustomer, quoteType, orderEntry?.warehouseId, quoteToEdit]);

  const resetForm = () => {
    setSelectedCustomer(initialCustomer ?? null);
    setDate(new Date().toISOString().split('T')[0]);
    setValidUntil(new Date(Date.now() + 15 * 86400000).toISOString().split('T')[0]);
    setTermsAndConditions(defaultTerms);
    setPaymentTerms('');
    setDeliveryTerms('');
    setExclusions('');
    setPreparedBy(user?.fullName || '');
    setQuoteLogoDataUrl('');
    setNotes('');
    setQuoteTemplate('');
    setItems([]);
  };

  // 2026-12-26: Bu teklife ÖZEL logo (ayrıca). Boş bırakılırsa baskıda firma logosu basılır.
  const handleQuoteLogoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) { showToast('Lütfen geçerli bir görsel seçin (PNG, JPG, SVG, WebP).', 'warning'); return; }
    if (file.size > 300 * 1024) { showToast('Logo en fazla 300 KB olabilir (baskı performansı).', 'error'); return; }
    const reader = new FileReader();
    reader.onload = () => setQuoteLogoDataUrl(String(reader.result || ''));
    reader.readAsDataURL(file);
  };

  const handleAddProductToItems = (p: Product, variant?: import('../../../types').ProductVariant) => {
    // 2026-10-12: Fiyat carinin listesine + VARYANTA göre çözülür.
    const resolved = resolvePrice(p, variant);
    const unitPrice = resolved.unitPrice;
    const label = variant ? `${p.name} (${variant.name})` : p.name;

    const newItem = calculateDocumentLine({
      productId: p.id, variantId: variant?.id, variantName: variant?.name,
      productCode: p.code, productName: label, quantity: 1, unit: p.unit,
      unitPrice, discount1: resolved.discountRate, discount2: 0, vatRate: p.vatRate ?? 20,
      priceListId: resolved.priceListId, imageUrl: variant?.imageUrl || p.imageUrl,
    });
    setItems(prev => {
      const existing = prev.find(row => row.productId === p.id && row.variantId === variant?.id);
      if (!existing) return [...prev, newItem];
      return prev.map(row => row === existing ? calculateDocumentLine({ ...row, quantity: Number(row.quantity) + 1 }) : row);
    });
    trackProduct(p);
    showToast(`"${label}" teklife eklendi.`, 'success');
  };

  useEffect(() => {
    setItems(previous => repriceItems(previous, calculateDocumentLine));
  }, [repriceItems]);

  const handleUpdateItem = (index: number, field: keyof QuoteItem, value: any) => {
    setItems(rows => rows.map((item, i) => i !== index ? item : calculateDocumentLine({
      ...item, [field]: value,
      ...(field === 'unitPrice' ? { priceListId: undefined, priceLocked: true } : {}),
      ...(field === 'discount1' ? { priceLocked: true } : {}),
    })));
  };

  const handleRemoveItem = (index: number) => {
    setItems(items.filter((_, i) => i !== index));
  };

  const subTotal = items.reduce((sum, it) => sum + it.quantity * it.unitPrice, 0);
  const totalDiscount = items.reduce((sum, it) => sum + ((it.quantity * it.unitPrice) - it.lineTotal), 0);
  const totalVat = items.reduce((sum, it) => sum + it.vatAmount, 0);
  const grandTotal = subTotal - totalDiscount + totalVat;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    if (!selectedCustomer) {
      setFormError('Lütfen cari seçin.'); showToast('Lütfen cari seçin.', 'warning');
      setIsCustomerSelectorOpen(true);
      return;
    }
    if (items.length === 0) {
      setFormError('En az bir ürün kalemi eklemelisiniz.'); showToast('En az bir ürün kalemi eklemelisiniz.', 'warning');
      setIsProductSelectorOpen(true);
      return;
    }
    if (items.some(item => !validQuantity(item.quantity, item.unit, !!orderEntry))) {
      setFormError('Her ürün için geçerli bir miktar giriniz.'); showToast('Her ürün için geçerli bir miktar giriniz.', 'warning');
      return;
    }

    setFormError('');
    draft.clear();
    setSaving(true);
    try {
      const lines = items.map(({ priceLocked: _locked, ...item }) => item);
      if (orderEntry) {
        await api.createOrder({ type: quoteType === 'PURCHASE_QUOTE' ? 'PURCHASE_ORDER' : 'SALES_ORDER',
          customerId: selectedCustomer.id, warehouseId: orderEntry.warehouseId, date, deliveryDate: validUntil, notes, items: lines });
        showToast('Sipariş kaydedildi ve onaya gönderildi.', 'success');
        triggerRefresh();
        onClose();
        return;
      }
      const payload = {
        type: effectiveQuoteType,
        customerId: selectedCustomer.id,
        date,
        validUntil,
        termsAndConditions,
        ...(paymentTerms ? { paymentTerms } : {}),
        ...(deliveryTerms ? { deliveryTerms } : {}),
        ...(exclusions ? { exclusions } : {}),
        ...(preparedBy ? { preparedBy } : {}),
        ...(quoteLogoDataUrl ? { quoteLogoDataUrl } : {}),
        notes,
        quoteTemplate,
        items: lines,
      };
      const res = isEdit && quoteToEdit
        ? await api.updateQuote(quoteToEdit.id, payload)
        : await api.createQuote(payload);

      if (res.success && res.quote) {
        showToast(isEdit ? 'Teklif güncellendi.' : res.message, 'success');
        triggerRefresh();
        onClose();
        openPrintModal('QUOTE', `Fiyat Teklifi (${res.quote.quoteNo})`, res.quote);
      }
    } catch (err: any) {
      draft.keepIfRejected(err);
      const m = err?.message || (orderEntry ? 'Sipariş kaydedilemedi.' : 'Teklif kaydedilemedi.');
      setFormError(m);
      showToast(m, 'error');
    } finally { setSaving(false); }
  };

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={() => { if (!saving) onClose(); }}
        title={orderEntry ? 'Yeni Sipariş' : isEdit ? `Teklifi Düzenle — ${quoteToEdit?.quoteNo}` : `Yeni ${effectiveQuoteType === 'SALES_QUOTE' ? 'Satış Teklifi (Müşteriye)' : 'Alış Teklifi (Tedarikçiden)'} Hazırla`}
        size="full"
        footer={
          <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
                {hasDraft && draft.canKeep ? 'Taslağı sakla ve kapat' : 'İptal'}
              </button>
              {hasDraft && draft.canKeep && <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => {
                if (window.confirm('Bu belge taslağı silinsin mi?')) { draft.clear(); onClose(); }
              }}>Taslağı sil</button>}
              <button type="button" className="btn btn-primary" onClick={handleSubmit} disabled={saving}>
                {orderEntry ? 'Siparişi Kaydet' : isEdit ? 'Teklifi Güncelle & Yazdır' : 'Teklifi Kaydet & Yazdır'}
              </button>
            </div>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {draft.restored && <p role="status">Belge taslağı geri yüklendi.</p>}
          {formError && (
            <div role="alert" className="alert alert-danger" style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
              <span style={{ flex: 1 }}>{formError}</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFormError('')}>Kapat</button>
            </div>
          )}
          
          {/* Cari & Tarih Paneli */}
          <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 1fr', gap: '14px' }}>
            <div style={{ background: 'var(--bg-surface-secondary)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Building size={16} />
                  Muhatap Cari Kart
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

            {/* Tarihler & Proje Notu */}
            <div style={{ background: 'var(--bg-surface-secondary)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '12px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div className="form-group">
                <label className="form-label required">{orderEntry ? 'Sipariş Tarihi' : 'Teklif Tarihi'}</label>
                <input
                  type="date"
                  className="form-input"
                  value={date}
                  onChange={e => setDate(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label required">{orderEntry ? 'Teslim Tarihi' : 'Geçerlilik Tarihi'}</label>
                <input
                  type="date"
                  className="form-input"
                  value={validUntil}
                  onChange={e => setValidUntil(e.target.value)}
                />
              </div>

              <div className="form-group" style={{ gridColumn: 'span 2' }}>
                <label className="form-label">{orderEntry ? 'Sipariş Notu' : 'Teklif Notu / Proje Başlığı'}</label>
                <input
                  type="text"
                  className="form-input"
                  placeholder="Örn: 2026 Ofis Yenileme Paketi"
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                />
              </div>

              {/* 2026-12-21: teklif/proforma şablonu — müşteri seçilince cari kartındaki
                  şablon ön seçilir; burada değiştirilebilir. "Firma Varsayılanı" = Ayarlar → Fatura Tasarımı. */}
              {!orderEntry && (
                <div className="form-group" style={{ gridColumn: 'span 2' }}>
                  <label className="form-label" htmlFor="quote-template-select">Teklif Şablonu</label>
                  <select id="quote-template-select" className="form-select" aria-label="Teklif şablonu"
                    value={quoteTemplate} onChange={e => setQuoteTemplate(e.target.value)}>
                    {CUSTOMER_QUOTE_TEMPLATE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
              )}

              {!orderEntry && (
                <>
                  <div className="form-group" style={{ gridColumn: 'span 2' }}>
                    <label className="form-label" htmlFor="quote-prepared-by">Teklifi Hazırlayan</label>
                    <input id="quote-prepared-by" className="form-input" type="text" placeholder="örn. Adınız Soyadınız"
                      value={preparedBy} onChange={e => setPreparedBy(e.target.value)} />
                  </div>
                  <div className="form-group" style={{ gridColumn: 'span 2' }}>
                    <label className="form-label">Teklif Logosu (ayrıca — bu teklife özel)</label>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                      <input ref={quoteLogoInputRef} type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" hidden onChange={handleQuoteLogoFile} aria-label="Teklif logosu yükle" />
                      <button type="button" className="btn btn-secondary btn-sm" onClick={() => quoteLogoInputRef.current?.click()}>
                        <Upload size={13} /> {quoteLogoDataUrl ? 'Teklif Logosunu Değiştir' : 'Ayrıca Logo Yükle'}
                      </button>
                      {quoteLogoDataUrl ? (
                        <>
                          <img src={quoteLogoDataUrl} alt="Teklif logosu" style={{ height: '36px', maxWidth: '140px', objectFit: 'contain', border: '1px solid var(--border-color)', borderRadius: '6px', padding: '2px' }} />
                          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setQuoteLogoDataUrl('')}>Kaldır (firma logosu basılır)</button>
                        </>
                      ) : (
                        <span style={{ fontSize: 'var(--fs-xs)', color: 'var(--text-muted)' }}>Boş bırakırsanız Ayarlar’daki firma logosu basılır. En fazla 300 KB.</span>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Kalemler Tablosu */}
          <div style={{ border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden' }}>
            <div style={{ padding: '8px 14px', background: 'var(--bg-surface-secondary)', borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontWeight: 700, fontSize: '13px' }}>Teklif Kalemleri ({items.length})</span>
              <div style={{ display: 'flex', gap: '6px' }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => setIsProductSelectorOpen(true)}>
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
                  <th>Ürün / Hizmet Açıklaması</th>
                  <th style={{ width: '85px', textAlign: 'center' }}>Miktar</th>
                  <th style={{ width: '70px', textAlign: 'center' }}>Birim</th>
                  <th style={{ width: '135px', textAlign: 'right' }}>Birim Fiyat</th>
                  <th style={{ width: '70px', textAlign: 'center' }}>İsk %</th>
                  <th style={{ width: '70px', textAlign: 'center' }}>KDV %</th>
                  <th style={{ width: '110px', textAlign: 'right' }}>Net Tutar</th>
                  <th style={{ width: '110px', textAlign: 'right' }}>Toplam (KDV Dahil)</th>
                  <th style={{ width: '40px' }}></th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={11} style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)' }}>
                      Teklif kalemi eklemek için yukarıdaki <strong>"Ürünler Penceresinden Ekle"</strong> butonuna tıklayın.
                    </td>
                  </tr>
                ) : (
                  items.map((item, idx) => (
                    <tr key={idx}>
                      <td style={{ textAlign: 'center', color: 'var(--text-muted)' }}>{idx + 1}</td>
                      <td style={{ fontWeight: 600, color: 'var(--primary)', fontFamily: 'var(--font-mono)' }}>
                        {item.productCode}
                      </td>
                      <td style={{ fontWeight: 600 }}>{item.productName}</td>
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
                      </td>
                      <td>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          className="form-input"
                          style={{ width: '100%', padding: '4px', textAlign: 'center', fontSize: '12px' }}
                          value={item.discount1}
                          onChange={e => handleUpdateItem(idx, 'discount1', e.target.value)}
                        />
                      </td>
                      <td>
                        <select
                          className="form-select"
                          style={{ width: '100%', padding: '4px', textAlign: 'center', fontSize: '12px' }}
                          value={item.vatRate}
                          onChange={e => handleUpdateItem(idx, 'vatRate', Number(e.target.value))}
                        >
                          <option value="0">%0</option>
                          <option value="1">%1</option>
                          <option value="10">%10</option>
                          <option value="20">%20</option>
                        </select>
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 600 }}>
                        {item.lineTotal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--primary)' }}>
                        {item.lineGrandTotal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺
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

          {/* Şartname & Toplamlar */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 320px', gap: '16px' }}>
            <div hidden={!!orderEntry} style={{ display: orderEntry ? 'none' : 'flex', flexDirection: 'column', gap: '10px' }}>
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Teklifle İlgili Bilgiler (Şartlar)</label>
                <textarea className="form-textarea" rows={3} aria-label="Teklif şartları"
                  placeholder="Her satıra bir şart yazın (örn: Fiyatımıza %20 KDV dahil değildir.)"
                  value={termsAndConditions} onChange={e => setTermsAndConditions(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Ödeme Bilgileri</label>
                <textarea className="form-textarea" rows={2} aria-label="Ödeme bilgileri"
                  placeholder="örn: Proje başlangıcında tutarın %60’ı tahsil edilir; kalan ödeme teslimde."
                  value={paymentTerms} onChange={e => setPaymentTerms(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Teslim / Garanti</label>
                <textarea className="form-textarea" rows={2} aria-label="Teslim ve garanti bilgileri"
                  placeholder="örn: İş teslim süresi malzeme teslimi sonrası 3-5 iş günüdür; ürünler 2 yıl garantilidir."
                  value={deliveryTerms} onChange={e => setDeliveryTerms(e.target.value)} />
              </div>
              <div className="form-group">
                <label className="form-label" style={{ fontWeight: 600 }}>Dahil Olmayan Ürün, Hizmet ve Bedeller</label>
                <textarea className="form-textarea" rows={2} aria-label="Dahil olmayanlar"
                  placeholder="Her satıra bir madde yazın (örn: Ürünlerin kargo bedelleri)"
                  value={exclusions} onChange={e => setExclusions(e.target.value)} />
              </div>
            </div>

            <div style={{ background: 'var(--bg-surface-secondary)', padding: '14px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '6px' }}>
                <span>Ara Toplam:</span>
                <strong>{subTotal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺</strong>
              </div>
              {totalDiscount > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '6px', color: 'var(--danger-text)' }}>
                  <span>Toplam İskonto:</span>
                  <strong>-{totalDiscount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺</strong>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '6px' }}>
                <span>Toplam KDV:</span>
                <strong>+{totalVat.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '16px', fontWeight: 800, color: 'var(--primary)', borderTop: '1px solid var(--border-color)', paddingTop: '8px' }}>
                <span>GENEL TOPLAM:</span>
                <span>{grandTotal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺</span>
              </div>
            </div>
          </div>
        </div>
      </Modal>

      {/* Ortak Modallar */}
      <CustomerSelectorModal
        isOpen={isCustomerSelectorOpen}
        onClose={() => setIsCustomerSelectorOpen(false)}
        onSelect={cust => { setSelectedCustomer(cust); if (cust.quoteTemplate) setQuoteTemplate(cust.quoteTemplate); }}
        filterType={effectiveQuoteType === 'PURCHASE_QUOTE' ? 'SUPPLIER' : 'CUSTOMER'}
      />

      <ProductSelectorModal
        isOpen={isProductSelectorOpen}
        onClose={() => setIsProductSelectorOpen(false)}
        onSelect={handleAddProductToItems}
        onSelectMany={selection => selection.forEach(({ product, variant }) => handleAddProductToItems(product, variant))}
        priceType={effectiveQuoteType === 'PURCHASE_QUOTE' ? 'PURCHASE' : 'SALE'}
      />

      <QuickCustomerCreateModal
        isOpen={isQuickCustomerOpen}
        onClose={() => setIsQuickCustomerOpen(false)}
        onCustomerCreated={cust => { setSelectedCustomer(cust); if (cust.quoteTemplate) setQuoteTemplate(cust.quoteTemplate); }}
      />

      <QuickProductCreateModal
        isOpen={isQuickProductOpen}
        onClose={() => setIsQuickProductOpen(false)}
        onProductCreated={handleAddProductToItems}
      />
    </>
  );
};

