import React, { useState, useEffect } from 'react';
import { useWorkspacePreference } from '../../../hooks/useWorkspacePreference';
import { DataGrid } from '../../common/DataGrid';
import type { Column } from '../../common/DataGrid';
import type { Customer } from '../../../types';


import { api } from '../../../services/api';

import { useApp } from '../../../context/AppContext';
import { useAuth } from '../../../context/AuthContext';
import { useToast } from '../../../context/ToastContext';
import { CustomerModal } from './CustomerModal';
import { CustomerStatementModal } from './CustomerStatementModal';
import { CollectionPaymentModal } from './CollectionPaymentModal';
import { CustomerCommunicationModal } from './CustomerCommunicationModal';
import { CustomerAccountDialog, type CustomerAccountAction } from './CustomerAccountDialog';
import { CustomerVoucherModal } from './CustomerVoucherModal';
import { formatFinanceAmount } from '../../../utils/financeCurrency';
import { NewInvoiceModal } from '../satis/NewInvoiceModal';
import { QuoteModal } from '../teklif/QuoteModal';
import {
  Plus,
  FileText,
  DollarSign,
  CreditCard,
  Edit2,
  Phone,
  Building,
  TrendingUp,
  AlertCircle,
  MessageCircle
} from 'lucide-react';

export const CustomerListView: React.FC = () => {
  const { activeTenantId } = useApp();
  const { user } = useAuth();
  return <CustomerWorkspace key={`${activeTenantId}:${user?.id}`} />;
};

