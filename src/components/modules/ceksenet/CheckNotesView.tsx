import React, { useState, useEffect } from 'react';
import { DataGrid } from '../../common/DataGrid';
import type { Column } from '../../common/DataGrid';

import type { CheckNote, CheckStatus, Customer, BankAccount } from '../../../types';
import { api } from '../../../services/api';
import { normalizeCurrency } from '../../../utils/financeCurrency';

import { useApp } from '../../../context/AppContext';
import { useAuth } from '../../../context/AuthContext';
import { useToast } from '../../../context/ToastContext';
import { Modal } from '../../common/Modal';
import { Plus, FileCheck, CheckCircle2, ArrowRight, AlertCircle, Clock } from 'lucide-react';

const typeOptions = [
  { type: 'INCOMING_CHECK', kind: 'check', label: 'Alınan Çekler', option: 'Alınan Çek (Müşteriden)' },
  { type: 'OUTGOING_CHECK', kind: 'check', label: 'Verilen Çekler', option: 'Verilen Çek (Tedarikçiye)' },
  { type: 'INCOMING_PROMISSORY', kind: 'note', label: 'Alınan Senetler', option: 'Alınan Senet' },
  { type: 'OUTGOING_PROMISSORY', kind: 'note', label: 'Verilen Senetler', option: 'Verilen Senet' },
] as const;

