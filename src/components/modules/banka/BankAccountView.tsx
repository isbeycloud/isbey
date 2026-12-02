import React, { useState, useEffect } from 'react';
import { DataGrid } from '../../common/DataGrid';
import type { Column } from '../../common/DataGrid';

import type { BankAccount, BankTransaction } from '../../../types';
import { api } from '../../../services/api';
import { financePageSize, useFinancialLedger, type LedgerMovement } from '../../../hooks/useFinancialLedger';
import { financeCurrencyLabel, formatFinanceAmount, normalizeCurrency } from '../../../utils/financeCurrency';

import { useApp } from '../../../context/AppContext';
import { useAuth } from '../../../context/AuthContext';
import { BankTransferModal } from './BankTransferModal';
import { CollectionPaymentModal } from '../cari/CollectionPaymentModal';
import { ArrowUpRight, ArrowDownRight, Wallet, Plus } from 'lucide-react';

export function BankAccountView({ accountId = 'ALL', posAccountId, filter }: { accountId?: string; posAccountId?: string; filter?: LedgerMovement }) {
  const { activeTenantId } = useApp();
  return <BankAccountsLedger key={`${activeTenantId}:${accountId}:${posAccountId || ''}:${filter || ''}`} accountId={accountId} posAccountId={posAccountId} filter={filter} />;
}

const BankAccountsLedger: React.FC<{ accountId: string; posAccountId?: string; filter?: LedgerMovement }> = ({ accountId, posAccountId, filter }) => {
  const { refreshKey } = useApp();
  const { canAccessModule, user } = useAuth();
  const canWrite = user?.role === 'SUPER_ADMIN' || !!user?.permissionCodes?.some(code => ['*', 'bank.*', 'bank.create'].includes(code));

  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [selectedBankId, setSelectedBankId] = useState(accountId);
  const [isTransferOpen, setIsTransferOpen] = useState(false);
  const [movement, setMovement] = useState<'COLLECTION' | 'PAYMENT'>();
  const ledger = useFinancialLedger(api.getBankTransactions, posAccountId ? 'posAccountId' : 'bankAccountId', posAccountId || selectedBankId, refreshKey, filter);
  const loading = ledger.loading;
  useEffect(() => {
    let active = true;
    api.getBankAccounts().then(response => { if (active) setBankAccounts(response.bankAccounts); }).catch(() => {});
    return () => { active = false; };
  }, [refreshKey]);

  const columns: Column<BankTransaction>[] = [
    {
      key: 'date',
      title: 'Tarih',
      width: '100px',
    },
    {
      key: 'documentNo',
      title: 'Dekont / Belge No',
      width: '130px',
      render: t => <span style={{ fontWeight: 700, color: 'var(--primary)' }}>{t.documentNo}</span>,
    },
    {
      key: 'bankAccountName',
      title: 'Banka Hesabı',
      width: '160px',
      render: t => <span>{t.bankAccountName}</span>,
    },
    {
      key: 'type',
      title: 'İşlem Türü',
      width: '140px',
      render: t => {
        const isIn = t.direction === 'IN';
        return (
          <span className={`badge ${isIn ? 'badge-success' : 'badge-danger'}`}>
            {isIn ? <ArrowDownRight size={12} /> : <ArrowUpRight size={12} />}
            {t.type === 'POS_COLLECTION' ? 'POS tahsilatı' : t.type === 'CHECK_COLLECTION' ? 'Çek / senet tahsilatı' :
              t.type === 'CHECK_PAYMENT' ? 'Çek / senet ödemesi' : isIn ? 'Gelen Havale/EFT' : 'Giden Transfer'}
          </span>
        );
      },
    },
    {
      key: 'customerTitle',
      title: 'Cari / Muhatap',
      render: t => <span>{t.customerTitle || '-'}</span>,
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
            {isIn ? '+' : '-'}{t.amount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} {financeCurrencyLabel(t.currency || bankAccounts.find(account => account.id === t.bankAccountId)?.currency)}
          </span>
        );
      },
    },
  ];

  const currencies = new Set(bankAccounts.filter(row => selectedBankId === 'ALL' || row.id === selectedBankId).map(row => normalizeCurrency(row.currency)));
  const showTotals = posAccountId || currencies.size <= 1;
  const selectedAccount = bankAccounts.find(row => row.id === selectedBankId);
  const selectedForeignAccount = normalizeCurrency(selectedAccount?.currency) !== 'TRY';

  return (
    <div className="view-content-container">
      {!posAccountId && <div className="cash-management-controls">
        <label>Hesap
          <select className="form-select" aria-label="Hesap" value={selectedBankId} onChange={event => { setSelectedBankId(event.target.value); ledger.firstPage(); }}>
            <option value="ALL">Tüm banka hareketleri</option>
            {bankAccounts.map(bank => <option key={bank.id} value={bank.id}>{bank.accountName || bank.bankName}</option>)}
          </select>
          {selectedAccount && <small>Bakiye {formatFinanceAmount(selectedAccount.balance, selectedAccount.currency)}</small>}
        </label>

        {canWrite && selectedForeignAccount && <span>Hızlı tahsilat, ödeme ve virman TL hesaplarıyla yapılır.</span>}
        {canWrite && !selectedForeignAccount && <div className="cash-management-actions">
          {!filter && canAccessModule('kasa') && <button className="btn btn-secondary" onClick={() => setIsTransferOpen(true)}>
            <Wallet size={15} />
            <span>Bankadan Kasaya Para Çek</span>
          </button>}
          {filter !== 'PAYMENT' && <button className="btn btn-success" onClick={() => setMovement('COLLECTION')}>
            <Plus size={15} />
            <span>{filter ? 'Yeni Tahsilat' : 'Gelen Havale / Tahsilat'}</span>
          </button>}
          {filter !== 'COLLECTION' && <button className="btn btn-danger" onClick={() => setMovement('PAYMENT')}>
            <Plus size={15} />
            <span>{filter ? 'Yeni Ödeme' : 'Giden Havale / EFT'}</span>
          </button>}
        </div>}
      </div>}

      {/* Banka Hareketleri Tablosu */}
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
        searchPlaceholder="Dekont no, muhatap veya açıklama ile ara..."
        showTotals={Boolean(showTotals)}
        totalCurrencyLabel={financeCurrencyLabel(currencies.values().next().value)}
        totalColumns={['amount']}
      />

      <BankTransferModal
        isOpen={isTransferOpen}
        onClose={() => setIsTransferOpen(false)}
        sourceId={selectedBankId}
      />
      {movement && <CollectionPaymentModal isOpen mode={movement} onClose={() => setMovement(undefined)} lockAccountType={Boolean(filter)}
        defaultAccount={{ type: 'BANK', id: selectedBankId }} />}
    </div>
  );
};
