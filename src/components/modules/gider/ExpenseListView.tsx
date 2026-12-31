import React, { useState, useEffect } from 'react';
import { DataGrid } from '../../common/DataGrid';
import type { Column } from '../../common/DataGrid';
import type { Expense, ExpenseCategory } from '../../../types';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';
import { useAuth } from '../../../context/AuthContext';
import { ExpenseReportPanel } from '../raporlar/ExpenseReportPanel';
import { useToast } from '../../../context/ToastContext';
import { ExpenseModal } from './ExpenseModal';
import { ExpenseAssignmentFields, type ExpenseAssignmentChoices } from './ExpenseAssignmentFields';
import { Modal } from '../../common/Modal';
import { Plus, DollarSign, Tag, Trash2, ArrowDownRight, Pencil } from 'lucide-react';

type ExpenseListProps = { assignment?: 'employee' | 'project' };
const emptyChoices: ExpenseAssignmentChoices = { employees: [], projects: [] };

export const ExpenseListView: React.FC<ExpenseListProps> = ({ assignment }) => {
  const [reportOpen, setReportOpen] = useState(false);
  const { canAccessModule, can } = useAuth();
  return <div className="view-content-container">
    {!assignment && canAccessModule('raporlar') && can('view', 'RAPORLAR') && <div>
      <button type="button" className="btn btn-secondary" onClick={() => setReportOpen(value => !value)}>{reportOpen ? 'Gider Listesine Dön' : 'İşlem Dökümü ve Masraf Raporu'}</button>
    </div>}
    {reportOpen ? <ExpenseReportPanel /> : <ExpenseListContent assignment={assignment} />}
  </div>;
};

