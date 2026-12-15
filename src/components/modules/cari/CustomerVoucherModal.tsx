import { useEffect, useId, useRef, useState } from 'react';
import type { Customer } from '../../../types';
import { customerVoucherLabels, isOpeningVoucher, type CustomerVoucherSide, type CustomerVoucherType } from '../../../types/customerVoucher';
import { financeCurrencyLabel, normalizeCurrency } from '../../../utils/financeCurrency';
import { useWorkspaceDraft } from '../../../hooks/useWorkspaceDraft';
import { api, FinancialStatusUncertainError } from '../../../services/api';
import { FinancialRecoveryButton } from '../../common/FinancialRecoveryButton';
import { Modal } from '../../common/Modal';

const voucherTypes = Object.keys(customerVoucherLabels) as CustomerVoucherType[];
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Istanbul' });

export function CustomerVoucherModal({ customer, onClose, onSaved, transferOnly = false }: {
  customer: Customer;
  transferOnly?: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const formId = useId();
  const [currency,setCurrency] = useState(normalizeCurrency(customer.currency));
  const defaultType: CustomerVoucherType = transferOnly ? 'TRANSFER' : 'DEBIT_VOUCHER';
  const [type, setType] = useState<CustomerVoucherType>(defaultType);
  const [side, setSide] = useState<CustomerVoucherSide>('DEBIT');
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [counterpartId, setCounterpartId] = useState('');
  const [query, setQuery] = useState('');
  const [customers, setCustomers] = useState<Customer[]>();
  const [lookupError, setLookupError] = useState('');
  const [retryLookup, setRetryLookup] = useState(0);
  const [error, setError] = useState('');
  const [recovery, setRecovery] = useState<FinancialStatusUncertainError>();
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const transfer = type === 'TRANSFER';
  const postingSide = type === 'DEBIT_VOUCHER' ? 'DEBIT' : type === 'CREDIT_VOUCHER' ? 'CREDIT' : side;
  const hasDraft = type !== defaultType || date !== today() || amount !== '' || !!description || !!counterpartId || side !== 'DEBIT';
  const draft = useWorkspaceDraft(`${transferOnly?'cash-transfer':'customer-voucher'}-${customer.id}`, true, { type, side, date, amount, counterpartId, description, currency }, hasDraft);

  useEffect(() => {
    draft.start(saved => {
      if(transferOnly && (saved.type!=='TRANSFER' || saved.side!=='DEBIT'))return;
      if (!voucherTypes.includes(saved.type) || !['DEBIT', 'CREDIT'].includes(saved.side) ||
          [saved.date, saved.amount, saved.counterpartId, saved.description].some(value => typeof value !== 'string')) return;
      if(transferOnly && ['TRY','USD','EUR','GBP'].includes(saved.currency))setCurrency(saved.currency);
      setType(saved.type);
      setSide(saved.side);
      setDate(saved.date);
      setAmount(saved.amount);
      setCounterpartId(saved.counterpartId);
      setDescription(saved.description);
    });
  }, [customer.id]);

  useEffect(() => {
    if (!transfer) return;
    const controller = new AbortController();
    setLookupError('');
    api.getCustomers(undefined, controller.signal).then(result => {
      if (!controller.signal.aborted) setCustomers(result.customers.filter(row => row.id !== customer.id && row.active !== false &&
        row.status !== 'PASSIVE' && !row.deletedAt && (transferOnly || normalizeCurrency(row.currency) === currency)));
    }).catch(reason => { if (!controller.signal.aborted) setLookupError(reason.message || 'Cari hesaplar yüklenemedi.'); });
    return () => controller.abort();
  }, [transfer, customer.id, currency, retryLookup]);

  const counterpart = customers?.find(row => row.id === counterpartId);
  const search = query.trim().toLocaleLowerCase('tr-TR');
  const choices = customers?.filter(row => row.id === counterpartId || `${row.code} ${row.title}`.toLocaleLowerCase('tr-TR').includes(search)) ?? [];
  const numericAmount = /^\d+(?:[.,]\d{1,2})?$/.test(amount.trim()) ? Number(amount.trim().replace(',', '.')) : 0;
  const canSave = !!date && numericAmount > 0 && Number.isSafeInteger(Math.round(numericAmount * 100)) && (!transfer || !!counterpart);
  const finish = (message: string) => { draft.clear(); onSaved(message); };
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSave || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setRecovery(undefined);
    setError('');
    draft.clear();
    try {
      const result = await api.createCustomerVoucher({ customerId: customer.id, type, side: postingSide, date, amount: numericAmount,
        description, ...(transferOnly ? {currency:currency as 'TRY'|'USD'|'EUR'|'GBP'} : {}), ...(transfer ? { counterpartId } : {}) });
      finish(result.message);
    } catch (reason) {
      draft.keepIfRejected(reason);
      setRecovery(reason instanceof FinancialStatusUncertainError ? reason : undefined);
      setError(reason instanceof Error ? reason.message : 'Cari fiş kaydedilemedi.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const close = () => { if (!savingRef.current) onClose(); };
  return <Modal isOpen title={transferOnly ? "Müşteriler Arası Virman" : "Cari Fişi"} size="medium" onClose={close} footer={<>
    {recovery && <FinancialRecoveryButton pending={recovery} confirmed={() => finish('Cari fiş kaydı doğrulandı.')} />}
    <button type="button" className="btn btn-secondary" disabled={saving} onClick={close}>
      {hasDraft && draft.canKeep ? 'Taslağı sakla ve kapat' : 'Kapat'}
    </button>
    {hasDraft && draft.canKeep && <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => {
      if (window.confirm('Cari fiş taslağı silinsin mi?')) { draft.clear(); close(); }
    }}>Taslağı sil</button>}
    <button type="submit" form={formId} className="btn btn-primary" disabled={!canSave || saving}>{saving ? 'Kaydediliyor…' : 'Fişi Kaydet'}</button>
  </>}>
    <p><strong>{customer.title}</strong> · {customer.code}</p>
    {draft.restored && <p role="status">Cari fiş taslağı geri yüklendi.</p>}
    {transferOnly && <p>Kayıtlı ödeme/alacak etkisi ilk müşteriden diğerine aktarılır. İlk müşteri borç, karşı müşteri alacak yönünde işlenir; kasa bakiyesi değişmez.</p>}
    {error && <p role="alert">{error}</p>}
    <form id={formId} onSubmit={save}>
      <fieldset disabled={saving || !!recovery} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <label className="form-group"><span className="form-label">Fiş Türü</span>
          <select aria-label="Fiş Türü" disabled={transferOnly} className="form-input" value={type} onChange={event => setType(event.target.value as CustomerVoucherType)}>
            {voucherTypes.map(value => <option key={value} value={value}>{customerVoucherLabels[value]}</option>)}
          </select>
        </label>
        {!transferOnly && (transfer || isOpeningVoucher(type)) && <label className="form-group"><span className="form-label">Bu Caride İşlenecek Yön</span>
          <select className="form-input" value={side} onChange={event => setSide(event.target.value as CustomerVoucherSide)}>
            <option value="DEBIT">Borç (alacağımız artar)</option><option value="CREDIT">Alacak (borcumuz artar)</option>
          </select>
        </label>}
        {type === 'CARRY_FORWARD' && <p>Önceki sistemden devralınan bakiyeyi girin.</p>}
        {transfer && <>
          <label className="form-group"><span className="form-label">Karşı Cari Hesap Ara</span>
            <input className="form-input" type="search" value={query} onChange={event => setQuery(event.target.value)} />
          </label>
          <label className="form-group"><span className="form-label">Karşı Cari Hesap</span>
            <select aria-label="Karşı Cari Hesap" className="form-input" value={counterpartId} required onChange={event => setCounterpartId(event.target.value)}>
              <option value="">{customers ? 'Cari hesap seçin' : 'Cari hesaplar yükleniyor…'}</option>
              {choices.map(row => <option key={row.id} value={row.id}>{row.code} · {row.title}</option>)}
            </select>
          </label>
          {lookupError && <p role="alert">{lookupError} <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRetryLookup(value => value + 1)}>Tekrar dene</button></p>}
          {customers && !choices.length && <p role="status">Bu para biriminde aramanıza uyan başka aktif cari hesap bulunamadı.</p>}
          {counterpart && <p>{customer.title} carisine <strong>{postingSide === 'DEBIT' ? 'borç' : 'alacak'}</strong>, {counterpart.title} carisine <strong>{postingSide === 'DEBIT' ? 'alacak' : 'borç'}</strong> işlenecek.</p>}
        </>}
        {transferOnly && <label className="form-group"><span className="form-label">Virman para birimi</span><select aria-label="Virman para birimi" className="form-select" value={currency} onChange={e=>setCurrency(e.target.value)}>{['TRY','USD','EUR','GBP'].map(code=><option key={code} value={code}>{code}</option>)}</select></label>}
        <div className="form-grid-2">
          <label className="form-group"><span className="form-label">Fiş Tarihi</span>
            <input type="date" className="form-input" required value={date} onChange={event => setDate(event.target.value)} />
          </label>
          <label className="form-group"><span className="form-label">Tutar ({financeCurrencyLabel(currency)})</span>
            <input className="form-input" required inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} />
          </label>
        </div>
        <label className="form-group"><span className="form-label">Açıklama</span>
          <textarea className="form-input" rows={2} maxLength={300} value={description} onChange={event => setDescription(event.target.value)} />
        </label>
      </fieldset>
    </form>
  </Modal>;
}
