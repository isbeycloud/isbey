import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronDown, CreditCard, Landmark, Plus, RefreshCw, Store, Wallet } from 'lucide-react';
import { useApp } from '../../../context/AppContext';
import { useAuth } from '../../../context/AuthContext';
import { useWorkspacePreference } from '../../../hooks/useWorkspacePreference';
import { api } from '../../../services/api';
import { financeBalances, formatFinanceAmount } from '../../../utils/financeCurrency';
import { BankAccountView } from '../banka/BankAccountView';
import { CompanyCardsView } from '../banka/CompanyCardsView';
import { CashRegisterView } from '../kasa/CashRegisterView';
import { CheckNotesView } from '../ceksenet/CheckNotesView';
import { ExpenseListView } from '../gider/ExpenseListView';
import type { LedgerMovement } from '../../../hooks/useFinancialLedger';
import { FinanceAccountModal } from './FinanceAccountModal';
import { LettersOfGuaranteePanel } from './LettersOfGuaranteePanel';
import { ReconciliationPanel } from './ReconciliationPanel';
import { InstallmentsPanel } from './InstallmentsPanel';
import { PaymentOrderSlipsPanel } from './PaymentOrderSlipsPanel';
import { BankStatementMigrationPanel } from '../ayarlar/BankStatementMigrationPanel';
import './CashManagementView.css';

const sections = [
  { id: 'cash', label: 'Kasa Hesapları', tab: 'Kasa Hareketleri', icon: Wallet },
  { id: 'bank', label: 'Banka Hesapları', tab: 'Banka Hareketleri', icon: Landmark },
  { id: 'pos', label: 'POS Hesapları', tab: 'POS Hesapları', icon: Store },
  { id: 'cards', label: 'Şirket Kredi Kartları', tab: 'Şirket Kredi Kartları', icon: CreditCard },
] as const;
type Section = (typeof sections)[number]['id'];
type Account = { id: string; name: string; detail?: string; balance?: number; currency?: string; bankAccountId?: string; inactive?: boolean };
type GroupData = { rows?: Account[]; error?: string };
const workflows = [
  { id: 'collections', label: 'Tahsilatlar' },
  { id: 'payments', label: 'Ödemeler' },
  // 2026-12-07: Banka ekstresi aktarımı — Ayarlar → Programdan Geçiş ile AYNI panel.
  { id: 'statement', label: 'Ekstre Aktarımı' },
  { id: 'checks', label: 'Çek Portföyü' },
  { id: 'notes', label: 'Senet Portföyü' },
  { id: 'expenses', label: 'Masraflar' },
  { id: 'employees', label: 'Çalışan Masrafları' },
  { id: 'projects', label: 'Proje Masrafları' },
  { id: 'letters', label: 'Teminat Mektupları' },
  { id: 'installments', label: 'Taksit Planları' },
  { id: 'payment-orders', label: 'Ödeme Emri Fişleri' },
  // 2026-12-17: e-Mutabakat — cari mutabakat beyanları (Logo Cloud "Online Mutabakat").
  { id: 'reconciliation', label: 'Mutabakat Beyanları' },
] as const;
type Workflow = (typeof workflows)[number]['id'];
type View = { section: 'overview' | Section | Workflow; account?: Account; createCard?: boolean };

const loadGroup: Record<Section, () => Promise<Account[]>> = {
  cash: async () => (await api.getCashRegisters()).cashRegisters.map(row => ({
    ...row, detail: row.code, inactive: row.active === false,
  })),
  bank: async () => (await api.getBankAccounts()).bankAccounts.map(row => ({
    id: row.id, name: row.accountName || row.bankName, detail: row.bankName === row.accountName ? row.branchName : row.bankName,
    balance: row.balance, currency: row.currency, inactive: row.active === false,
  })),
  pos: async () => {
    const result = await api.getRetailPaymentAccounts();
    const banks = new Map(result.bankAccounts.map(bank => [bank.id, bank.name]));
    return result.posAccounts.map(row => ({ ...row, detail: banks.get(row.bankAccountId) }));
  },
  cards: async () => (await api.getCompanyCards()).cards.map(row => ({
    id: row.id, name: row.name, detail: `${row.bankName} · •••• ${row.last4}`,
    balance: row.balance, currency: row.currency, inactive: row.status === 'ARCHIVED',
  })),
};