const ExpenseListContent: React.FC<ExpenseListProps> = ({ assignment }) => {
  const { isNewExpenseModalOpen, setIsNewExpenseModalOpen, refreshKey, triggerRefresh, setActiveView } = useApp();
  const { user, canAccessModule } = useAuth();
  const permit = (action: string) => user?.role === 'SUPER_ADMIN' || user?.permissionCodes?.some(code => ['*', 'expenses.*', `expenses.${action}`].includes(code));
  const canCreate = permit('create');
  const canEdit = permit('update');
  const canDelete = permit('delete');
  const { showToast } = useToast();

  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [templates, setTemplates] = useState<Expense[]>([]);
  const [runningRecurrences, setRunningRecurrences] = useState(false);
  const [categories, setCategories] = useState<ExpenseCategory[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [summary, setSummary] = useState({ totalAmount: 0, totalVat: 0, netAmount: 0, count: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [choicesError, setChoicesError] = useState('');
  const [choices, setChoices] = useState<ExpenseAssignmentChoices>(emptyChoices);
  const [employeeId, setEmployeeId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [projectOpen, setProjectOpen] = useState(false);
  const [editing, setEditing] = useState<Expense>();

  useEffect(() => {
    let current = true;
    void api.getExpenseCategories().then(res => { if (current) setCategories(res.categories); }).catch(() => {});
    setChoicesError('');
    void api.getExpenseAssignments().then(res => {
      if (current) setChoices({ employees: res.employees, projects: res.projects });
    }).catch(reason => { if (current) setChoicesError(reason.message || 'Çalışan ve proje listeleri alınamadı.'); });
    return () => { current = false; };
  }, [refreshKey]);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError('');
    void api.getExpenses({ categoryId: selectedCategory, assignment, employeeId, costCenterId: projectId, startDate, endDate }).then(res => {
      if (!current) return;
      if (res.success) {
        setExpenses(res.expenses);
        setTemplates(res.templates || []);
        setSummary(res.summary);
      }
    }).catch(reason => {
      if (!current) return;
      setExpenses([]);
      setTemplates([]);
      setSummary({ totalAmount: 0, totalVat: 0, netAmount: 0, count: 0 });
      setError(reason.message || 'Masraflar alınamadı.');
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [assignment, selectedCategory, employeeId, projectId, startDate, endDate, refreshKey]);

  const handleDeleteExpense = async (exp: Expense) => {
    if (!window.confirm(`${exp.documentNo} no'lu masraf kaydını silmek ve kasaya/bankaya bakiye iadesi yapmak istediğinize emin misiniz?`)) {
      return;
    }

    try {
      const res = await api.deleteExpense(exp.id);
      if (res.success) {
        showToast(res.message, 'success');
        triggerRefresh();
      }
    } catch (err: any) {
      showToast(err.message || 'Silinemedi.', 'error');
    }
  };

  const handleRunRecurrences = async () => {
    if (runningRecurrences) return;
    setRunningRecurrences(true);
    try {
      const res = await api.runRecurrences();
      showToast(res.message, 'success');
      triggerRefresh();
    } catch (err: any) {
      showToast(err.message || 'Tekrarlayan kayıtlar çalıştırılamadı.', 'error');
    } finally {
      setRunningRecurrences(false);
    }
  };

  const handleToggleTemplate = async (template: Expense) => {
    try {
      await api.setExpenseRecurrence(template.id, { recurrence: { enabled: !template.recurrence?.enabled, dayOfMonth: template.recurrence?.dayOfMonth || 1 } });
      showToast(template.recurrence?.enabled ? 'Şablon durduruldu.' : 'Şablon etkinleştirildi.', 'success');
      triggerRefresh();
    } catch (err: any) {
      showToast(err.message || 'Şablon güncellenemedi.', 'error');
    }
  };

  const columns: Column<Expense>[] = [
    {
      key: 'documentNo',
      title: 'Fiş No',
      width: '120px',
      render: e => <span style={{ fontWeight: 700, color: 'var(--primary)' }}>{e.documentNo}</span>,
    },
    {
      key: 'date',
      title: 'Tarih',
      width: '100px',
    },
    {
      key: 'expenseCategoryName',
      title: 'Kategori',
      width: '160px',
      render: e => (
        <span className="badge badge-info" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
          <Tag size={11} /> {e.expenseCategoryName}
        </span>
      ),
    },
    {
      key: 'title',
      title: 'Gider Açıklaması',
      render: e => (
        <div>
          <div style={{ fontWeight: 600 }}>{e.title}</div>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
            {e.paymentMethod === 'CASH' ? `Kasa: ${e.cashRegisterName || 'Nakit'}` : e.paymentMethod === 'BANK' ? `Banka: ${e.bankAccountName || 'Banka'}` : 'Diğer'}
            {e.receiptNo ? ` • Belge: ${e.receiptNo}` : ''}
          </div>
        </div>
      ),
    },
    { key: 'employeeName', title: 'Çalışan', render: e => <span>{e.employeeName || choices.employees.find(row => row.id === e.employeeId)?.name || '—'}</span> },
    { key: 'costCenterName', title: 'Proje / Masraf Merkezi', render: e => <span>{e.costCenterName || choices.projects.find(row => row.id === e.costCenterId)?.name || '—'}</span> },
    {
      key: 'amount',
      title: 'Tutar (KDV Hariç)',
      numeric: true,
      width: '130px',
      render: e => <span>{e.amount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺</span>,
    },
    {
      key: 'vatAmount',
      title: 'KDV',
      numeric: true,
      width: '100px',
      render: e => <span>{e.vatAmount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺ (%{e.vatRate})</span>,
    },
    {
      key: 'totalAmount',
      title: 'Toplam Ödenen',
      numeric: true,
      width: '140px',
      render: e => (
        <span style={{ fontWeight: 800, color: 'var(--danger-text)', fontSize: '13px' }}>
          -{e.totalAmount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺
        </span>
      ),
    },
    {
      key: 'actions',
      title: 'İşlemler',
      sortable: false,
      width: '80px',
      render: e => <div className="cash-management-actions">
        {canEdit && <button type="button" className="btn btn-secondary btn-sm" title="Çalışan ve projeyi düzenle"
          aria-label="Çalışan ve projeyi düzenle" onClick={() => setEditing(e)}><Pencil size={13} /></button>}
        {canDelete && <button
          className="btn btn-secondary btn-sm"
          title="Gideri Sil"
          onClick={() => handleDeleteExpense(e)}
        >
          <Trash2 size={13} color="#ef4444" />
        </button>}
      </div>,
    },
  ];

  return (
    <div className="view-content-container">
      {/* Masraf KPI Özet Kartları */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
        <div className="kpi-card" style={{ borderLeft: '4px solid var(--danger-border)' }}>
          <div className="kpi-card-header">
            <span className="kpi-title">TOPLAM GİDER & MASRAFLAR</span>
            <div className="kpi-icon-wrapper" style={{ background: 'var(--danger-bg)', color: 'var(--danger-text)' }}>
              <ArrowDownRight size={16} />
            </div>
          </div>
          <div className="kpi-value" style={{ color: 'var(--danger-text)' }}>
            {summary.totalAmount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺
          </div>
          <div className="kpi-subtext">
            <span>{summary.count} Masraf Fişi Kayıtlı</span>
          </div>
        </div>

        <div className="kpi-card" style={{ borderLeft: '4px solid var(--info-border)' }}>
          <div className="kpi-card-header">
            <span className="kpi-title">NET MASRAF (KDV HARİÇ)</span>
            <div className="kpi-icon-wrapper" style={{ background: 'var(--info-bg)', color: 'var(--info-text)' }}>
              <DollarSign size={16} />
            </div>
          </div>
          <div className="kpi-value" style={{ color: 'var(--info-text)' }}>
            {summary.netAmount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺
          </div>
          <div className="kpi-subtext">
            <span>Gider Tabanı</span>
          </div>
        </div>

        <div className="kpi-card" style={{ borderLeft: '4px solid var(--warning-border)' }}>
          <div className="kpi-card-header">
            <span className="kpi-title">İNDİRİLECEK GİDER KDV'Sİ</span>
            <div className="kpi-icon-wrapper" style={{ background: 'var(--warning-bg)', color: 'var(--warning-text)' }}>
              <Tag size={16} />
            </div>
          </div>
          <div className="kpi-value" style={{ color: 'var(--warning-text)' }}>
            {summary.totalVat.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺
          </div>
          <div className="kpi-subtext">
            <span>Vergiden Düşülecek KDV</span>
          </div>
        </div>
      </div>

      {/* Araç Çubuğu */}
      <div className="cash-management-controls">
        <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '4px' }}>
          <button
            className={`btn ${selectedCategory === 'ALL' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
            onClick={() => setSelectedCategory('ALL')}
          >
            Tüm Masraflar
          </button>
          {categories.map(c => (
            <button
              key={c.id}
              className={`btn ${selectedCategory === c.id ? 'btn-primary' : 'btn-secondary'} btn-sm`}
              onClick={() => setSelectedCategory(c.id)}
            >
              {c.name}
            </button>
          ))}
        </div>

        <div className="cash-management-actions">
          {assignment === 'employee' && canAccessModule('personel') && <button type="button" className="btn btn-secondary" onClick={() => setActiveView('personel')}>Çalışanlar</button>}
          {assignment === 'project' && canCreate && <button type="button" className="btn btn-secondary" onClick={() => setProjectOpen(true)}>Yeni Proje</button>}
          {canCreate && <button type="button" className="btn btn-secondary" disabled={runningRecurrences} onClick={() => void handleRunRecurrences()}>{runningRecurrences ? 'Çalışıyor…' : 'Tekrarlayanları Şimdi Çalıştır'}</button>}
          {canCreate && <button className="btn btn-primary" onClick={() => setIsNewExpenseModalOpen(true)}>
            <Plus size={16} /><span>Yeni Masraf Fişi Ekle</span>
          </button>}
        </div>
      </div>

      <div className="cash-management-actions">
        <label>Çalışana göre <select className="form-select" value={employeeId} onChange={event => setEmployeeId(event.target.value)}>
          <option value="">Tüm çalışanlar</option>{choices.employees.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select></label>
        <label>Projeye göre <select className="form-select" value={projectId} onChange={event => setProjectId(event.target.value)}>
          <option value="">Tüm projeler</option>{choices.projects.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select></label>
        <label>Başlangıç tarihi <input type="date" className="form-input" value={startDate} max={endDate || undefined} onChange={event => setStartDate(event.target.value)} /></label>
        <label>Bitiş tarihi <input type="date" className="form-input" value={endDate} min={startDate || undefined} onChange={event => setEndDate(event.target.value)} /></label>
      </div>
      {(error || choicesError) && <p role="alert">{error || choicesError} <button className="btn btn-secondary btn-sm" onClick={triggerRefresh}>Tekrar dene</button></p>}
      <DataGrid
        columns={columns}
        data={expenses}
        loading={loading}
        searchPlaceholder="Gider başlığı, fiş no veya kategori ara..."
        showTotals={true}
        totalColumns={['amount', 'vatAmount', 'totalAmount']}
      />

      {templates.length > 0 && <section aria-label="Tekrarlayan gider şablonları">
        <h3 style={{ margin: '14px 0 6px' }}>Tekrarlayan Gider Şablonları ({templates.length})</h3>
        <p role="status" style={{ color: 'var(--text-muted)' }}>Şablonlar kasadan/bankadan DÜŞMEZ; vadesi gelince gerçek gider fişi üretilir.</p>
        <div className="due-alerts-table"><table className="data-table">
          <thead><tr><th scope="col">Şablon</th><th scope="col">Gün</th><th scope="col">Sonraki Üretim</th><th scope="col">Durum</th><th scope="col">İşlem</th></tr></thead>
          <tbody>{templates.map(t => <tr key={t.id}>
            <td><strong>{t.title}</strong><small>{t.documentNo}</small></td>
            <td>{t.recurrence?.dayOfMonth}</td>
            <td>{t.recurrence?.nextDate}</td>
            <td>{t.recurrence?.enabled ? 'Aktif' : 'Durduruldu'}</td>
            <td><button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleToggleTemplate(t)}>{t.recurrence?.enabled ? 'Durdur' : 'Etkinleştir'}</button></td>
          </tr>)}</tbody>
        </table></div>
      </section>}

      {isNewExpenseModalOpen && canCreate && <ExpenseModal
        isOpen
        onClose={() => setIsNewExpenseModalOpen(false)}
        choices={choices} requiredAssignment={assignment}
        initialEmployeeId={choices.employees.some(row => row.id === employeeId && row.active !== false) ? employeeId : undefined}
        initialProjectId={choices.projects.some(row => row.id === projectId && row.active !== false) ? projectId : undefined}
      />}
      {projectOpen && <ExpenseProjectDialog onClose={() => setProjectOpen(false)} />}
      {editing && <EditExpenseAssignment key={editing.id} expense={editing} choices={choices} onClose={() => setEditing(undefined)} />}
    </div>
  );
};

function ExpenseProjectDialog({ onClose }: { onClose: () => void }) {
  const { triggerRefresh } = useApp();
  const { showToast } = useToast();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api.createCostCenter({ name: name.trim(), type: 'PROJECT' });
      showToast('Proje oluşturuldu.', 'success');
      triggerRefresh();
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Proje oluşturulamadı.');
    } finally {
      setBusy(false);
    }
  }
  return <Modal isOpen title="Yeni Proje" size="small" onClose={busy ? () => {} : onClose}>
    <form onSubmit={save} className="cash-management-form">
      {error && <p role="alert">{error}</p>}
      <label>Proje adı <input className="form-input" autoFocus required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
      <div className="cash-management-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>Vazgeç</button>
        <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>Projeyi Kaydet</button>
      </div>
    </form>
  </Modal>;
}

function EditExpenseAssignment({ expense, choices, onClose }: { expense: Expense; choices: ExpenseAssignmentChoices; onClose: () => void }) {
  const { triggerRefresh } = useApp();
  const { showToast } = useToast();
  const [employeeId, setEmployeeId] = useState(expense.employeeId || '');
  const [projectId, setProjectId] = useState(expense.costCenterId || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.updateExpenseAssignment(expense.id, { employeeId: employeeId || null, costCenterId: projectId || null });
      showToast(result.message, 'success');
      triggerRefresh();
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Masraf bağlantıları güncellenemedi.');
    } finally {
      setBusy(false);
    }
  }
  return <Modal isOpen title="Çalışan ve Projeyi Düzenle" size="medium" onClose={busy ? () => {} : onClose}>
    <form onSubmit={save} className="cash-management-form">
      <strong>{expense.documentNo} · {expense.title}</strong>
      {error && <p role="alert">{error}</p>}
      <ExpenseAssignmentFields choices={choices} expense={expense} employeeId={employeeId} projectId={projectId} onEmployee={setEmployeeId} onProject={setProjectId} />
      <div className="cash-management-actions">
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>Vazgeç</button>
        <button type="submit" className="btn btn-primary" disabled={busy}>Bağlantıları Kaydet</button>
      </div>
    </form>
  </Modal>;
}
