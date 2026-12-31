import { useEffect, useState } from 'react';
import { Modal } from '../../common/Modal';
import { api } from '../../../services/api';
import type { Customer } from '../../../types';

/**
 * e-SMM / e-Müstahsil / e-Gider Pusulası gönderim penceresi (2026-12-31).
 * Belge modeli SUNUCUDA kurulur (hizliDocumentModels); buradan yalnız iş
 * bilgileri gider. Gönderim firma bazlı doğrulanmış WS kimliğiyle olur;
 * canlı ortam kilidi (ALLOW_PROD) ayrıca sürer — test ortamında kontör
 * harcanmadan doğrulanabilir. Başarı yalnız entegratör yanıtıyla yazılır.
 */
export function HizliSpecialDocumentsPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [kind, setKind] = useState<'ESMM' | 'MUSTAHSIL' | 'GIDER'>('ESMM');
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState('');
  const [description, setDescription] = useState('');
  const [quantity, setQuantity] = useState<number | string>(1);
  const [unitPrice, setUnitPrice] = useState<number | string>('');
  const [vatRate, setVatRate] = useState(20);
  const [withholdingRate, setWithholdingRate] = useState<number | string>(kind === 'ESMM' ? 20 : '');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [expenseTypeCode, setExpenseTypeCode] = useState<'SATIS' | 'IADE'>('SATIS');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setNotice('');
    setError('');
    let cancelled = false;
    api.getCustomers()
      .then(res => { if (!cancelled) setCustomers(res.customers || []); })
      .catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Cariler alınamadı.'); });
    return () => { cancelled = true; };
  }, [open]);

  const customer = customers.find(c => c.id === customerId);

  const send = async () => {
    if (busy) return;
    setError('');
    setNotice('');
    if (!customer) { setError('Önce cari seçin.'); return; }
    const taxNumber = String(customer.taxNumber || '').replace(/\D/g, '');
    if (!/^\d{10,11}$/.test(taxNumber)) { setError('Seçili carinin VKN/TCKN bilgisi eksik veya geçersiz.'); return; }
    const body = {
      customer: {
        taxNumber,
        title: customer.title,
        taxOffice: customer.taxOffice,
        email: customer.email,
        phone: customer.phone || customer.mobilePhone,
        city: customer.city,
        district: customer.district,
        address: customer.address,
      },
      description: description.trim(),
      quantity: Number(quantity),
      unitPrice: Number(unitPrice),
      vatRate,
      withholdingRate: withholdingRate === '' ? 0 : Number(withholdingRate),
      date,
      documentKind: kind === 'GIDER' ? 'GIDER' : 'MUSTAHSIL',
      expenseTypeCode,
    };
    setBusy(true);
    try {
      const res = kind === 'ESMM' ? await api.sendHizliReceipt(body) : await api.sendHizliCreditNote(body);
      if (res.success) setNotice(res.message || 'Belge iletildi.');
      else setError(res.message || 'Belge iletilemedi.');
    } catch (reason: any) {
      setError(reason?.message || 'Belge iletilemedi.');
    } finally {
      setBusy(false);
    }
  };

  const kindLabel = kind === 'ESMM' ? 'e-SMM (Serbest Meslek Makbuzu)' : kind === 'MUSTAHSIL' ? 'e-Müstahsil Makbuzu' : 'e-Gider Pusulası';

  return <Modal isOpen={open} onClose={onClose} title={`${kindLabel} Gönder`} size="large"
    footer={<>
      <button type="button" className="btn btn-secondary" onClick={onClose} disabled={busy}>Kapat</button>
      <button type="button" className="btn btn-primary" onClick={() => void send()} disabled={busy || !customer}>
        {busy ? 'Gönderiliyor…' : 'Belgeyi Gönder'}
      </button>
    </>}>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <div className="form-group">
      <label className="form-label">Belge Türü</label>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        {([['ESMM', 'e-SMM'], ['MUSTAHSIL', 'e-Müstahsil'], ['GIDER', 'e-Gider Pusulası']] as const).map(([value, label]) => (
          <button key={value} type="button" aria-pressed={kind === value}
            className={`btn btn-sm ${kind === value ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => { setKind(value); setWithholdingRate(value === 'ESMM' ? 20 : ''); }}>
            {label}
          </button>
        ))}
      </div>
    </div>
    <div className="form-group">
      <label className="form-label required">{kind === 'ESMM' ? 'Müşteri (makbuzu alan)' : 'Üretici / Satıcı Cari'}</label>
      <select aria-label="Cari seç" className="form-select" value={customerId} onChange={event => setCustomerId(event.target.value)}>
        <option value="">Cari seçin…</option>
        {customers.map(c => <option key={c.id} value={c.id}>{c.title} ({c.taxNumber || 'VKN yok'})</option>)}
      </select>
      {customer && !/^\d{10,11}$/.test(String(customer.taxNumber || '').replace(/\D/g, ''))
        && <p role="alert">Seçili carinin VKN/TCKN bilgisi eksik; belge gönderilemez.</p>}
    </div>
    <div className="form-group">
      <label className="form-label required">Açıklama (mal/hizmet)</label>
      <input type="text" className="form-input" value={description} maxLength={200} onChange={event => setDescription(event.target.value)}
        placeholder={kind === 'ESMM' ? 'Örn: Danışmanlık hizmeti' : 'Örn: Buğday alımı'} />
    </div>
    <div className="form-grid-3">
      <div className="form-group">
        <label className="form-label required">Miktar</label>
        <input type="number" step="0.01" className="form-input" value={quantity} onChange={event => setQuantity(event.target.value)} />
      </div>
      <div className="form-group">
        <label className="form-label required">Birim Fiyat (TL)</label>
        <input type="number" step="0.01" className="form-input" value={unitPrice} onChange={event => setUnitPrice(event.target.value)} />
      </div>
      <div className="form-group">
        <label className="form-label">Tarih</label>
        <input type="date" className="form-input" value={date} onChange={event => setDate(event.target.value)} />
      </div>
    </div>
    <div className="form-grid-3">
      <div className="form-group">
        <label className="form-label">KDV Oranı (%)</label>
        <select className="form-select" value={vatRate} onChange={event => setVatRate(Number(event.target.value))}>
          <option value={0}>%0</option><option value={1}>%1</option><option value={10}>%10</option><option value={20}>%20</option>
        </select>
      </div>
      <div className="form-group">
        <label className="form-label">{kind === 'ESMM' ? 'KDV Tevkifatı (%)' : 'GV Stopajı (%)'}</label>
        <input type="number" step="0.1" min={0} max={100} className="form-input" value={withholdingRate}
          onChange={event => setWithholdingRate(event.target.value)} placeholder="0" />
        <small style={{ color: 'var(--text-muted)' }}>{kind === 'ESMM' ? 'KDV tutarı üzerinden kesilir.' : 'Matrah üzerinden kesilir.'}</small>
      </div>
      {kind === 'GIDER' && <div className="form-group">
        <label className="form-label">Gider Tipi</label>
        <select className="form-select" value={expenseTypeCode} onChange={event => setExpenseTypeCode(event.target.value as 'SATIS' | 'IADE')}>
          <option value="SATIS">SATIS — mal/hizmet alımı</option>
          <option value="IADE">IADE — nihai tüketiciye satış iadesi</option>
        </select>
      </div>}
    </div>
    <p role="status" style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
      Belge, firmanızın doğrulanmış Hızlı Bilişim kimliğiyle gönderilir. Sonuç yalnız entegratör yanıtıyla gösterilir;
      canlı ortam kilidi açıksa belge canlıya gitmez ve hata açıkça döner.
    </p>
  </Modal>;
}