function AccountGroup({ section, data, onSelect, retry }: {
  section: (typeof sections)[number]; data?: GroupData; onSelect?: (account: Account) => void; retry: () => void;
}) {
  const summary = financeBalances((data?.rows || []).flatMap(row =>
    row.balance === undefined || row.inactive ? [] : [{ balance: row.balance, currency: row.currency || 'TRY' }]));
  return (
    <section className="cash-account-group" aria-label={section.label}>
      <header className="cash-account-group-heading">
        <div className="cash-account-group-title"><section.icon size={18} aria-hidden="true" /><h2>{section.label}</h2></div>
        {summary.length > 0 && <div className="cash-account-totals" aria-label={section.id === 'cards' ? 'Toplam aktif kart borcu' : 'Aktif hesap bakiyeleri'}>
          {summary.map(({ currency, amount }) => <span key={currency}>{formatFinanceAmount(amount, currency)}</span>)}
        </div>}
      </header>
      {!data && <p className="cash-account-status" role="status">Hesaplar yükleniyor…</p>}
      {data?.error && <div className="cash-account-status" role="alert">{data.error} <button type="button" className="btn btn-secondary btn-sm" onClick={retry}>Tekrar dene</button></div>}
      {data?.rows && !data.rows.length && <p className="cash-account-status">{section.id === 'pos' ? 'Henüz POS hesabı tanımlanmamış.' : 'Henüz hesap tanımlanmamış.'}</p>}
      {data?.rows && data.rows.length > 0 && <ul className="cash-account-list">
        {data.rows.map(row => {
          const content = <>
            <span className="cash-account-name"><strong>{row.name}</strong>{row.detail && <small>{row.detail}</small>}</span>
            <span className="cash-account-amount">
              {row.balance !== undefined && formatFinanceAmount(row.balance, row.currency)}
              {row.inactive && <small>{section.id === 'cards' ? 'Arşivde' : 'Pasif'}</small>}
            </span>
          </>;
          return <li key={row.id}>{onSelect
            ? <button className="cash-account-row" type="button" onClick={() => onSelect(row)}>{content}<ArrowRight size={15} aria-hidden="true" /></button>
            : <div className="cash-account-row">{content}</div>}</li>;
        })}
      </ul>}
    </section>
  );
}

export function CashManagementView({ initialSection = 'overview' }: { initialSection?: 'overview' | 'bank' }) {
  const { activeTenantId } = useApp();
  return <CashManagementWorkspace key={`${activeTenantId}:${initialSection}`} initialSection={initialSection} />;
}

