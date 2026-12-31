import React, { useState, useEffect, useId } from 'react';
import { Modal } from '../../common/Modal';
import { CustomerTaxIdField } from '../../common/CustomerTaxIdField';
import type { Customer, CustomerContact, CustomerType, PriceList } from '../../../types';
import { api } from '../../../services/api';
import { DEFAULT_CUSTOMER_CITY, DEFAULT_CUSTOMER_TYPE, validateCustomerTaxId, normalizeCustomerContacts, CUSTOMER_PRICE_BASIS_OPTIONS, CUSTOMER_CURRENCY_OPTIONS, CUSTOMER_QUOTE_TEMPLATE_OPTIONS } from '../../../utils/customerRegistration';
import { Plus, Trash2 } from 'lucide-react';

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
  // 2026-12-19: Cari kartı fiyat tipi (varsayılan fiyat kaynağı) + para birimi.
  defaultPriceBasis: '' as string,
  quoteTemplate: '' as string,
  currency: 'TRY',
  riskLimit: 100000,
  maturityDays: 30,
  // 2026-12-17: Çalışma koşulları (Logo Cloud uyarlaması). Boş = uygulanmaz.
  withholdingRate: '' as string | number,
  discount1: '' as string | number,
  discount2: '' as string | number,
  discount3: '' as string | number,
  discount4: '' as string | number,
  discount5: '' as string | number,
  vatExempt: false,
  notes: '',
};

