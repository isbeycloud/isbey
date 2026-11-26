import { useRef, useState } from 'react';
import { Modal } from '../../common/Modal';
import { api } from '../../../services/api';
import { useToast } from '../../../context/ToastContext';

export function FinanceAccountModal({ kind, onClose, onCreated }: {
  kind: 'cash' | 'bank';
  onClose: () => void;
  onCreated: () => void;
}) {
  const { showToast } = useToast();
  const [name, setName] = useState('');
  const [bankName, setBankName] = useState('');
  const [iban, setIban] = useState('');
  const [currency, setCurrency] = useState('TRY');
  const [balance, setBalance] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const saving = useRef(false);
  const cash = kind === 'cash';

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving.current) return;
    const openingBalance = Number(balance || 0);
    if (!name.trim() || (!cash && !bankName.trim()) || !Number.isFinite(openingBalance)) {
      setError('Hesap bilgilerini ve açılış bakiyesini kontrol edin.');
      return;
    }
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const response = cash
        ? await api.createCashRegister({ name: name.trim(), currency, openingBalance })
        : await api.createBankAccount({ bankName: bankName.trim(), accountName: name.trim(), iban: iban.replace(/\s+/g, '').toUpperCase(), currency, openingBalance });
      if (!response.success) throw new Error('Hesap kaydedilemedi.');
      showToast(cash ? 'Kasa hesabı oluşturuldu.' : 'Banka hesabı oluşturuldu.', 'success');
      onCreated();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Hesap kaydedilemedi.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return (
    <Modal isOpen size="small" title={cash ? 'Yeni Kasa Hesabı' : 'Yeni Banka Hesabı'} onClose={busy ? () => {} : onClose}>
      <form onSubmit={save} className="cash-management-form">
        {error && <p role="alert" className="alert alert-danger">{error}</p>}
        <label>{cash ? 'Kasa adı' : 'Hesap adı'}
          <input className="form-input" autoFocus required maxLength={80} value={name} onChange={event => setName(event.target.value)} />
        </label>
        {!cash && <>
          <label>Banka adı<input className="form-input" required maxLength={80} value={bankName} onChange={event => setBankName(event.target.value)} /></label>
          <label>IBAN<input className="form-input" maxLength={42} value={iban} onChange={event => setIban(event.target.value)} /></label>
        </>}
        <div className="cash-management-form-pair">
          <label>Para birimi<select className="form-select" value={currency} onChange={event => setCurrency(event.target.value)}>
            <option value="TRY">Türk lirası (TRY)</option><option value="USD">ABD doları (USD)</option>
            <option value="EUR">Euro (EUR)</option><option value="GBP">Sterlin (GBP)</option>
          </select></label>
          <label>Açılış bakiyesi<input className="form-input" type="number" step="0.01" inputMode="decimal"
            min="-1000000000000" max="1000000000000" placeholder="0,00" value={balance} onChange={event => setBalance(event.target.value)} /></label>
        </div>
        <div className="cash-management-actions">
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>Vazgeç</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Kaydediliyor…' : 'Hesabı Kaydet'}</button>
        </div>
      </form>
    </Modal>
  );
}
