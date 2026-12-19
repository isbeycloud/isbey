import React, { useState, useEffect, useId } from 'react';
import { Modal } from './Modal';
import { CustomerTaxIdField } from './CustomerTaxIdField';
import type { Customer, CustomerType, PriceList } from '../../types';
import { api } from '../../services/api';
import { useToast } from '../../context/ToastContext';
import { DEFAULT_CUSTOMER_CITY, DEFAULT_CUSTOMER_TYPE, validateCustomerTaxId, CUSTOMER_PRICE_BASIS_OPTIONS, CUSTOMER_CURRENCY_OPTIONS } from '../../utils/customerRegistration';
import { UserPlus, Save, Phone, Mail, Hash } from 'lucide-react';

interface QuickCustomerCreateModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCustomerCreated: (customer: Customer) => void;
  initialTitle?: string;
}

export const QuickCustomerCreateModal: React.FC<QuickCustomerCreateModalProps> = ({
  isOpen,
  onClose,
  onCustomerCreated,
  initialTitle = '',
}) => {
  const { showToast } = useToast();
  const formId = useId();

  const [title, setTitle] = useState('');
  const [code, setCode] = useState('');
  const [type, setType] = useState<CustomerType>(DEFAULT_CUSTOMER_TYPE);
  const [taxNumber, setTaxNumber] = useState('');
  const [taxIdError, setTaxIdError] = useState('');
  const [taxOffice, setTaxOffice] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState(DEFAULT_CUSTOMER_CITY);
  const [district, setDistrict] = useState('');
  const [maturityDays, setMaturityDays] = useState<number>(30);
  const [riskLimit, setRiskLimit] = useState<number>(50000);
  // 2026-10-12: Hızlı cari de fiyat listesine bağlanabilir; aksi hâlde buradan
  // açılan cariler liste seçeneğinden yoksun kalırdı (tutarsız davranış).
  const [priceListId, setPriceListId] = useState('');
  // 2026-12-19: hızlı cari de fiyat tipi + para birimi seçebilir.
  const [defaultPriceBasis, setDefaultPriceBasis] = useState('');
  const [currency, setCurrency] = useState('TRY');
  const [priceLists, setPriceLists] = useState<PriceList[]>([]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setTitle(initialTitle);
      setType(DEFAULT_CUSTOMER_TYPE);
      setCode('CAR-' + Date.now().toString().slice(-4));
      setTaxNumber('');
      setTaxIdError('');
      setTaxOffice('');
      setPhone('');
      setEmail('');
      setAddress('');
      setCity(DEFAULT_CUSTOMER_CITY);
      setDistrict('');
      setMaturityDays(30);
      setRiskLimit(50000);
      setPriceListId('');
      setDefaultPriceBasis('');
      setCurrency('TRY');
      // Liste yükleme hatası hızlı cari oluşturmayı ENGELLEMEZ.
      api.getPriceLists({ activeOnly: true })
        .then(res => { if (res.success) setPriceLists(res.priceLists); })
        .catch(err => console.error(err));
    }
  }, [isOpen, initialTitle]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!title.trim()) {
      showToast('Lütfen cari ünvanını veya adını giriniz.', 'warning');
      return;
    }

    const validation = validateCustomerTaxId(taxNumber);
    if (validation.error) {
      setTaxIdError(validation.error);
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        title: title.trim(),
        code: code.trim() || 'CAR-' + Date.now().toString().slice(-4),
        type,
        taxNumber: validation.value,
        taxOffice: taxOffice.trim(),
        phone: phone.trim(),
        email: email.trim(),
        address: address.trim(),
        city: city.trim(),
        district: district.trim(),
        priceListId: priceListId || undefined,
        defaultPriceBasis: (defaultPriceBasis || undefined) as Customer['defaultPriceBasis'],
        currency,
        maturityDays: Number(maturityDays) || 30,
        riskLimit: Number(riskLimit) || 50000,
        balance: 0,
        totalDebit: 0,
        totalCredit: 0,
        active: true,
      };

      const res = await api.createCustomer(payload);
      if (res.success && res.customer) {
        showToast(`"${res.customer.title}" cari kartı oluşturuldu ve seçildi.`, 'success');
        onCustomerCreated(res.customer);
        onClose();
      }
    } catch (err: any) {
      showToast(err.message || 'Cari kart oluşturulurken hata oluştu.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Hızlı Yeni Cari Kart Ekle"
      size="medium"
    >
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
        <div style={{ background: 'var(--primary-light)', padding: '10px 14px', borderRadius: '8px', border: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <UserPlus size={18} color="var(--primary)" />
          <span style={{ fontSize: '12px', color: 'var(--text-main)' }}>
            Oluşturulan cari anında seçilecek ve faturanızdaki mevcut kalemler korunacaktır.
          </span>
        </div>

        {/* Cari Tipi & Cari Kodu */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
          <div className="form-group">
            <label className="form-label" htmlFor={`${formId}-type`} style={{ fontWeight: 600 }}>Cari Türü</label>
            <select
              id={`${formId}-type`}
              className="form-select"
              value={type}
              onChange={e => setType(e.target.value as CustomerType)}
            >
              <option value="CUSTOMER">Müşteri (Alıcı)</option>
              <option value="SUPPLIER">Tedarikçi (Satıcı)</option>
              <option value="BOTH">Hem Alıcı Hem Satıcı</option>
            </select>
          </div>

          <div className="form-group">
            <label className="form-label">Cari Kodu</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Hash size={15} color="var(--text-muted)" />
              <input
                type="text"
                className="form-input"
                value={code}
                onChange={e => setCode(e.target.value)}
                placeholder="CAR-XXXX"
              />
            </div>
          </div>

          {/* 2026-10-12: Satış fiyat listesi (isteğe bağlı) */}
          <div className="form-group">
            <label className="form-label">Satış Fiyat Listesi</label>
            <select
              className="form-select"
              value={priceListId}
              onChange={e => setPriceListId(e.target.value)}
            >
              <option value="">Taban Fiyat (liste yok)</option>
              {priceLists.map(list => (
                <option key={list.id} value={list.id}>
                  {list.name}{list.isDefault ? ' (Varsayılan)' : ''}
                </option>
              ))}
            </select>
          </div>

          {/* 2026-12-19: fiyat tipi (varsayılan fiyat kaynağı) + para birimi. */}
          <div className="form-group">
            <label className="form-label">Fiyat Tipi</label>
            <select aria-label="Fiyat Tipi" className="form-select" value={defaultPriceBasis} onChange={e => setDefaultPriceBasis(e.target.value)}>
              {CUSTOMER_PRICE_BASIS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>

          <div className="form-group">
            <label className="form-label">Para Birimi</label>
            <select aria-label="Para Birimi" className="form-select" value={currency} onChange={e => setCurrency(e.target.value)}>
              {CUSTOMER_CURRENCY_OPTIONS.map(code => <option key={code} value={code}>{code === 'TRY' ? 'TRY (₺)' : code}</option>)}
            </select>
          </div>
        </div>

        {/* Ünvan */}
        <div className="form-group">
          <label className="form-label" htmlFor={`${formId}-title`} style={{ fontWeight: 700 }}>
            Firma Ünvanı / Ad Soyad <span style={{ color: 'var(--danger-text)' }}>*</span>
          </label>
          <input
            id={`${formId}-title`}
            type="text"
            className="form-input"
            placeholder="Örn: ABC Dayanıklı Tüketim Malları Ltd. Şti."
            value={title}
            onChange={e => setTitle(e.target.value)}
            required
            autoFocus
          />
        </div>

        {/* Vergi No & Vergi Dairesi */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
          <CustomerTaxIdField
            value={taxNumber}
            error={taxIdError}
            disabled={submitting}
            currentTitle={title}
            onMatch={setTitle}
            onProfile={profile => {
              setTitle(current => (current.trim() ? current : (profile.title || current)));
              if (profile.taxOffice) setTaxOffice(current => (current.trim() ? current : profile.taxOffice!));
              if (profile.city) setCity(current => (current.trim() ? current : profile.city!));
              if (profile.district) setDistrict(current => (current.trim() ? current : profile.district!));
            }}
            // Sokak adresi yalnız kullanıcı kabul ederse ve alan boşsa.
            onAddressAccepted={next => setAddress(current => (current.trim() ? current : next))}
            onChange={value => {
              setTaxNumber(value);
              setTaxIdError('');
            }}
          />

          <div className="form-group">
            <label className="form-label">Vergi Dairesi</label>
            <input
              type="text"
              className="form-input"
              value={taxOffice}
              onChange={e => setTaxOffice(e.target.value)}
              placeholder="Örn: Kadıköy V.D."
            />
          </div>
        </div>

        {/* Telefon & E-posta */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
          <div className="form-group">
            <label className="form-label" htmlFor={`${formId}-phone`}>Telefon</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Phone size={15} color="var(--text-muted)" />
              <input
                id={`${formId}-phone`}
                type="tel"
                className="form-input"
                value={phone}
                onChange={e => setPhone(e.target.value)}
                placeholder="0532 XXX XX XX"
              />
            </div>
          </div>

          <div className="form-group">
            <label className="form-label">E-Posta</label>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Mail size={15} color="var(--text-muted)" />
              <input
                type="email"
                className="form-input"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="muhasebe@firma.com"
              />
            </div>
          </div>
        </div>

        <div className="form-grid-2">
          <div className="form-group">
            <label className="form-label" htmlFor={`${formId}-city`}>İl</label>
            <input
              id={`${formId}-city`}
              type="text"
              className="form-input"
              value={city}
              onChange={e => setCity(e.target.value)}
              placeholder="Örn: Adana"
            />
          </div>

          <div className="form-group">
            <label className="form-label" htmlFor={`${formId}-district`}>İlçe</label>
            <input
              id={`${formId}-district`}
              type="text"
              className="form-input"
              value={district}
              onChange={e => setDistrict(e.target.value)}
              placeholder="Örn: Seyhan"
            />
          </div>
        </div>

        <div className="form-group">
          <label className="form-label" htmlFor={`${formId}-address`}>Açık Adres</label>
          <input
            id={`${formId}-address`}
            type="text"
            className="form-input"
            value={address}
            onChange={e => setAddress(e.target.value)}
            placeholder="Mahalle, Cadde, No..."
          />
        </div>

        {/* Vade & Risk Limiti */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
          <div className="form-group">
            <label className="form-label">Ödeme Vadesi (Gün)</label>
            <input
              type="number"
              className="form-input"
              min="0"
              value={maturityDays}
              onChange={e => setMaturityDays(Number(e.target.value))}
            />
          </div>

          <div className="form-group">
            <label className="form-label">Kredi / Risk Limiti (TL)</label>
            <input
              type="number"
              className="form-input"
              min="0"
              step="1000"
              value={riskLimit}
              onChange={e => setRiskLimit(Number(e.target.value))}
            />
          </div>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '12px' }}>
          <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
            İptal
          </button>
          <button type="submit" className="btn btn-primary" disabled={submitting}>
            <Save size={16} />
            <span>{submitting ? 'Kaydediliyor...' : 'Kaydet ve Belgeye Seç'}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
};