function CashManagementWorkspace({ initialSection }: { initialSection: 'overview' | 'bank' }) {
  const { canAccessModule, user } = useAuth();
  const { triggerRefresh, refreshKey, setActiveView } = useApp();
  const cash = canAccessModule('kasa');
  const bank = canAccessModule('banka');
  const pos = canAccessModule('pos');
  const cards = bank && canAccessModule('company-cards');
  const visible = sections.filter(section => ({ cash, bank, pos, cards })[section.id]);
  const instruments = canAccessModule('ceksenet');
  const expenses = canAccessModule('gider');
  const visibleWorkflows = workflows.filter(workflow => ({
    collections: cash || bank, payments: cash || bank, statement: bank,
    checks: instruments, notes: instruments,
    expenses, employees: expenses, projects: expenses, letters: cash || bank, installments: cash || bank, 'payment-orders': cash || bank,
    reconciliation: cash || bank,
  })[workflow.id]);
  const canCreate = (permission: 'cash' | 'bank') => user?.role === 'SUPER_ADMIN' ||
    user?.permissionCodes?.some(code => ['*', `${permission}.*`, `${permission}.create`].includes(code));
  const createCash = cash && canCreate('cash');
  const createBank = bank && canCreate('bank');
  const [lastSection, rememberSection] = useWorkspacePreference<View['section']>(`finance-${initialSection}`,
    ['overview', ...visible.map(section => section.id), ...visibleWorkflows.map(workflow => workflow.id)],
    initialSection === 'bank' && bank ? 'bank' : 'overview');
  const [view, setView] = useState<View>({ section: lastSection });
  // 2026-12-17: Komut paleti aynı görünüm içindeyken alt sekmeye yönlendirebilir.
  useEffect(() => {
    if (lastSection && lastSection !== view.section) setView({ section: lastSection });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastSection]);
  const [groups, setGroups] = useState<Partial<Record<Section, GroupData>>>({});
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [create, setCreate] = useState<'cash' | 'bank'>();
  const active = visible.find(section => section.id === view.section);
  const workflow = visibleWorkflows.find(item => item.id === view.section);
  const detail = active?.id;
  const showOverview = !detail && !workflow;
  const showPosList = detail === 'pos' && !view.account;

  useEffect(() => {
    if (!showOverview && !showPosList) return;
    let current = true;
    setGroups({});
    const allowed = { cash, bank, pos, cards };
    for (const { id } of sections) {
      if (!allowed[id] || (!showOverview && id !== 'pos')) continue;
      void loadGroup[id]().then(rows => {
        if (current) setGroups(previous => ({ ...previous, [id]: { rows } }));
      }).catch(error => {
        if (current) setGroups(previous => ({ ...previous, [id]: { error: error instanceof Error ? error.message : 'Hesaplar alınamadı.' } }));
      });
    }
    return () => { current = false; };
  }, [cash, bank, pos, cards, showOverview, showPosList, refreshKey]);

  const open = (section: View['section'], account?: Account) => {
    rememberSection(section);
    setView({ section, account });
    setNewMenuOpen(false);
  };
  const group = (section: (typeof sections)[number]) => <AccountGroup key={section.id} section={section} data={groups[section.id]}
    onSelect={section.id === 'pos' && !bank ? undefined : account => open(section.id, account)} retry={triggerRefresh} />;

  return (
    <div className="view-content-container cash-management">
      <header className="cash-management-heading">
        <div>
          <h1>Nakit Yönetimi</h1>
          <p>{workflow?.label || active?.tab || 'Hesaplar ve güncel bakiyeler'}</p>
        </div>
        <div className="cash-management-actions">
          {showOverview && bank && canAccessModule('banka-mutabakat') && <button type="button" className="btn btn-secondary"
            onClick={() => setActiveView('banka-mutabakat')}>Banka Mutabakatı</button>}
          {showOverview && <button type="button" className="btn btn-secondary" onClick={triggerRefresh}><RefreshCw size={15} /> Yenile</button>}
          {showOverview && (createCash || createBank) && (
            <div className="cash-management-create">
              <button type="button" className="btn btn-primary" aria-expanded={newMenuOpen}
                aria-controls="cash-management-create-options" onClick={() => setNewMenuOpen(value => !value)}>
                <Plus size={16} /> Yeni Hesap Ekle <ChevronDown size={14} />
              </button>
              {newMenuOpen && <div className="cash-management-create-options" id="cash-management-create-options" onKeyDown={event => {
                if (event.key === 'Escape') setNewMenuOpen(false);
              }}>
                {createCash && <button type="button" onClick={() => { setCreate('cash'); setNewMenuOpen(false); }}><Wallet size={16} /> Kasa Hesabı</button>}
                {createBank && <button type="button" onClick={() => { setCreate('bank'); setNewMenuOpen(false); }}><Landmark size={16} /> Banka Hesabı</button>}
                {createBank && cards && <button type="button" onClick={() => { setView({ section: 'cards', createCard: true }); setNewMenuOpen(false); }}><CreditCard size={16} /> Şirket Kredi Kartı</button>}
              </div>}
            </div>
          )}
        </div>
      </header>

      <nav className="cash-management-tabs" aria-label="Nakit yönetimi bölümleri">
        <button type="button" aria-pressed={!workflow} onClick={() => open('overview')}>Hesaplar</button>
        {visibleWorkflows.map(item => <button key={item.id} type="button" aria-pressed={workflow?.id === item.id}
          onClick={() => open(item.id)}>{item.label}</button>)}
      </nav>
      {!workflow && <nav className="cash-management-subnav" aria-label="Hesap bölümleri">
        {visible.map(section => <button key={section.id} type="button" className={`btn btn-sm ${detail === section.id ? 'btn-primary' : 'btn-secondary'}`}
          aria-pressed={detail === section.id} onClick={() => open(section.id)}>{section.tab}</button>)}
      </nav>}
      {showOverview && <div className="cash-account-groups">{visible.map(group)}</div>}
      {active && detail && <section className="cash-management-detail" aria-label={active.tab}>
        <div className="cash-management-detail-heading">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => open('overview')}><ArrowLeft size={15} /> Hesaplara dön</button>
          <h2>{detail === 'pos' && view.account ? view.account.name : active.tab}</h2>
        </div>
        {detail === 'cash' && <CashRegisterView accountId={view.account?.id} />}
        {detail === 'bank' && <BankAccountView accountId={view.account?.id} />}
        {detail === 'pos' && (bank && view.account
          ? <BankAccountView accountId={view.account.bankAccountId} posAccountId={view.account.id} />
          : group(active))}
        {detail === 'cards' && <CompanyCardsView key={`${view.account?.id || 'all'}:${Boolean(view.createCard)}`}
          initialCardId={view.account?.id} startCreate={view.createCard} />}
      </section>}
      {workflow && <section className="cash-management-detail" aria-label={workflow.label} key={workflow.id}>
        {(workflow.id === 'collections' || workflow.id === 'payments') && <MovementWorkspace
          filter={workflow.id === 'collections' ? 'COLLECTION' : 'PAYMENT'} cash={cash} bank={bank} />}
        {workflow.id === 'statement' && <BankStatementMigrationPanel />}
        {(workflow.id === 'checks' || workflow.id === 'notes') && <CheckNotesView portfolio={workflow.id === 'checks' ? 'check' : 'note'} />}
        {workflow.id === 'letters' && <LettersOfGuaranteePanel />}
        {workflow.id === 'installments' && <InstallmentsPanel />}
        {workflow.id === 'payment-orders' && <PaymentOrderSlipsPanel />}
        {workflow.id === 'reconciliation' && <ReconciliationPanel />}
        {workflow.id === 'expenses' && <ExpenseListView />}
        {workflow.id === 'employees' && <ExpenseListView assignment="employee" />}
        {workflow.id === 'projects' && <ExpenseListView assignment="project" />}
      </section>}
      {create && <FinanceAccountModal kind={create} onClose={() => setCreate(undefined)}
        onCreated={() => { setCreate(undefined); triggerRefresh(); }} />}
    </div>
  );
}

