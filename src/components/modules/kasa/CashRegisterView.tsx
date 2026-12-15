import { CustomerSelectorModal } from '../../common/CustomerSelectorModal';
import { CustomerVoucherModal } from '../cari/CustomerVoucherModal';
import type { Customer } from '../../../types';
import { useToast } from '../../../context/ToastContext';
import React, { useState, useEffect } from 'react';
import { DataGrid } from '../../common/DataGrid';
import type { Column } from '../../common/DataGrid';

import type { CashRegister, CashTransaction } from '../../../types';
import { api } from '../../../services/api';
import { financePageSize, useFinancialLedger, type LedgerMovement } from '../../../hooks/useFinancialLedger';
import { financeCurrencyLabel, formatFinanceAmount, normalizeCurrency } from '../../../utils/financeCurrency';

import { useApp } from '../../../context/AppContext';
import { useAuth } from '../../../context/AuthContext';
import { CashTransferModal } from './CashTransferModal';
import { CollectionPaymentModal } from '../cari/CollectionPaymentModal';
import { Plus, ArrowUpRight, ArrowDownRight, Landmark } from 'lucide-react';
export function CashRegisterView({ accountId = 'ALL', filter }: { accountId?: string; filter?: LedgerMovement }) {
  const { activeTenantId } = useApp();
  return <CashRegisterLedger key={`${activeTenantId}:${accountId}:${filter || ''}`} accountId={accountId} filter={filter} />;
}