function CustomerWorkspace() {
  const { isNewCustomerModalOpen, setIsNewCustomerModalOpen, refreshKey, triggerRefresh, setActiveView, setActiveRibbonTab } = useApp();
  const { canAccessModule, activeTenant } = useAuth();
  const { showToast } = useToast();
  const [communicationCustomer, setCommunicationCustomer] = useState<Customer | null>(null);
  useEffect(() => { setCommunicationCustomer(null); }, [activeTenant?.id]);

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [selectedType, setSelectedType] = useWorkspacePreference('customer-type', ['ALL', 'CUSTOMER', 'SUPPLIER'], 'ALL');
  const [account, setAccount] = useState<Customer | null>(null);
  const [accountAction, setAccountAction] = useState<{ id: CustomerAccountAction; customer: Customer }>();

  // Modal states
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [statementCustomer, setStatementCustomer] = useState<Customer | null>(null);
  const [fastModalState, setFastModalState] = useState<{ open: boolean; mode: 'COLLECTION' | 'PAYMENT'; customerId?: string }>({ open: false, mode: 'COLLECTION' });

  useEffect(() => {
    loadCustomers();
  }, [selectedType, refreshKey]);

  const loadCustomers = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await api.getCustomers({ type: selectedType });
      if (res.success) {
        setCustomers(res.customers);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Cari hesaplar yüklenemedi. Lütfen tekrar deneyin.');
    } finally {
      setLoading(false);
    }
  };

  const currentAccount = account && (customers.find(row => row.id === account.id) ?? account);
  const closeAccountAction = () => setAccountAction(undefined);

  const columns: Column<Customer>[] = [
    {
      key: 'code',
      title: 'Cari Kod',
      width: '100px',
      render: c => <span style={{ fontWeight: 700, color: 'var(--primary)' }}>{c.code}</span>,
    },
    {
      key: 'title',
      title: 'Cari Ünvan / Firma Adı',
      render: c => (
        <div>
          <button className="due-alerts-link" type="button" onClick={event => { event.stopPropagation(); setAccount(c); }}>{c.title}</button>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
            {c.contactName ? `${c.contactName} • ` : ''}{c.phone}
          </div>
        </div>
      ),
    },
    {
      key: 'type',
      title: 'Cari Tipi',
      width: '110px',
      render: c => (
        <span className={`badge ${c.type === 'CUSTOMER' ? 'badge-info' : c.type === 'SUPPLIER' ? 'badge-warning' : 'badge-secondary'}`}>
          {c.type === 'CUSTOMER' ? 'Müşteri' : c.type === 'SUPPLIER' ? 'Tedarikçi' : 'Müşteri/Ted.'}
        </span>
      ),
    },
    {
      key: 'maturityDays',
      title: 'Vade (Gün)',
      numeric: true,
      width: '90px',
      render: c => <span>{c.maturityDays == null ? '—' : `${c.maturityDays} Gün`}</span>,
    },
    {
      key: 'riskLimit',
      title: 'Risk Limiti',
      numeric: true,
      width: '130px',
      render: c => <span>{c.riskLimit == null ? '—' : `${c.riskLimit.toLocaleString('tr-TR')} ₺`}</span>,
    },
    {
      key: 'balance',
      title: 'Güncel Bakiye',
      numeric: true,
      width: '150px',
      render: c => {
        if (c.balancesByCurrency?.some(row => row.currency !== (c.currency || 'TRY') && row.balance !== 0)) return <div>{c.balancesByCurrency.map(row => <div key={row.currency}>{formatFinanceAmount(row.balance,row.currency)}</div>)}</div>;
        const isDebt = c.balance > 0;
        const isCredit = c.balance < 0;
        return (
          <div>
            <span
              style={{
                fontWeight: 700,
                color: isDebt ? 'var(--danger-text)' : isCredit ? 'var(--success-text)' : 'var(--text-muted)',
              }}
            >
              {formatFinanceAmount(Math.abs(c.balance), c.currency)}
            </span>
            <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
              {isDebt ? '(Borçlu / Alacağımız)' : isCredit ? '(Alacaklı / Borcumuz)' : '(Sıfır Bakiye)'}
            </div>
          </div>
        );
      },
    },
    {
      key: 'actions',
      title: 'İşlemler',
      sortable: false,
      width: '205px',
      render: c => (
        <div style={{ display: 'flex', gap: '4px' }} onClick={e => e.stopPropagation()}>
          <button className="btn btn-secondary btn-sm" title="Müşteri iletişim asistanı" aria-label={`${c.title} için mesaj hazırla`} onClick={() => setCommunicationCustomer(c)}><MessageCircle size={14} /></button>
          <button
            className="btn btn-secondary btn-sm"
            title="Cari Ekstre Aç"
            onClick={() => setStatementCustomer(c)}
          >
            <FileText size={13} color="var(--primary)" />
            <span>Ekstre</span>
          </button>
          <button
            className="btn btn-secondary btn-sm"
            title="Tahsilat Al"
            onClick={() => setFastModalState({ open: true, mode: 'COLLECTION', customerId: c.id })}
          >
            <DollarSign size={13} color="var(--success-text)" />
          </button>
          <button
            className="btn btn-secondary btn-sm"
            title="Düzenle"
            onClick={() => setEditingCustomer(c)}
          >
            <Edit2 size={13} />
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="view-content-container">
      {/* Top filter tabs */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            className={`btn ${selectedType === 'ALL' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
            onClick={() => setSelectedType('ALL')}
          >
            Tüm Cariler ({customers.length})
          </button>
          <button
            className={`btn ${selectedType === 'CUSTOMER' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
            onClick={() => setSelectedType('CUSTOMER')}
          >
            Müşteriler
          </button>
          <button
            className={`btn ${selectedType === 'SUPPLIER' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
            onClick={() => setSelectedType('SUPPLIER')}
          >
            Tedarikçiler
          </button>
        </div>

        {canAccessModule('borc-takibi') && <button className="btn btn-secondary" onClick={() => { setActiveView('borc-takibi'); setActiveRibbonTab('CARI'); }}>Alacak / Borç Takibi</button>}
        <button className="btn btn-primary" onClick={() => setIsNewCustomerModalOpen(true)}>
          <Plus size={16} />
          <span>Yeni Cari Kart Ekle</span>
        </button>
      </div>

      {/* Main DataGrid */}
      {loadError && (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <AlertCircle size={16} />
          <span>{loadError}</span>
          <button className="btn btn-secondary btn-sm" onClick={loadCustomers} disabled={loading}>
            Tekrar dene
          </button>
        </div>
      )}
      <DataGrid
        columns={columns}
        data={customers}
        loading={loading}
        searchPlaceholder="Cari ünvan, kod, vergi no veya telefon ile ara..."
        onRowClick={row => setAccount(row)}
        showTotals={true}
        totalColumns={['balance', 'riskLimit']}
      />

      {/* Modals */}
      {currentAccount && !accountAction && <CustomerAccountDialog key={currentAccount.id} customer={currentAccount} refreshKey={refreshKey}
        close={() => setAccount(null)} onAction={id => setAccountAction({ id, customer: currentAccount })} />}
      {(accountAction?.id === 'sale' || accountAction?.id === 'purchase') && <NewInvoiceModal isOpen
        invoiceType={accountAction.id === 'sale' ? 'SALES' : 'PURCHASE'} initialCustomer={accountAction.customer} onClose={closeAccountAction} />}
      {accountAction?.id === 'quote' && <QuoteModal isOpen initialCustomer={accountAction.customer}
        quoteType={accountAction.customer.type === 'SUPPLIER' ? 'PURCHASE_QUOTE' : 'SALES_QUOTE'} onClose={closeAccountAction} />}
      {(accountAction?.id === 'collection' || accountAction?.id === 'payment') && <CollectionPaymentModal isOpen
        mode={accountAction.id === 'collection' ? 'COLLECTION' : 'PAYMENT'} defaultCustomerId={accountAction.customer.id} onClose={closeAccountAction} />}
      {accountAction?.id === 'voucher' && <CustomerVoucherModal customer={accountAction.customer} onClose={closeAccountAction}
        onSaved={message => { showToast(message, 'success'); triggerRefresh(); closeAccountAction(); }} />}
      {accountAction?.id === 'transfer' && <CustomerVoucherModal transferOnly customer={accountAction.customer} onClose={closeAccountAction}
        onSaved={message => { showToast(message, 'success'); triggerRefresh(); closeAccountAction(); }} />}
      {accountAction?.id === 'statement' && <CustomerStatementModal isOpen customer={accountAction.customer} onClose={closeAccountAction} />}
      {communicationCustomer && communicationCustomer.tenantId === activeTenant?.id && <CustomerCommunicationModal key={`${activeTenant?.id}:${communicationCustomer.id}`} customer={communicationCustomer} onClose={() => setCommunicationCustomer(null)} />}
      <CustomerModal
        isOpen={isNewCustomerModalOpen || !!editingCustomer}
        onClose={() => {
          setIsNewCustomerModalOpen(false);
          setEditingCustomer(null);
        }}
        customerToEdit={editingCustomer}
      />

      <CustomerStatementModal
        isOpen={!!statementCustomer}
        onClose={() => setStatementCustomer(null)}
        customer={statementCustomer}
      />

      <CollectionPaymentModal
        isOpen={fastModalState.open}
        onClose={() => setFastModalState({ open: false, mode: 'COLLECTION' })}
        mode={fastModalState.mode}
        defaultCustomerId={fastModalState.customerId}
      />
    </div>
  );
}