function MovementWorkspace({ filter, cash, bank }: { filter: LedgerMovement; cash: boolean; bank: boolean }) {
  const { canAccessModule } = useAuth();
  const { setActiveView } = useApp();
  const [channel, setChannel] = useState<'cash' | 'bank'>(cash ? 'cash' : 'bank');
  const selected = channel === 'cash' && cash || !bank ? 'cash' : 'bank';
  return <>
    <nav className="cash-management-subnav cash-management-detail-heading" aria-label="İşlem kanalları">
      {cash && <button type="button" aria-pressed={selected === 'cash'} className={`btn btn-sm ${selected === 'cash' ? 'btn-primary' : 'btn-secondary'}`}
        onClick={() => setChannel('cash')}>Nakit</button>}
      {bank && <button type="button" aria-pressed={selected === 'bank'} className={`btn btn-sm ${selected === 'bank' ? 'btn-primary' : 'btn-secondary'}`}
        onClick={() => setChannel('bank')}>{filter === 'COLLECTION' ? 'Banka / POS' : 'Banka'}</button>}
      {filter === 'COLLECTION' && canAccessModule('saha-tahsilat') &&
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setActiveView('saha-tahsilat')}>Saha Tahsilatları</button>}
    </nav>
    {selected === 'cash' ? <CashRegisterView filter={filter} /> : <BankAccountView filter={filter} />}
  </>;
}