const CashRegisterLedger: React.FC<{ accountId: string; filter?: LedgerMovement }> = ({ accountId, filter }) => {
  const { refreshKey, triggerRefresh } = useApp();
  const {showToast}=useToast();
  const [chooseTransferCustomer,setChooseTransferCustomer]=useState(false);
  const [transferCustomer,setTransferCustomer]=useState<Customer|null>(null);
  const { canAccessModule, user } = useAuth();
  const canWrite = user?.role === 'SUPER_ADMIN' || !!user?.permissionCodes?.some(code => ['*', 'cash.*', 'cash.create'].includes(code));

  const [cashRegisters, setCashRegisters] = useState<CashRegister[]>([]);
  const [selectedCashId, setSelectedCashId] = useState(accountId);
  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [movement, setMovement] = useState<'COLLECTION' | 'PAYMENT'>();
  const ledger = useFinancialLedger(api.getCashTransactions, 'cashRegisterId', selectedCashId, refreshKey, filter);
  const loading = ledger.loading;
  useEffect(() => {
    let active = true;
    api.getCashRegisters().then(response => { if (active) setCashRegisters(response.cashRegisters); }).catch(() => {});
    return () => { active = false; };
  }, [refreshKey]);

  const columns: Column<CashTransaction>[] = [
    {
      key: 'date',
      title: 'Tarih',
      width: '100px',
    },
    {
      key: 'documentNo',
      title: 'Belge No',
      width: '120px',
      render: t => <span style={{ fontWeight: 700, color: 'var(--primary)' }}>{t.documentNo}</span>,
    },
    {
      key: 'cashRegisterName',
      title: 'Kasa',
      width: '150px',
      render: t => <span>{t.cashRegisterName}</span>,
    },
    {
      key: 'type',
      title: 'Hareket Türü',
      width: '140px',
      render: t => {
        const isIn = t.direction === 'IN';
        return (
          <span className={`badge ${isIn ? 'badge-success' : 'badge-danger'}`}>
            {isIn ? <ArrowDownRight size={12} /> : <ArrowUpRight size={12} />}
            {t.category || (t.type === 'CHECK_COLLECTION' ? 'Çek / senet tahsilatı' : t.type === 'CHECK_PAYMENT' ? 'Çek / senet ödemesi' : isIn ? 'Kasa Girişi' : 'Kasa Çıkışı')}
          </span>
        );
      },
    },
    {
      key: 'customerTitle',
      title: 'İlgili Cari / Hesap',
      render: t => <span>{t.customerTitle || t.bankAccountName || '-'}</span>,
    },
    {
      key: 'description',
      title: 'Açıklama',
      render: t => <span>{t.description}</span>,
    },
    {
      key: 'amount',
      title: 'Tutar',
      numeric: true,
      width: '140px',
      render: t => {
        const isIn = t.direction === 'IN';
        return (
          <span style={{ fontWeight: 700, color: isIn ? 'var(--success)' : 'var(--danger)' }}>
            {isIn ? '+' : '-'}{t.amount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} {financeCurrencyLabel(t.currency || cashRegisters.find(account => account.id === t.cashRegisterId)?.currency)}
          </span>
        );
      },
    },
  ];

  const currencies = new Set(cashRegisters.filter(row => selectedCashId === 'ALL' || row.id === selectedCashId).map(row => normalizeCurrency(row.currency)));
  const showTotals = currencies.size <= 1;
  const selectedAccount = cashRegisters.find(row => row.id === selectedCashId);
  const selectedForeignAccount = normalizeCurrency(selectedAccount?.currency) !== 'TRY';

  return (
    <div className="view-content-container">
      <div className="cash-management-controls">
        <label>Hesap
          <select className="form-select" aria-label="Hesap" value={selectedCashId} onChange={event => { setSelectedCashId(event.target.value); ledger.firstPage(); }}>
            <option value="ALL">Tüm kasa hareketleri</option>
            {cashRegisters.map(cash => <option key={cash.id} value={cash.id}>{cash.name}</option>)}
          </select>
          {selectedAccount && <small>Bakiye {formatFinanceAmount(selectedAccount.balance, selectedAccount.currency)}</small>}
        </label>
        {canWrite && !filter && canAccessModule('cari') && (user?.role === 'SUPER_ADMIN' || user?.permissionCodes?.some(code => ['*','customers.*','customers.update'].includes(code))) && <button className="btn btn-secondary" onClick={()=>setChooseTransferCustomer(true)}>Müşteriler Arası Virman</button>}
        {canWrite && selectedForeignAccount && <span>Hızlı kasa giriş/çıkışı ve kasadan bankaya virman TL hesaplarıyla yapılır. Cari virman için para birimi ayrıca seçilebilir.</span>}
        {canWrite && !selectedForeignAccount && <div className="cash-management-actions">

          {!filter && canAccessModule('banka') && <button className="btn btn-secondary" onClick={() => setIsTransferOpen(true)}>
            <Landmark size={15} />
            <span>Kasadan Bankaya Virman</span>
          </button>}
          {filter !== 'PAYMENT' && <button className="btn btn-success" onClick={() => setMovement('COLLECTION')}>
            <Plus size={15} />
            <span>{filter ? 'Yeni Tahsilat' : 'Kasa Girişi / Tahsilat'}</span>
          </button>}
          {filter !== 'COLLECTION' && <button className="btn btn-danger" onClick={() => setMovement('PAYMENT')}>
            <Plus size={15} />
            <span>{filter ? 'Yeni Ödeme' : 'Kasa Çıkışı / Ödeme'}</span>
          </button>}
        </div>}
      </div>

      {/* Kasa Hareketleri Tablosu */}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <label>Başlangıç tarihi <input className="form-input" type="date" value={ledger.dates.startDate}
          onChange={event => ledger.setDate('startDate', event.target.value)} /></label>
        <label>Bitiş tarihi <input className="form-input" type="date" value={ledger.dates.endDate}
          onChange={event => ledger.setDate('endDate', event.target.value)} /></label>
      </div>
      {ledger.error && <p role="alert">{ledger.error} <button type="button" className="btn btn-secondary btn-sm" onClick={ledger.retry}>Yenile</button></p>}
      <DataGrid
        columns={columns}
        data={ledger.rows}
        remote={ledger.remote}
        pageSize={financePageSize}
        loading={loading}
        searchPlaceholder="Belge no, açıklama veya cari adı ile filtrele..."
        showTotals={showTotals}
        totalCurrencyLabel={financeCurrencyLabel(currencies.values().next().value)}
        totalColumns={['amount']}
      />

      <CustomerSelectorModal isOpen={chooseTransferCustomer} title="Ödemenin bulunduğu müşteriyi seçin" onClose={()=>setChooseTransferCustomer(false)} onSelect={customer=>{setTransferCustomer(customer);setChooseTransferCustomer(false);}} />
      {transferCustomer && <CustomerVoucherModal transferOnly customer={transferCustomer} onClose={()=>setTransferCustomer(null)} onSaved={message=>{setTransferCustomer(null);triggerRefresh();showToast(message,'success');}} />}
      <CashTransferModal
        isOpen={isTransferOpen}
        onClose={() => setIsTransferOpen(false)}
        sourceId={selectedCashId}
      />
      {movement && <CollectionPaymentModal isOpen mode={movement} onClose={() => setMovement(undefined)} lockAccountType={Boolean(filter)}
        defaultAccount={{ type: 'CASH', id: selectedCashId }} />}
    </div>
  );
};
