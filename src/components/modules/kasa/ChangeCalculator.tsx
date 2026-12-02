import { useState } from 'react';
import { Modal } from '../../common/Modal';
import { CashDenominationButtons } from '../../common/CashDenominationButtons';
import { addCashDenomination, cashDifferenceMinor } from '../../../utils/cashChange';

const currency = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });

export function ChangeCalculator({ total: initialTotal, close }: { total?: number; close: () => void }) {
  const [total, setTotal] = useState(initialTotal === undefined ? '' : initialTotal.toFixed(2));
  const [received, setReceived] = useState('');
  const difference = total !== '' && received !== '' && Number(total) >= 0 && Number(received) >= 0
    ? cashDifferenceMinor(Number(total), Number(received)) : null;
  return <Modal isOpen onClose={close} title="Para Üstü Hesaplama" size="small">
    <div style={{ display: 'grid', gap: 12 }}>
      <label className="form-label">Satış tutarı (TL)
        <input className="form-input" type="number" min="0" step="0.01" inputMode="decimal" value={total} onChange={e => setTotal(e.target.value)} />
      </label>
      <label className="form-label">Alınan nakit (TL)
        <input className="form-input" type="number" min="0" step="0.01" inputMode="decimal" value={received} onChange={e => setReceived(e.target.value)} />
      </label>
      <CashDenominationButtons onAdd={value => setReceived(current => String(addCashDenomination(current, value)))} />
      {difference !== null && <div className={`alert ${difference < 0 ? 'alert-warning' : 'alert-success'}`} role="status">
        <strong>{difference < 0 ? 'Eksik tutar' : difference === 0 ? 'Tam ödeme' : 'Verilecek para üstü'}</strong>
        <span style={{ marginLeft: 8 }}>{currency.format(Math.abs(difference) / 100)}</span>
      </div>}
    </div>
  </Modal>;
}
