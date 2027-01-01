import { useEffect, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { api, ApiError } from '../../../services/api';
import type { Customer, CurrentTransaction } from '../../../types';
import type { DueAlertResponse } from '../../../types/dueAlerts';
import { CustomerScreenPanel } from '../client/CustomerScreenPanel';
import { Modal } from '../../common/Modal';

export type CustomerAccountAction = 'sale' | 'purchase' | 'quote' | 'collection' | 'payment' | 'voucher' | 'statement' | 'transfer';

const amount = (value: number, currency: string) =>
  `${value.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;

export function CustomerAccountDialog({ customer, close, onAction, refreshKey }: {
  customer: Customer;
  close: () => void;
  onAction: (action: CustomerAccountAction) => void;
  refreshKey: number;
}) {
  const { user, can, canAccessModule } = useAuth();
  const permitted = (resource: string, fallback: string, operation: 'create' | 'update' = 'create') => user?.permissionCodes
    ? user.permissionCodes.some(code => ['*', `${resource}.*`, `${resource}.${operation}`].includes(code))
    : can(operation === 'create' ? 'add' : 'edit', fallback);
  const canPostPayment = (canAccessModule('kasa') && permitted('cash', 'CASH')) || (canAccessModule('banka') && permitted('bank', 'BANK'));
  const actions: { id: CustomerAccountAction; label: string; available: boolean }[] = [
    { id: 'sale', label: 'Satış Yap', available: customer.type !== 'SUPPLIER' && canAccessModule('satis') && permitted('invoices', 'SALES') },
    { id: 'purchase', label: 'Alış Gir', available: customer.type !== 'CUSTOMER' && canAccessModule('alis') && permitted('invoices', 'PURCHASE') },
    { id: 'quote', label: 'Teklif Hazırla', available: canAccessModule('teklif') && permitted('quotes', 'QUOTES') },
    { id: 'collection', label: 'Tahsilat Al', available: canPostPayment },
    { id: 'payment', label: 'Ödeme Yap', available: canPostPayment },
    { id: 'voucher', label: 'Cari Fişi', available: canAccessModule('cari') && permitted('customers', 'CARI', 'update') &&
      customer.active !== false && customer.status !== 'PASSIVE' && !customer.deletedAt },
    // 2026-12-19: cari penceresinden DOĞRUDAN virman (çift yönlü cari transferi).
    { id: 'transfer', label: 'Virman Yap', available: canAccessModule('cari') && permitted('customers', 'CARI', 'update') &&
      customer.active !== false && customer.status !== 'PASSIVE' && !customer.deletedAt },
    { id: 'statement', label: 'Ekstre', available: true },
  ];
  const [movements, setMovements] = useState<CurrentTransaction[]>();
  const [showCustomerScreen, setShowCustomerScreen] = useState(false);
  const [movementError, setMovementError] = useState(false);
  const [due, setDue] = useState<DueAlertResponse>();
  const [dueError, setDueError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api.getCustomerStatement(customer.id, { recent: 6, signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) { setMovements(result.statement); setMovementError(false); } })
      .catch(() => { if (!controller.signal.aborted) setMovementError(true); });
    api.getDueAlerts({ customerId: customer.id }, controller.signal)
      .then(result => { if (!controller.signal.aborted) { setDue(result); setDueError(false); } })
      .catch(error => {
        if (!controller.signal.aborted && !(error instanceof ApiError && error.status === 403)) setDueError(true);
      });
    return () => controller.abort();
  }, [customer.id, refreshKey, retry]);

  const currency = customer.currency || 'TRY';
  return <Modal isOpen onClose={close} title={`Cari Kart · ${customer.title}`} size="large">
    {customer.balancesByCurrency?.length ? <p>{customer.code} · {customer.balancesByCurrency.map(row=><strong key={row.currency} style={{marginRight:12}}>{amount(row.balance,row.currency)}</strong>)}</p> : <p>{customer.code} · <strong>{amount(Math.abs(customer.balance), currency)}</strong> {customer.balance > 0 ? 'alacağımız' : customer.balance < 0 ? 'borcumuz' : 'bakiye'}</p>}
    {showCustomerScreen && <CustomerScreenPanel customerId={customer.id} customerTitle={customer.title} />}
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBlock: '12px 20px' }}>
      <button type="button" className="btn btn-secondary" aria-expanded={showCustomerScreen} onClick={() => setShowCustomerScreen(v => !v)}>Müşteri Ekranı</button>
      {actions.filter(action => action.available).map(action =>
        <button key={action.id} type="button" className={`btn ${action.id === 'sale' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => onAction(action.id)}>{action.label}</button>)}
    </div>
    {(movementError || dueError) && <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRetry(value => value + 1)}>Tekrar dene</button>}
    <section aria-label="Son hareketler">
      <h4>Son hareketler</h4>
      {movementError ? <p role="status">Cari hareketler alınamadı.</p> : !movements ? <p role="status">Cari hareketler yükleniyor…</p> : !movements.length ? <p>Henüz hareket yok.</p> :
        <div style={{ overflowX: 'auto' }}><table className="data-table">
          <thead><tr><th scope="col">Tarih</th><th scope="col">Belge / işlem</th><th scope="col">Borç</th><th scope="col">Alacak</th></tr></thead>
          <tbody>{movements.map(row => <tr key={row.id}><td>{row.date.slice(0, 10)}</td><td>{[row.documentNo, row.description].filter(Boolean).join(' · ')}</td>
            <td>{row.debit ? amount(row.debit, row.currency || currency) : '—'}</td><td>{row.credit ? amount(row.credit, row.currency || currency) : '—'}</td></tr>)}</tbody>
        </table></div>}
    </section>
    {(due || dueError) && <section aria-label="Açık vadeler">
      <h4>Geciken ve önümüzdeki 7 gündeki vadeler</h4>
      {dueError ? <p role="status">Açık vadeler alınamadı.</p> : !due?.rows.length ? <p>Bu dönemde açık vade yok.</p> :
        <div style={{ overflowX: 'auto' }}><table className="data-table">
          <thead><tr><th scope="col">Belge</th><th scope="col">İşlem</th><th scope="col">Vade</th><th scope="col">Açık tutar</th></tr></thead>
          <tbody>{due.rows.map(row => <tr key={`${row.kind}-${row.id}`}><td>{row.documentNo}</td><td>{row.direction === 'collection' ? 'Tahsilat' : 'Ödeme'}</td>
            <td>{row.dueDate}</td><td>{amount(row.amount, row.currency)}</td></tr>)}</tbody>
        </table>{due.total > due.rows.length && <p>{due.total} açık vadeden ilk {due.rows.length} kayıt gösteriliyor.</p>}</div>}
    </section>}
  </Modal>;
}
