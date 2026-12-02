import { useEffect, useState } from 'react';
import { api } from '../../../services/api';
import type { RetailPaymentAccounts } from '../../../types/posPaymentAccounts';

export function PosPaymentAccountsPanel({ canCreate, onCreated }: { canCreate: boolean; onCreated?: () => void }) {
  const [accounts, setAccounts] = useState<RetailPaymentAccounts>();
  const [name, setName] = useState('');
  const [bankAccountId, setBankAccountId] = useState('');
  const [bankName, setBankName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let cancelled = false;
    api.getRetailPaymentAccounts().then(result => { if (!cancelled) setAccounts(result); })
      .catch(err => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, []);
  return <section aria-label="POS hesapları" style={{ display: 'grid', gap: 12, maxWidth: 680 }}>
    {error && <p role="alert" className="alert alert-warning">{error}</p>}
    {!accounts && !error && <p role="status">POS hesapları yükleniyor…</p>}
    {accounts && <>
      {accounts.posAccounts.length > 0
        ? <ul style={{ paddingInlineStart: 20 }}>{accounts.posAccounts.map(pos =>
          <li key={pos.id}><strong>{pos.name}</strong> · {accounts.bankAccounts.find(bank => bank.id === pos.bankAccountId)?.name}</li>)}</ul>
        : <p>Henüz POS hesabı tanımlanmamış.</p>}
      {canCreate && <form style={{ display: 'grid', gap: 10 }} onSubmit={async event => {
        event.preventDefault();
        if (saving) return;
        setSaving(true);
        setError('');
        try {
          const result = await api.createPosPaymentAccount(accounts.bankAccounts.length ? { name, bankAccountId } : { name, bankName });
          setAccounts({ ...accounts, posAccounts: [...accounts.posAccounts, result.account],
            bankAccounts: result.bank ? [...accounts.bankAccounts, result.bank] : accounts.bankAccounts });
          setName('');
          setBankAccountId('');
          setBankName('');
          onCreated?.();
        } catch (err) { setError(err instanceof Error ? err.message : 'POS hesabı tanımlanamadı.'); }
        finally { setSaving(false); }
      }}>
        <label className="form-label">POS hesabı adı
          <input className="form-input" required maxLength={80} value={name} onChange={e => setName(e.target.value)} />
        </label>
        {accounts.bankAccounts.length ? <label className="form-label">Bağlı banka hesabı
          <select className="form-select" required value={bankAccountId} onChange={e => setBankAccountId(e.target.value)}>
            <option value="">Banka hesabı seçin</option>
            {accounts.bankAccounts.map(bank => <option key={bank.id} value={bank.id}>{bank.name}</option>)}
          </select>
        </label> : <label className="form-label">Yeni TL banka hesabı adı
          <input className="form-input" required maxLength={80} value={bankName} onChange={e => setBankName(e.target.value)} />
        </label>}
        <div><button type="submit" className="btn btn-primary" disabled={saving || !name.trim() || (accounts.bankAccounts.length ? !bankAccountId : !bankName.trim())}>{saving ? 'Kaydediliyor…' : 'POS Hesabı Ekle'}</button></div>
      </form>}
    </>}
  </section>;
}
