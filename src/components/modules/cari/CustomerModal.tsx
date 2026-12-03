import React, { useState, useEffect, useId } from 'react';
import { Modal } from '../../common/Modal';
import { CustomerTaxIdField } from '../../common/CustomerTaxIdField';
import type { Customer, CustomerType, PriceList } from '../../../types';
import { api } from '../../../services/api';
import { DEFAULT_CUSTOMER_CITY, DEFAULT_CUSTOMER_TYPE, validateCustomerTaxId } from '../../../utils/customerRegistration';

import { useToast } from '../../../context/ToastContext';
import { useApp } from '../../../context/AppContext';

interface CustomerModalProps {
  isOpen: boolean;
  onClose: () => void;
  customerToEdit?: Customer | null;
}

const newCustomerForm = {
  title: '',
  contactName: '',
  type: DEFAULT_CUSTOMER_TYPE as CustomerType,
  taxNumber: '',
  taxOffice: '',
  phone: '',
  email: '',
  address: '',
  city: DEFAULT_CUSTOMER_CITY,
  district: '',
  iban: '',
  priceListId: '',
  riskLimit: 100000,
  maturityDays: 30,
  notes: '',
};

export const CustomerModal: React.FC<CustomerModalProps> = ({ isOpen, onClose, customerToEdit }) => {
  const { showToast } = useToast();
  const { triggerRefresh } = useApp();
  const formId = useId();

  // 2026-10-12: Carinin bağlanabileceği satış fiyat listeleri.
  const [priceLists, setPriceLists] = useState<PriceList[]>([]);

  const [formData, setFormData] = useState(newCustomerForm);
  const [taxIdError, setTaxIdError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    // Fiyat listesi yükleme hatası cari kaydını ENGELLEMEZ: liste seçimi
    // isteğe bağlıdır, uç düşse bile taban fiyatla çalışmaya devam edilir.
    api.getPriceLists({ activeOnly: true })
      .then(res => { if (res.success) setPriceLists(res.priceLists); })
      .catch(err => console.error(err));
  }, [isOpen]);

  useEffect(() => {
    setTaxIdError('');
    if (customerToEdit) {
      setFormData({
        title: customerToEdit.title,
        contactName: customerToEdit.contactName || '',
        type: customerToEdit.type,
        taxNumber: customerToEdit.taxNumber || '',
        taxOffice: customerToEdit.taxOffice || '',
        phone: customerToEdit.phone || '',
        email: customerToEdit.email || '',
        address: customerToEdit.address || '',
        city: customerToEdit.city || '',
        district: customerToEdit.district || '',
        iban: customerToEdit.iban || '',
        priceListId: customerToEdit.priceListId || '',
        riskLimit: customerToEdit.riskLimit || 100000,
        maturityDays: customerToEdit.maturityDays || 30,
        notes: customerToEdit.notes || '',
      });
    } else {
      setFormData(newCustomerForm);
    }
  }, [customerToEdit, isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!formData.title.trim() || !formData.phone.trim()) {
      showToast('Lütfen Ünvan ve Telefon alanlarını doldurunuz.', 'warning');
      return;
    }

    let taxNumber: string | undefined;
    if (!customerToEdit || formData.taxNumber !== (customerToEdit.taxNumber || '')) {
      const validation = validateCustomerTaxId(formData.taxNumber);
      if (validation.error) {
        setTaxIdError(validation.error);
        return;
      }
      taxNumber = validation.value;
    }

    const payload = { ...formData, taxNumber, city: formData.city.trim(), district: formData.district.trim() };
    setSubmitting(true);
    try {
      const res = customerToEdit
        ? await api.updateCustomer(customerToEdit.id, payload)
        : await api.createCustomer(payload);
      if (res.success) {
        showToast(res.message, 'success');
        triggerRefresh();
        onClose();
      }
    } catch (err: any) {
      showToast(err.message || 'Cari kart kaydedilemedi.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={customerToEdit ? `Cari Düzenle: ${customerToEdit.title}` : 'Yeni Cari Kart Oluştur'}
      size="large"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            İptal
          </button>
          <button type="submit" form={formId} className="btn btn-primary" disabled={submitting}>
            {customerToEdit ? 'Güncelle' : 'Kaydet'}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={handleSubmit}>
        <div className="form-grid-3">
          <div className="form-group" style={{ gridColumn: 'span 2' }}>
            <label className="form-label required" htmlFor={`${formId}-title`}>Cari Ünvan / Firma Adı</label>
            <input
              id={`${formId}-title`}
              type="text"
              className="form-input"
              required
              placeholder="Örn: ABC Ticaret San. A.Ş."
              value={formData.title}
              onChange={e => setFormData({ ...formData, title: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label className="form-label required" htmlFor={`${formId}-type`}>Cari Tipi</label>
            <select
              id={`${formId}-type`}
              className="form-select"
              value={formData.type}
              onChange={e => setFormData({ ...formData, type: e.target.value as CustomerType })}
            >
              <option value="CUSTOMER">Müşteri (Alıcı)</option>
              <option value="SUPPLIER">Tedarikçi (Satıcı)</option>
              <option value="BOTH">Hem Alıcı Hem Satıcı</option>
            </select>
          </div>
        </div>

        <div className="form-grid-3">
          <div className="form-group">
            <label className="form-label required" htmlFor={`${formId}-phone`}>Telefon</label>
            <input
              id={`${formId}-phone`}
              type="text"
              className="form-input"
              required
              placeholder="Örn: 0212 555 01 23"
              value={formData.phone}
              onChange={e => setFormData({ ...formData, phone: e.target.value })}
            />
          </div>

          {/* 2026-10-12: Carinin satış fiyat listesi. Belge satırı bu listenin
              fiyatını otomatik getirir; boşsa ürünün taban fiyatı kullanılır. */}
          <div className="form-group">
            <label className="form-label">Satış Fiyat Listesi</label>
            <select
              className="form-select"
              value={formData.priceListId}
              onChange={e => setFormData({ ...formData, priceListId: e.target.value })}
            >
              <option value="">Taban Fiyat (liste yok)</option>
              {priceLists.map(list => (
                <option key={list.id} value={list.id}>
                  {list.name}{list.isDefault ? ' (Varsayılan)' : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label className="form-label">Yetkili Kişi</label>
            <input
              type="text"
              className="form-input"
              placeholder="Örn: Ahmet Yılmaz"
              value={formData.contactName}
              onChange={e => setFormData({ ...formData, contactName: e.target.value })}
            />
          </div>

          <div className="form-group">
            <label className="form-label">E-Posta</label>
            <input
              type="email"
              className="form-input"
              placeholder="muhasebe@firma.com"
              value={formData.email}
              onChange={e => setFormData({ ...formData, email: e.target.value })}
            />
          </div>
        </div>

        <div className="form-grid-3">
          <div className="form-group">
            <label className="form-label" htmlFor={`${formId}-taxoffice`}>Vergi Dairesi</label>
            <input
              id={`${formId}-taxoffice`}
              type="text"
              className="form-input"
              placeholder="Örn: Kadıköy"
              value={formData.taxOffice}
              onChange={e => setFormData({ ...formData, taxOffice: e.target.value })}
            />
          </div>

          <CustomerTaxIdField
            key={customerToEdit?.id ?? 'new-customer'}
            value={formData.taxNumber}
            error={taxIdError}
            disabled={submitting}
            currentTitle={formData.title}
            onMatch={title => setFormData(current => (current.title.trim() ? current : { ...current, title }))}
            // 2026-12-03: Getirilen vergi dairesi/adres/il/ilçe forma yazılır.
            // Kullanıcının ELLE girdiği değer EZİLMEZ; yalnız boş alanlar dolar.
            // Ünvan + vergi dairesi + il/ilçe: YALNIZ BOŞ alanlar dolar.
            onProfile={profile => setFormData(current => ({
              ...current,
              title: current.title.trim() ? current.title : (profile.title || current.title),
              taxOffice: current.taxOffice.trim() ? current.taxOffice : (profile.taxOffice || ''),
              city: current.city.trim() && current.city !== DEFAULT_CUSTOMER_CITY ? current.city : (profile.city || current.city),
              district: current.district.trim() ? current.district : (profile.district || ''),
            }))}
            // Sokak adresi: yalnız kullanıcı "Adresi aktar" derse VE alan boşsa.
            onAddressAccepted={address => setFormData(current => ({
              ...current,
              address: current.address.trim() ? current.address : address,
            }))}
            onChange={taxNumber => {
              setFormData(current => ({ ...current, taxNumber }));
              setTaxIdError('');
            }}
          />

          <div className="form-group">
            <label className="form-label">IBAN Numarası</label>
            <input
              type="text"
              className="form-input"
              placeholder="TR00 0000 0000 0000 0000 0000 00"
              value={formData.iban}
              onChange={e => setFormData({ ...formData, iban: e.target.value })}
            />
          </div>
        </div>

        <div className="form-grid-2">
          <div className="form-group">
            <label className="form-label">Risk Limiti (TL)</label>
            <input
              type="number"
              className="form-input"
              value={formData.riskLimit}
              onChange={e => setFormData({ ...formData, riskLimit: Number(e.target.value) })}
            />
          </div>

          <div className="form-group">
            <label className="form-label">Standart Vade Günü</label>
            <input
              type="number"
              className="form-input"
              value={formData.maturityDays}
              onChange={e => setFormData({ ...formData, maturityDays: Number(e.target.value) })}
            />
          </div>
        </div>

        <div className="form-grid-2">
          <div className="form-group">
            <label className="form-label" htmlFor={`${formId}-city`}>İl</label>
            <input
              id={`${formId}-city`}
              type="text"
              className="form-input"
              placeholder="Örn: Adana"
              value={formData.city}
              onChange={e => setFormData({ ...formData, city: e.target.value })}
            />
          </div>
          <div className="form-group">
            <label className="form-label" htmlFor={`${formId}-district`}>İlçe</label>
            <input
              id={`${formId}-district`}
              type="text"
              className="form-input"
              placeholder="Örn: Seyhan"
              value={formData.district}
              onChange={e => setFormData({ ...formData, district: e.target.value })}
            />
          </div>
        </div>

        <div className="form-group">
          <label className="form-label" htmlFor={`${formId}-address`}>Açık Adres</label>
          <textarea
            id={`${formId}-address`}
            className="form-textarea"
            rows={2}
            placeholder="Cadde, sokak, bina ve kapı no"
            value={formData.address}
            onChange={e => setFormData({ ...formData, address: e.target.value })}
          />
        </div>
      </form>
    </Modal>
  );
};