export const CheckNotesView: React.FC<{ portfolio?: 'check' | 'note' }> = ({ portfolio }) => {
  const { refreshKey, triggerRefresh } = useApp();
  const { user } = useAuth();
  const canPost = user?.role === 'SUPER_ADMIN' || user?.permissionCodes?.some(code => ['cash.create', 'cash.*', '*'].includes(code));
  const { showToast } = useToast();

  const [checks, setChecks] = useState<CheckNote[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccount[]>([]);
  const [typeFilter, setTypeFilter] = useState<CheckNote['type'] | 'ALL'>('ALL');
  const [statusFilter, setStatusFilter] = useState<CheckStatus | 'ALL'>(portfolio ? 'IN_PORTFOLIO' : 'ALL');
  const options = typeOptions.filter(option => !portfolio || option.kind === portfolio);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);

  // New Check Modal
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [newForm, setNewForm] = useState({
    type: (portfolio === 'note' ? 'INCOMING_PROMISSORY' : 'INCOMING_CHECK') as CheckNote['type'],
    bankName: '',
    branchName: '',
    accountNo: '',
    checkNumber: '',
    drawer: '',
    amount: '',
    issueDate: new Date().toISOString().split('T')[0],
    maturityDate: '',
    customerId: '',
    description: '',
  });

  // Status Action Modal
  const [statusModalState, setStatusModalState] = useState<{ open: boolean; check: CheckNote | null; targetStatus: CheckStatus }>({
    open: false,
    check: null,
    targetStatus: 'COLLECTED',
  });
  const [actionBankId, setActionBankId] = useState('');
  const [actionEndorseCustomerId, setActionEndorseCustomerId] = useState('');
  // 2026-12-16: kısmi tahsil/ödeme (Logo Cloud uyarlaması).
  const [partialAmount, setPartialAmount] = useState<string>('');
  const [partialMode, setPartialMode] = useState(false);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setLoadError('');
    void api.getChecksNotes({ type: typeFilter, status: statusFilter, kind: portfolio }).then(cRes => {
      if (!current) return;
      if (cRes.success) setChecks(cRes.checksNotes);
    }).catch(error => {
      if (!current) return;
      setChecks([]);
      setLoadError(error.message || 'Portföy yüklenemedi.');
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [typeFilter, statusFilter, portfolio, refreshKey]);

  useEffect(() => {
    if (!canPost) return;
    let current = true;
    void api.getCustomers().then(custRes => {
      if (!current) return;
      if (custRes?.success) setCustomers(custRes.customers);
    }).catch(() => {});
    void api.getBankAccounts().then(bRes => {
      if (!current) return;
      if (bRes?.success) {
        const accounts = bRes.bankAccounts.filter(account => account.active !== false && normalizeCurrency(account.currency) === 'TRY');
        setBankAccounts(accounts);
        setActionBankId(accounts[0]?.id || '');
      }
    }).catch(() => {});
    return () => { current = false; };
  }, [canPost, refreshKey]);

  const handleCreateCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    const numAmt = Number(newForm.amount);
    if (!newForm.customerId || !newForm.drawer || numAmt <= 0 || !newForm.maturityDate) {
      showToast('Lütfen Cari, Keşideci, Vade Tarihi ve Tutar alanlarını doldurunuz.', 'warning');
      return;
    }

    try {
      const res = await api.createCheckNote({ ...newForm, amount: numAmt });
      if (res.success) {
        showToast(res.message, 'success');
        triggerRefresh();
        setIsNewModalOpen(false);
      }
    } catch (err: any) {
      showToast(err.message || 'Evrak kaydedilemedi.', 'error');
    }
  };

  const openPartial = (c: CheckNote) => {
    const remaining = Math.round((c.amount - (c.collectedAmount || 0)) * 100) / 100;
    setPartialAmount(String(remaining > 0 ? remaining : c.amount));
    setPartialMode(true);
    setStatusModalState({ open: true, check: c, targetStatus: c.type.startsWith('OUTGOING') ? 'PAID' : 'COLLECTED' });
  };

  const handleStatusChangeSubmit = async () => {
    if (!statusModalState.check) return;
    const endorsement = statusModalState.targetStatus === 'ENDORSED';
    if (endorsement ? !actionEndorseCustomerId : !actionBankId) {
      showToast(endorsement ? 'Tedarikçi seçin.' : 'TL banka hesabı seçin.', 'warning');
      return;
    }
    try {
      const res = partialMode
        ? await api.partialCollectCheck(statusModalState.check.id, { amount: Number(partialAmount), bankAccountId: actionBankId || undefined })
        : await api.updateCheckStatus(statusModalState.check.id, {
        status: statusModalState.targetStatus,
        bankAccountId: endorsement ? undefined : actionBankId,
        endorsedToCustomerId: endorsement ? actionEndorseCustomerId : undefined,
      });
      if (res.success) {
        showToast(res.message, 'success');
        triggerRefresh();
        setPartialMode(false);
        setStatusModalState({ open: false, check: null, targetStatus: 'COLLECTED' });
      }
    } catch (err: any) {
      showToast(err.message || 'İşlem başarısız oldu.', 'error');
    }
  };

  const columns: Column<CheckNote>[] = [
    {
      key: 'documentNo',
      title: 'Evrak No',
      width: '120px',
      render: c => <span style={{ fontWeight: 700, color: 'var(--primary)' }}>{c.documentNo}</span>,
    },
    {
      key: 'type',
      title: 'Evrak Türü',
      width: '120px',
      render: c => (
        <span className={`badge ${c.type.startsWith('INCOMING') ? 'badge-success' : 'badge-danger'}`}>
          {c.type === 'INCOMING_CHECK' ? 'Alınan Çek' : c.type === 'OUTGOING_CHECK' ? 'Verilen Çek' : c.type === 'INCOMING_PROMISSORY' ? 'Alınan Senet' : 'Verilen Senet'}
        </span>
      ),
    },
    {
      key: 'maturityDate',
      title: 'Vade Tarihi',
      width: '110px',
      render: c => (
        <div>
          <div style={{ fontWeight: 600 }}>{c.maturityDate}</div>
          <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Düzenleme: {c.issueDate}</div>
        </div>
      ),
    },
    {
      key: 'customerTitle',
      title: 'İlgili Cari / Keşideci',
      render: c => (
        <div>
          <div style={{ fontWeight: 600 }}>{c.customerTitle}</div>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Keşideci: {c.drawer}</div>
        </div>
      ),
    },
    {
      key: 'bankName',
      title: 'Banka / Çek No',
      render: c => <span>{c.bankName ? `${c.bankName} - No: ${c.checkNumber || '-'}` : '-'}</span>,
    },
    {
      key: 'amount',
      title: 'Tutar (TL)',
      numeric: true,
      width: '170px',
      render: c => {
        const collected = Number(c.collectedAmount || 0);
        return (
          <span>
            <span style={{ fontWeight: 800, color: 'var(--text-main)', fontSize: '13px' }}>
              {c.amount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺
            </span>
            {collected > 0 && <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
              Kısmi: {collected.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺ · Kalan: {(c.amount - collected).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺
            </div>}
          </span>
        );
      },
    },
    {
      key: 'status',
      title: 'Durum',
      width: '120px',
      render: c => {
        const isPort = c.status === 'IN_PORTFOLIO';
        const isCol = c.status === 'COLLECTED' || c.status === 'PAID';
        return (
          <span className={`badge ${isPort ? 'badge-info' : isCol ? 'badge-success' : 'badge-warning'}`}>
            {c.status === 'IN_PORTFOLIO' ? ((c.collectedAmount || 0) > 0 ? 'Portföyde (Kısmi)' : 'Portföyde') : c.status === 'COLLECTED' ? 'Tahsil Edildi' : c.status === 'PAID' ? 'Ödendi' : c.status === 'ENDORSED' ? 'Ciro Edildi' : c.status === 'CANCELLED' ? 'İptal' : 'Karşılıksız'}
          </span>
        );
      },
    },
    {
      key: 'actions',
      title: 'İşlemler',
      sortable: false,
      width: '220px',
      render: c => (
        c.status === 'IN_PORTFOLIO' && !canPost ? null : c.status === 'IN_PORTFOLIO' && c.type.startsWith('OUTGOING') ? (
          <div style={{ display: 'flex', gap: '4px' }} onClick={e => e.stopPropagation()}>
            <button className="btn btn-secondary btn-sm" onClick={() => { setPartialMode(false); setStatusModalState({ open: true, check: c, targetStatus: 'PAID' }); }}>Ödeme işle</button>
            <button className="btn btn-secondary btn-sm" title="Kısmî ödeme" onClick={() => openPartial(c)}>Kısmi</button>
          </div>
        ) : c.status === 'IN_PORTFOLIO' ? (
          <div style={{ display: 'flex', gap: '4px' }} onClick={e => e.stopPropagation()}>
            <button
              className="btn btn-success btn-sm"
              title="Tahsil Et"
              onClick={() => { setPartialMode(false); setStatusModalState({ open: true, check: c, targetStatus: 'COLLECTED' }); }}
            >
              Tahsil
            </button>
            <button
              className="btn btn-secondary btn-sm"
              title="Kısmî tahsil et"
              onClick={() => openPartial(c)}
            >
              Kısmi
            </button>
            <button
              className="btn btn-secondary btn-sm"
              title="Ciro Et"
              onClick={() => { setPartialMode(false); setStatusModalState({ open: true, check: c, targetStatus: 'ENDORSED' }); }}
            >
              Ciro
            </button>
          </div>
        ) : <span style={{ fontSize: '11px', color: 'var(--text-muted)' }}>İşlem Kapandı</span>
      ),
    },
  ];

  return (
    <div className="view-content-container">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          <button
            className={`btn ${typeFilter === 'ALL' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
            onClick={() => setTypeFilter('ALL')}
          >
            {portfolio === 'check' ? 'Tüm Çekler' : portfolio === 'note' ? 'Tüm Senetler' : 'Tüm Evraklar'}
          </button>
          {options.map(option => <button key={option.type} type="button" aria-pressed={option.type === typeFilter}
            className={`btn ${typeFilter === option.type ? 'btn-primary' : 'btn-secondary'} btn-sm`} onClick={() => setTypeFilter(option.type)}>{option.label}</button>)}
          {portfolio && <select aria-label="Portföy durumu" className="form-select" value={statusFilter}
            onChange={event => setStatusFilter(event.target.value as CheckStatus | 'ALL')}>
            <option value="IN_PORTFOLIO">Portföyde</option><option value="ALL">Tüm durumlar</option>
          </select>}
        </div>

        {canPost && <button className="btn btn-primary" onClick={() => setIsNewModalOpen(true)}>
          <Plus size={16} />
          <span>{portfolio === 'check' ? 'Yeni Çek Girişi' : portfolio === 'note' ? 'Yeni Senet Girişi' : 'Yeni Çek / Senet Girişi'}</span>
        </button>}
      </div>

      {loadError && <div role="alert" className="alert alert-danger">{loadError} <button type="button" className="btn btn-secondary btn-sm" onClick={triggerRefresh}>Tekrar dene</button></div>}
      <DataGrid
        columns={columns}
        data={checks}
        loading={loading}
        searchPlaceholder="Evrak no, banka, keşideci veya cari ile ara..."
        showTotals={true}
        totalColumns={['amount']}
      />

      {/* Yeni Çek Ekleme Modalı */}
      <Modal
        isOpen={isNewModalOpen}
        onClose={() => setIsNewModalOpen(false)}
        title="Yeni Çek / Senet Portföy Girişi"
        size="large"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setIsNewModalOpen(false)}>
              İptal
            </button>
            <button type="button" className="btn btn-primary" onClick={handleCreateCheck}>
              Portföye Kaydet
            </button>
          </>
        }
      >
        <form onSubmit={handleCreateCheck}>
          <div className="form-grid-3">
            <div className="form-group">
              <label className="form-label required">Evrak Türü</label>
              <select
                className="form-select"
                value={newForm.type}
                onChange={e => setNewForm({ ...newForm, type: e.target.value as CheckNote['type'] })}
              >
                {options.map(option => <option key={option.type} value={option.type}>{option.option}</option>)}
              </select>
            </div>

            <div className="form-group" style={{ gridColumn: 'span 2' }}>
              <label className="form-label required">İlgili Cari Kart</label>
              <select
                className="form-select"
                required
                value={newForm.customerId}
                onChange={e => setNewForm({ ...newForm, customerId: e.target.value })}
              >
                <option value="">-- Cari Seçiniz --</option>
                {customers.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.title} ({c.code})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="form-grid-3">
            <div className="form-group">
              <label className="form-label required">Tutar (TL)</label>
              <input
                type="number"
                step="0.01"
                className="form-input"
                required
                placeholder="0.00"
                value={newForm.amount}
                onChange={e => setNewForm({ ...newForm, amount: e.target.value })}
                style={{ fontSize: '15px', fontWeight: 'bold' }}
              />
            </div>

            <div className="form-group">
              <label className="form-label required">Vade Tarihi</label>
              <input
                type="date"
                className="form-input"
                required
                value={newForm.maturityDate}
                onChange={e => setNewForm({ ...newForm, maturityDate: e.target.value })}
              />
            </div>

            <div className="form-group">
              <label className="form-label required">Keşideci</label>
              <input
                type="text"
                className="form-input"
                required
                placeholder="Çeki yazan kişi / firma"
                value={newForm.drawer}
                onChange={e => setNewForm({ ...newForm, drawer: e.target.value })}
              />
            </div>
          </div>

          <div className="form-grid-3">
            <div className="form-group">
              <label className="form-label">Banka Adı</label>
              <input
                type="text"
                className="form-input"
                placeholder="Örn: Garanti BBVA"
                value={newForm.bankName}
                onChange={e => setNewForm({ ...newForm, bankName: e.target.value })}
              />
            </div>

            <div className="form-group">
              <label className="form-label">Şube Adı</label>
              <input
                type="text"
                className="form-input"
                placeholder="Örn: Kadıköy Rıhtım"
                value={newForm.branchName}
                onChange={e => setNewForm({ ...newForm, branchName: e.target.value })}
              />
            </div>

            <div className="form-group">
              <label className="form-label">Çek Seri No</label>
              <input
                type="text"
                className="form-input"
                placeholder="Örn: 948201"
                value={newForm.checkNumber}
                onChange={e => setNewForm({ ...newForm, checkNumber: e.target.value })}
              />
            </div>
          </div>
        </form>
      </Modal>

      {/* Durum Değiştirme Modalı (Tahsil / Ciro) */}
      <Modal
        isOpen={statusModalState.open}
        onClose={() => { setPartialMode(false); setStatusModalState({ open: false, check: null, targetStatus: 'COLLECTED' }); }}
        title={`${statusModalState.check?.documentNo} - ${statusModalState.targetStatus === 'COLLECTED' ? 'Bankaya tahsil et' : statusModalState.targetStatus === 'PAID' ? 'Bankadan ödeme işle' : 'Tedarikçiye ciro et'}`}
        size="medium"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => { setPartialMode(false); setStatusModalState({ open: false, check: null, targetStatus: 'COLLECTED' }); }}>
              İptal
            </button>
            <button type="button" className="btn btn-primary" onClick={handleStatusChangeSubmit}>
              Onayla ve İşle
            </button>
          </>
        }
      >
        <div style={{ marginBottom: '14px', background: 'var(--bg-surface-secondary)', padding: '10px 14px', borderRadius: '6px' }}>
          <div>Evrak Tutarı: <strong>{statusModalState.check?.amount.toLocaleString('tr-TR')} ₺</strong></div>
          {(statusModalState.check?.collectedAmount || 0) > 0 && <div>Kısmi tahsil: <strong>{Number(statusModalState.check?.collectedAmount || 0).toLocaleString('tr-TR')} ₺</strong> · Kalan: <strong>{((statusModalState.check?.amount || 0) - Number(statusModalState.check?.collectedAmount || 0)).toLocaleString('tr-TR')} ₺</strong></div>}
          <div>Vade Tarihi: <strong>{statusModalState.check?.maturityDate}</strong></div>
        </div>

        {partialMode && statusModalState.targetStatus !== 'ENDORSED' && (
          <div className="form-group">
            <label className="form-label required">Kısmî Tutar (TL) — en fazla kalan bakiye</label>
            <input type="number" min="0" step="any" className="form-input" aria-label="Kısmî tutar"
              value={partialAmount} onChange={e => setPartialAmount(e.target.value)} />
          </div>
        )}

        {statusModalState.targetStatus !== 'ENDORSED' ? (
          <div className="form-group">
            <label className="form-label required">{statusModalState.targetStatus === 'PAID' ? 'Ödemenin yapılacağı banka hesabı' : 'Tahsilatın yatacağı banka hesabı'}</label>
            <select
              className="form-select"
              value={actionBankId}
              onChange={e => setActionBankId(e.target.value)}
            >
              {bankAccounts.map(b => (
                <option key={b.id} value={b.id}>
                  {b.bankName} - {b.accountName} (Bakiye: {b.balance.toLocaleString('tr-TR')} ₺)
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="form-group">
            <label className="form-label required">Ciro Edilecek Tedarikçi / Cari</label>
            <select
              className="form-select"
              value={actionEndorseCustomerId}
              onChange={e => setActionEndorseCustomerId(e.target.value)}
            >
              <option value="">-- Tedarikçi Seçiniz --</option>
              {customers.map(c => (
                <option key={c.id} value={c.id}>
                  {c.title} ({c.code}) - Borcumuz: {Math.abs(c.balance).toLocaleString('tr-TR')} ₺
                </option>
              ))}
            </select>
          </div>
        )}
      </Modal>
    </div>
  );
};