export const CustomerModal: React.FC<CustomerModalProps> = ({ isOpen, onClose, customerToEdit }) => {
  const { showToast } = useToast();
  const { triggerRefresh } = useApp();
  const formId = useId();

  // 2026-10-12: Carinin bağlanabileceği satış fiyat listeleri.
  const [priceLists, setPriceLists] = useState<PriceList[]>([]);

  const [formData, setFormData] = useState(newCustomerForm);
  // 2026-12-30: Birden fazla yetkili kişi satırları. İlk satır kayıt sırasında
  // contactName/email/phone alanlarıyla senkronlanır (geriye dönük uyum).
  const [contacts, setContacts] = useState<CustomerContact[]>([{ name: '' }]);
  const updateContact = (index: number, field: keyof CustomerContact, value: string) =>
    setContacts(previous => previous.map((row, i) => (i === index ? { ...row, [field]: value } : row)));
  const addContactRow = () => setContacts(previous => [...previous, { name: '' }]);
  const removeContactRow = (index: number) =>
    setContacts(previous => (previous.length <= 1 ? [{ name: '' }] : previous.filter((_, i) => i !== index)));
  const [taxIdError, setTaxIdError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // 2026-12-22: Kalıcı modal-içi hata (toast 4 sn'de kayboluyordu).
  const [formError, setFormError] = useState('');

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
        defaultPriceBasis: customerToEdit.defaultPriceBasis || '',
        quoteTemplate: customerToEdit.quoteTemplate || '',
        currency: (customerToEdit.currency || 'TRY').toUpperCase(),
        riskLimit: customerToEdit.riskLimit || 100000,
        maturityDays: customerToEdit.maturityDays || 30,
        withholdingRate: customerToEdit.withholdingRate ?? '',
        discount1: customerToEdit.discount1 ?? '',
        discount2: customerToEdit.discount2 ?? '',
        discount3: customerToEdit.discount3 ?? '',
        discount4: customerToEdit.discount4 ?? '',
        discount5: customerToEdit.discount5 ?? '',
        vatExempt: !!customerToEdit.vatExempt,
        notes: customerToEdit.notes || '',
      });
      // 2026-12-30: Kayıtlı çoklu yetkili varsa onlardan, yoksa tekil alandan başlat.
      const savedContacts = customerToEdit.contacts?.length ? customerToEdit.contacts
        : (customerToEdit.contactName || customerToEdit.email ? [{ name: customerToEdit.contactName || '', ...(customerToEdit.email ? { email: customerToEdit.email } : {}) }] : []);
      setContacts(savedContacts.length ? savedContacts.map(c => ({ ...c })) : [{ name: '' }]);
    } else {
      setFormData(newCustomerForm);
      setContacts([{ name: '' }]);
    }
  }, [customerToEdit, isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError('');
    if (!formData.title.trim() || !formData.phone.trim()) {
      // 2026-12-23: Alan doğrulaması alanın kendi göstergesinde kalır; form-içi
      // kutu yalnız SUNUCU/kayıt hataları için (alert tekilliği + çift mesaj yok).
      const m = 'Lütfen Ünvan ve Telefon alanlarını doldurunuz.';
      showToast(m, 'warning');
      return;
    }

    let taxNumber: string | undefined;
    if (!customerToEdit || formData.taxNumber !== (customerToEdit.taxNumber || '')) {
      const validation = validateCustomerTaxId(formData.taxNumber);
      if (validation.error) {
        // 2026-12-23: Hata ALANIN kendi göstergesinde kalır (tek role=alert);
        // formError'a da yazmak aynı metni iki kez gösterip alert'i çoğaltıyordu.
        setTaxIdError(validation.error);
        return;
      }
      taxNumber = validation.value;
    }

    // 2026-12-17: Çalışma koşulları — boş bırakılan alan GÖNDERİLMEZ (mevcut
    // kayıtta değer varsa temizlemek için boş string yerine null gönderilir).
    const rate = (v: string | number) => (v === '' || v === undefined ? null : Number(v));
    const workTerms = {
      withholdingRate: rate(formData.withholdingRate),
      discount1: rate(formData.discount1),
      discount2: rate(formData.discount2),
      discount3: rate(formData.discount3),
      discount4: rate(formData.discount4),
      discount5: rate(formData.discount5),
      vatExempt: formData.vatExempt,
    };
    // 2026-12-30: Çoklu yetkili doğrulanır (ortak sunucu kuralıyla aynı).
    // Hiç satır girilmediyse contacts GÖNDERİLMEZ — eski kayıt davranışı sürer.
    const contactsNorm = normalizeCustomerContacts(contacts);
    if (contactsNorm.error) {
      showToast(contactsNorm.error, 'warning');
      return;
    }
    const cleanContacts = contactsNorm.value?.length ? contactsNorm.value : undefined;
    const firstContact = cleanContacts?.[0];
    const { withholdingRate: _w, discount1: _d1, discount2: _d2, discount3: _d3, discount4: _d4, discount5: _d5, vatExempt: _ve, ...baseForm } = formData;
    const payload: Partial<Customer> = {
      ...baseForm, taxNumber, city: formData.city.trim(), district: formData.district.trim(),
      // 2026-12-19: fiyat tipi (boş = AUTO) + para birimi (küçük harf → büyük).
      defaultPriceBasis: (formData.defaultPriceBasis || 'AUTO') as Customer['defaultPriceBasis'],
      quoteTemplate: (formData.quoteTemplate || undefined) as Customer['quoteTemplate'],
      // 2026-12-30: İlk yetkili tekil alanlarla senkronlanır; liste eklemeli taşınır.
      ...(cleanContacts ? {
        contacts: cleanContacts,
        contactName: firstContact?.name || formData.contactName,
        ...(firstContact?.email ? { email: firstContact.email } : {}),
        ...(firstContact?.phone ? { phone: firstContact.phone } : {}),
      } : {}),
      currency: (formData.currency || 'TRY').toUpperCase(),
      ...Object.fromEntries(Object.entries(workTerms).filter(([, v]) => v !== null)) as Pick<Customer, 'withholdingRate' | 'discount1' | 'discount2' | 'discount3' | 'discount4' | 'discount5' | 'vatExempt'>,
    };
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
      const m = err?.message || 'Cari kart kaydedilemedi.';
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
        {formError && (
          <div role="alert" className="alert alert-danger" style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', marginBottom: '10px' }}>
            <span style={{ flex: 1 }}>{formError}</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFormError('')}>Kapat</button>
          </div>
        )}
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

          {/* 2026-12-19: Cari FİYAT TİPİ (varsayılan fiyat kaynağı) — belge
              ekranında cari seçilince fiyat kaynağı bu değerle başlar. */}
          <div className="form-group">
            <label className="form-label" htmlFor={`${formId}-price-type`}>Fiyat Tipi</label>
            <select
              id={`${formId}-price-type`}
              className="form-select"
              value={formData.defaultPriceBasis}
              onChange={e => setFormData({ ...formData, defaultPriceBasis: e.target.value })}
            >
              {CUSTOMER_PRICE_BASIS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>

          {/* 2026-12-19: Cari PARA BİRİMİ — dövizli fiyatların bu cari için
              hangi para birimi üzerinden işleneceğini belirler. */}
          <div className="form-group">
            <label className="form-label" htmlFor={`${formId}-currency`}>Para Birimi</label>
            <select
              id={`${formId}-currency`}
              className="form-select"
              value={formData.currency}
              onChange={e => setFormData({ ...formData, currency: e.target.value })}
            >
              {CUSTOMER_CURRENCY_OPTIONS.map(code => (
                <option key={code} value={code}>{code === 'TRY' ? 'TRY (₺)' : code}</option>
              ))}
            </select>
          </div>

          {/* 2026-12-21: Cariye özel TEKLİF / PROFORMA şablonu. Boş = firma varsayılanı. */}
          <div className="form-group">
            <label className="form-label" htmlFor={`${formId}-quote-template`}>Teklif Şablonu</label>
            <select
              id={`${formId}-quote-template`}
              className="form-select"
              value={formData.quoteTemplate}
              onChange={e => setFormData({ ...formData, quoteTemplate: e.target.value })}
            >
              {CUSTOMER_QUOTE_TEMPLATE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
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

        {/* 2026-12-30: Çoklu yetkili kişiler — satır satır ekleme/silme. */}
        <div style={{ marginTop: '14px', paddingTop: '10px', borderTop: '1px solid var(--border-light)' }}>
          <div style={{ fontWeight: 700, fontSize: '13px', marginBottom: '8px' }}>Yetkili Kişiler</div>
          <p style={{ fontSize: '11px', color: 'var(--text-muted)', margin: '0 0 8px' }}>
            Birden fazla yetkili ekleyebilirsiniz. İlk yetkili, kart üzerindeki yetkili adı ve e-postayla aynı bilgi olarak saklanır.
          </p>
          {contacts.map((row, index) => (
            <div key={index} style={{ display: 'grid', gridTemplateColumns: '1.4fr 1.4fr 1fr 1fr auto', gap: '8px', marginBottom: '8px', alignItems: 'end' }}>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" htmlFor={`${formId}-contact-name-${index}`}>Yetkili Kişinin Adı</label>
                <input id={`${formId}-contact-name-${index}`} type="text" className="form-input" placeholder="Örn: Ahmet Yılmaz"
                  value={row.name} onChange={e => updateContact(index, 'name', e.target.value)} />
              </div>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" htmlFor={`${formId}-contact-email-${index}`}>E-Posta</label>
                <input id={`${formId}-contact-email-${index}`} type="email" className="form-input" placeholder="yetkili@firma.com"
                  value={row.email || ''} onChange={e => updateContact(index, 'email', e.target.value)} />
              </div>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" htmlFor={`${formId}-contact-phone-${index}`}>Yetkili telefonu</label>
                <input id={`${formId}-contact-phone-${index}`} type="text" className="form-input" placeholder="05xx xxx xx xx"
                  value={row.phone || ''} onChange={e => updateContact(index, 'phone', e.target.value)} />
              </div>
              <div className="form-group" style={{ margin: 0 }}>
                <label className="form-label" htmlFor={`${formId}-contact-title-${index}`}>Ünvan</label>
                <input id={`${formId}-contact-title-${index}`} type="text" className="form-input" placeholder="Örn: Satınalma Müdürü"
                  value={row.title || ''} onChange={e => updateContact(index, 'title', e.target.value)} />
              </div>
              <button type="button" className="btn btn-secondary btn-sm" aria-label={`${index + 1}. yetkiliyi sil`}
                disabled={contacts.length <= 1} onClick={() => removeContactRow(index)}>
                <Trash2 size={14} />
              </button>
              <div className="form-group" style={{ margin: 0, gridColumn: '1 / -1' }}>
                <label className="form-label" htmlFor={`${formId}-contact-notes-${index}`}>Notlar</label>
                <input id={`${formId}-contact-notes-${index}`} type="text" className="form-input" placeholder="Yetkili hakkında not"
                  value={row.notes || ''} onChange={e => updateContact(index, 'notes', e.target.value)} />
              </div>
            </div>
          ))}
          <button type="button" className="btn btn-secondary btn-sm" onClick={addContactRow}>
            <Plus size={14} /> Bir yetkili daha ekle
          </button>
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

        {/* 2026-12-17: Çalışma koşulları — Logo Cloud "Çalışma Koşulları" sekmesi uyarlaması.
            Boş bırakılırsa hiçbir davranış değişmez; alanlar yalnız bilgi taşır. */}
        <div style={{ marginTop: '14px', paddingTop: '10px', borderTop: '1px solid var(--border-light)' }}>
          <div style={{ fontWeight: 700, fontSize: '13px', marginBottom: '8px' }}>Çalışma Koşulları</div>
          <div className="form-grid-3">
            <div className="form-group">
              <label className="form-label" htmlFor={`${formId}-withholding`}>Tevkifat Oranı (%)</label>
              <input id={`${formId}-withholding`} type="number" min="0" max="100" step="any" className="form-input"
                placeholder="Örn: 20" value={formData.withholdingRate}
                onChange={e => setFormData({ ...formData, withholdingRate: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor={`${formId}-disc1`}>Cari İskonto 1 (%)</label>
              <input id={`${formId}-disc1`} type="number" min="0" max="100" step="any" className="form-input"
                value={formData.discount1} onChange={e => setFormData({ ...formData, discount1: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor={`${formId}-disc2`}>Cari İskonto 2 (%)</label>
              <input id={`${formId}-disc2`} type="number" min="0" max="100" step="any" className="form-input"
                value={formData.discount2} onChange={e => setFormData({ ...formData, discount2: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor={`${formId}-disc3`}>Cari İskonto 3 (%)</label>
              <input id={`${formId}-disc3`} type="number" min="0" max="100" step="any" className="form-input"
                value={formData.discount3} onChange={e => setFormData({ ...formData, discount3: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor={`${formId}-disc4`}>Cari İskonto 4 (%)</label>
              <input id={`${formId}-disc4`} type="number" min="0" max="100" step="any" className="form-input"
                value={formData.discount4} onChange={e => setFormData({ ...formData, discount4: e.target.value })} />
            </div>
            <div className="form-group">
              <label className="form-label" htmlFor={`${formId}-disc5`}>Cari İskonto 5 (%)</label>
              <input id={`${formId}-disc5`} type="number" min="0" max="100" step="any" className="form-input"
                value={formData.discount5} onChange={e => setFormData({ ...formData, discount5: e.target.value })} />
            </div>
          </div>
          <div className="form-group" style={{ marginTop: '8px' }}>
            <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
              <input type="checkbox" checked={formData.vatExempt}
                onChange={e => setFormData({ ...formData, vatExempt: e.target.checked })} />
              <span>KDV Uygulanmaz (bilgi)</span>
            </label>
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
