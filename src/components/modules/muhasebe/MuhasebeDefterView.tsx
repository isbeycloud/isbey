import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen, FileSpreadsheet, Layers, FileText, Calendar, Download, Printer,
  RefreshCw, Scale, TrendingUp, Plus, X, SlidersHorizontal, AlertTriangle, Coins,
} from 'lucide-react';
import { api } from '../../../services/api';
import { AccountingGuidancePanel } from './AccountingGuidancePanel';
import { useToast } from '../../../context/ToastContext';
import type {
  AccountingAccount, AccountingTemplate, JournalEntry, SkippedRecord, TrialBalance,
  LedgerAccount, IncomeStatement, BalanceSheet, FxDifferenceNote,
} from '../../../types/accounting';

type TabId = 'mizan' | 'fisler' | 'yevmiye' | 'kebir' | 'gelir' | 'bilanco' | 'kurfarki' | 'yansitma' | 'sabitkiymet' | 'donemkilit';

const fmt = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const SOURCE_LABELS: Record<string, string> = {
  SALES_INVOICE: 'Satış Faturası', PURCHASE_INVOICE: 'Alış Faturası', SALES_RETURN: 'Satış İadesi', PURCHASE_RETURN: 'Alış İadesi',
  EXPENSE: 'Gider', CASH_COLLECTION: 'Kasa Tahsilat', CASH_PAYMENT: 'Kasa Ödeme', BANK_COLLECTION: 'Banka Tahsilat', BANK_PAYMENT: 'Banka Ödeme',
  CHECK_RECEIVED: 'Alınan Çek/Senet', CHECK_ISSUED: 'Verilen Çek/Senet', CHECK_COLLECTED: 'Çek Tahsilatı', CHECK_PAID: 'Çek Ödemesi',
  EMPLOYEE_SALARY: 'Personel Maaş', EMPLOYEE_ADVANCE: 'Personel Avans', CASH_TRANSFER: 'Kasa Virman', BANK_TRANSFER: 'Banka Virman',
  CASH_BANK_TRANSFER: 'Kasa ↔ Banka', CUSTOMER_VOUCHER: 'Cari Fiş', FX_DIFFERENCE: 'Kur Farkı',
};

const cardStyle: React.CSSProperties = { background: 'var(--bg-surface)', borderRadius: 'var(--radius-lg, 10px)', border: '1px solid var(--border-color)', overflow: 'hidden' };
const thStyle: React.CSSProperties = { padding: '10px 14px', textAlign: 'left', fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)', fontWeight: 700, borderBottom: '1px solid var(--border-color)', whiteSpace: 'nowrap' };
const tdStyle: React.CSSProperties = { padding: '10px 14px', borderBottom: '1px solid var(--border-light)', fontSize: 'var(--fs-base, 13px)' };
const numStyle: React.CSSProperties = { ...tdStyle, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
const inputStyle: React.CSSProperties = { padding: '6px 10px', borderRadius: 'var(--radius-sm, 6px)', border: '1px solid var(--border-color)', background: 'var(--bg-surface)', color: 'var(--text-main)', fontSize: 'var(--fs-sm, 12px)' };

export const MuhasebeDefterView: React.FC = () => {
  const { showToast } = useToast();
  const [activeTab, setActiveTab] = useState<TabId>('mizan');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);

  const [accounts, setAccounts] = useState<AccountingAccount[]>([]);
  const [templates, setTemplates] = useState<AccountingTemplate[]>([]);
  const [entries, setEntries] = useState<JournalEntry[]>([]);
  const [skipped, setSkipped] = useState<SkippedRecord[]>([]);
  const [tb, setTb] = useState<TrialBalance | null>(null);
  const [income, setIncome] = useState<IncomeStatement | null>(null);
  const [bs, setBs] = useState<BalanceSheet | null>(null);
  const [notes, setNotes] = useState<FxDifferenceNote[]>([]);
  // Kebir
  const [ledgerCode, setLedgerCode] = useState('');
  const [ledger, setLedger] = useState<LedgerAccount | null>(null);
  // Filtre / görünüm
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);
  // Yeni hesap / kur farkı formları
  const [showAccountForm, setShowAccountForm] = useState(false);
  const [acctForm, setAcctForm] = useState({ code: '', name: '', group: 'DONEN_VARLIK', normalBalance: 'DEBIT' });
  const [showFxForm, setShowFxForm] = useState(false);
  const [fxForm, setFxForm] = useState({ type: 'CREDIT', date: new Date().toISOString().slice(0, 10), currency: 'USD', originalAmount: '', invoiceRate: '', paymentRate: '', settledAmount: '', description: '', invoiceId: '' });
  const [saving, setSaving] = useState(false);
  const [editTpl, setEditTpl] = useState<AccountingTemplate | null>(null);
  // 2026-12-17: Sabit kıymet / amortisman (Logo Cloud "Sabit Kıymet" uyarlaması).
  const [fixedAssets, setFixedAssets] = useState<any[]>([]);
  const [faTotals, setFaTotals] = useState<any>(null);
  const [faAsOf, setFaAsOf] = useState('');
  const [showFaForm, setShowFaForm] = useState(false);
  const [faForm, setFaForm] = useState({ name: '', code: '', category: '', cost: '', salvageValue: '', usefulLifeMonths: '60', acquiredAt: new Date().toISOString().slice(0, 10), notes: '' });
  const [faSaving, setFaSaving] = useState(false);
  // 2026-12-17: Dönem kilidi (kilitli aya fatura/gider yazılamaz — 409 PERIOD_LOCKED).
  const [periodLocks, setPeriodLocks] = useState<Array<{ id: string; period: string; note?: string; lockedBy?: string; lockedAt: string }>>([]);
  const [lockPeriod, setLockPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [lockNote, setLockNote] = useState('');
  const [lockSaving, setLockSaving] = useState(false);
  // 2026-12-23 (D5): dönem kapanışı — yevmiye snapshot'ı (kalıcı, hash'li) + dönem kilidi.
  const [journalSnapshots, setJournalSnapshots] = useState<Array<{ id: string; period: string; entryCount: number; debitTotal: number; creditTotal: number; balanced: boolean; hash: string; closedBy?: string; closedAt: string; hashValid: boolean }>>([]);
  const closePeriod = async () => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(lockPeriod)) { showToast('Dönem YYYY-AA biçiminde olmalıdır (ör. 2026-11).', 'warning'); return; }
    if (!window.confirm(`${lockPeriod} dönemi KAPATILSIN mı? Yevmiye fişleri değişmez olarak dondurulur ve dönem kilitlenir. Bu işlem geri alınamaz.`)) return;
    setLockSaving(true);
    try {
      const res = await api.closeJournalPeriod({ period: lockPeriod, ...(lockNote.trim() ? { note: lockNote.trim() } : {}) });
      showToast(res.message || 'Dönem kapatıldı.', 'success');
      setLockNote(''); setRefresh(r => r + 1);
    } catch (e) { showToast((e as Error).message || 'Dönem kapatılamadı.', 'error'); }
    finally { setLockSaving(false); }
  };
  useEffect(() => {
    if (activeTab !== 'donemkilit') return;
    let alive = true;
    api.getPeriodLocks().then(res => { if (alive) setPeriodLocks(res.locks || []); }).catch(e => { if (alive) showToast((e as Error).message, 'error'); });
    api.getJournalSnapshots().then(res => { if (alive) setJournalSnapshots(res.snapshots || []); }).catch(() => { /* snapshot listesi yüklenemedi */ });
    return () => { alive = false; };
  }, [activeTab, refresh, showToast]);
  const createPeriodLock = async () => {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(lockPeriod)) { showToast('Dönem YYYY-AA biçiminde olmalıdır (ör. 2026-11).', 'warning'); return; }
    setLockSaving(true);
    try {
      const res = await api.createPeriodLock({ period: lockPeriod, ...(lockNote.trim() ? { note: lockNote.trim() } : {}) });
      showToast(res.message || 'Dönem kilitlendi.', 'success');
      setLockNote(''); setRefresh(r => r + 1);
    } catch (e) { showToast((e as Error).message || 'Dönem kilitlenemedi.', 'error'); }
    finally { setLockSaving(false); }
  };
  const deletePeriodLock = async (period: string) => {
    try {
      const res = await api.deletePeriodLock(period);
      showToast(res.message || 'Kilit açıldı.', 'success');
      setRefresh(r => r + 1);
    } catch (e) { showToast((e as Error).message || 'Kilit açılamadı.', 'error'); }
  };

  const range = useMemo(() => ({ from: from || undefined, to: to || undefined }), [from, to]);

  const loadCore = useCallback(async () => {
    void refresh; // refresh yalnız yeniden yükleme tetikleyicisi
    setLoading(true); setError('');
    try {
      const [journalRes, tbRes, incRes, bsRes, accRes, tplRes, notesRes] = await Promise.all([
        api.getAccountingJournal(range), api.getAccountingTrialBalance(range), api.getAccountingIncomeStatement(range),
        api.getAccountingBalanceSheet(range), api.getAccountingAccounts(), api.getAccountingTemplates(), api.getFxNotes(),
      ]);
      setEntries(journalRes.entries); setSkipped(journalRes.skipped); setAccounts(journalRes.accounts);
      setTb(tbRes); setIncome(incRes); setBs(bsRes);
      setAccounts(accRes.accounts); setTemplates(tplRes.templates); setNotes(notesRes.notes);
    } catch (e) {
      setError((e as Error).message || 'Muhasebe verileri yüklenemedi.');
    } finally { setLoading(false); }
  }, [range, refresh]);

  useEffect(() => { void loadCore(); }, [loadCore]);

  // 2026-12-17: sabit kıymetleri sekmeye girince/ofsetinde yükle (ayrı uç; muhasebe defteri hesabına dokunmaz).
  useEffect(() => {
    if (activeTab !== 'sabitkiymet') return;
    let alive = true;
    api.getFixedAssets(faAsOf ? { asOf: faAsOf } : undefined)
      .then(res => { if (alive) { setFixedAssets(res.assets || []); setFaTotals(res.totals || null); } })
      .catch(e => { if (alive) showToast((e as Error).message, 'error'); });
    return () => { alive = false; };
  }, [activeTab, faAsOf, refresh, showToast]);

  useEffect(() => {
    if (activeTab !== 'kebir' || !ledgerCode) { return; }
    let alive = true;
    api.getAccountingLedger(ledgerCode, range)
      .then(res => { if (alive) setLedger(res.ledger); })
      .catch(e => { if (alive) showToast((e as Error).message, 'error'); });
    return () => { alive = false; };
  }, [activeTab, ledgerCode, range, refresh, showToast]);

  const filteredEntries = useMemo(() => entries.filter(e => {
    if (sourceFilter !== 'ALL' && e.source !== sourceFilter) return false;
    if (search.trim()) {
      const q = search.trim().toLocaleLowerCase('tr-TR');
      if (!e.documentNo.toLocaleLowerCase('tr-TR').includes(q) && !e.description.toLocaleLowerCase('tr-TR').includes(q)) return false;
    }
    return true;
  }), [entries, sourceFilter, search]);

  const sources = useMemo(() => [...new Set(entries.map(e => e.source))].sort(), [entries]);
  const accountGroups: Array<{ id: AccountingAccount['group']; label: string }> = [
    { id: 'DONEN_VARLIK', label: 'Dönen Varlıklar' }, { id: 'DURAN_VARLIK', label: 'Duran Varlıklar' },
    { id: 'KISA_VADELI_YABANCI', label: 'Kısa Vadeli Yabancı Kaynaklar' }, { id: 'UZUN_VADELI_YABANCI', label: 'Uzun Vadeli Yabancı Kaynaklar' },
    { id: 'OZKAYNAK', label: 'Özkaynaklar' }, { id: 'GELIR', label: 'Gelirler' }, { id: 'MALIYET', label: 'Maliyet' }, { id: 'GIDER', label: 'Giderler' },
  ];

  const createAccount = async (e: React.FormEvent) => {
    e.preventDefault(); setSaving(true);
    try {
      await api.createAccountingAccount(acctForm as { code: string; name: string; group: AccountingAccount['group']; normalBalance: 'DEBIT' | 'CREDIT' });
      showToast('Hesap planına eklendi.', 'success'); setShowAccountForm(false); setAcctForm({ code: '', name: '', group: 'DONEN_VARLIK', normalBalance: 'DEBIT' }); setRefresh(r => r + 1);
    } catch (err) { showToast((err as Error).message, 'error'); } finally { setSaving(false); }
  };

  const saveTemplate = async (e: React.FormEvent) => {
    e.preventDefault(); if (!editTpl) return; setSaving(true);
    try {
      await api.saveAccountingTemplate(editTpl.source, { debit: editTpl.debit, credit: editTpl.credit, vatDebit: editTpl.vatDebit, vatCredit: editTpl.vatCredit, label: editTpl.label });
      showToast('Yansıtma şablonu kaydedildi.', 'success'); setEditTpl(null); setRefresh(r => r + 1);
    } catch (err) { showToast((err as Error).message, 'error'); } finally { setSaving(false); }
  };

  const resetTemplate = async (source: string) => {
    try { await api.resetAccountingTemplate(source); showToast('Varsayılan şablona dönüldü.', 'success'); setRefresh(r => r + 1); }
    catch (err) { showToast((err as Error).message, 'error'); }
  };

  const createFxNote = async (e: React.FormEvent) => {
    e.preventDefault(); setSaving(true);
    try {
      await api.createFxNote({
        type: fxForm.type as 'DEBIT' | 'CREDIT', date: fxForm.date, currency: fxForm.currency, originalAmount: Number(fxForm.originalAmount),
        invoiceRate: Number(fxForm.invoiceRate), paymentRate: Number(fxForm.paymentRate),
        settledAmount: fxForm.settledAmount === '' ? undefined : Number(fxForm.settledAmount),
        description: fxForm.description || undefined, invoiceId: fxForm.invoiceId || undefined,
      });
      showToast('Kur farkı dekontu oluşturuldu.', 'success'); setShowFxForm(false);
      setFxForm({ ...fxForm, originalAmount: '', invoiceRate: '', paymentRate: '', settledAmount: '', description: '', invoiceId: '' }); setRefresh(r => r + 1);
    } catch (err) { showToast((err as Error).message, 'error'); } finally { setSaving(false); }
  };

  const openLedgerFor = (code: string) => { setLedgerCode(code); setLedger(null); setActiveTab('kebir'); };

  // 2026-12-17: sabit kıymet ekle / elden çıkar / sil (yevmiye fişi YAZMAZ).
  const createFixedAsset = async (e: React.FormEvent) => {
    e.preventDefault(); setFaSaving(true);
    try {
      await api.createFixedAsset({
        name: faForm.name, code: faForm.code || undefined, category: faForm.category || undefined,
        cost: Number(faForm.cost), salvageValue: faForm.salvageValue === '' ? 0 : Number(faForm.salvageValue),
        usefulLifeMonths: Number(faForm.usefulLifeMonths), acquiredAt: faForm.acquiredAt, notes: faForm.notes || undefined,
      });
      showToast('Sabit kıymet kaydedildi.', 'success'); setShowFaForm(false);
      setFaForm({ name: '', code: '', category: '', cost: '', salvageValue: '', usefulLifeMonths: '60', acquiredAt: new Date().toISOString().slice(0, 10), notes: '' });
      setRefresh(r => r + 1);
    } catch (err) { showToast((err as Error).message, 'error'); } finally { setFaSaving(false); }
  };
  const disposeFixedAsset = async (a: any) => {
    const date = window.prompt('Elden çıkış tarihi (YYYY-AA-GG):', new Date().toISOString().slice(0, 10));
    if (!date) return;
    try { await api.updateFixedAsset(a.id, { status: 'DISPOSED', disposedAt: date }); showToast('Elden çıkarıldı.', 'success'); setRefresh(r => r + 1); }
    catch (err) { showToast((err as Error).message, 'error'); }
  };
  const restoreFixedAsset = async (a: any) => {
    try { await api.updateFixedAsset(a.id, { status: 'ACTIVE' }); showToast('Aktif edildi.', 'success'); setRefresh(r => r + 1); }
    catch (err) { showToast((err as Error).message, 'error'); }
  };
  const deleteFixedAsset = async (a: any) => {
    if (!window.confirm(`${a.name} silinsin mi?`)) return;
    try { await api.deleteFixedAsset(a.id); showToast('Silindi.', 'success'); setRefresh(r => r + 1); }
    catch (err) { showToast((err as Error).message, 'error'); }
  };

  const exportCsv = () => {
    const rows: string[] = [];
    if (activeTab === 'mizan' && tb) {
      rows.push('Hesap Kodu;Hesap Adı;Borç;Alacak;Borç Bakiye;Alacak Bakiye');
      tb.rows.forEach(r => rows.push([r.accountCode, r.accountName, r.debit, r.credit, r.balanceDebit, r.balanceCredit].join(';')));
    } else if (activeTab === 'fisler') {
      rows.push('Fiş No;Tarih;Kaynak;Belge No;Açıklama;Hesap Kodu;Hesap Adı;Borç;Alacak');
      filteredEntries.forEach(e => e.lines.forEach(l => rows.push([e.id, e.date, SOURCE_LABELS[e.source] || e.source, e.documentNo, e.description, l.accountCode, l.accountName, l.debit, l.credit].join(';'))));
    }
    const blob = new Blob(['﻿' + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `muhasebe-${activeTab}.csv`; a.click(); URL.revokeObjectURL(url);
  };

  const tabs: Array<{ id: TabId; label: string; icon: React.ComponentType<{ size?: number }>; badge: string }> = [
    { id: 'mizan', label: 'Genel & Aylık Mizan', icon: FileSpreadsheet, badge: 'RAPOR' },
    { id: 'fisler', label: 'Muhasebe Fişleri', icon: FileText, badge: 'MAHSUP' },
    { id: 'yevmiye', label: 'Yevmiye Defteri', icon: BookOpen, badge: 'DEFTER' },
    { id: 'kebir', label: 'Büyük Defter (Kebir)', icon: Layers, badge: 'HESAP' },
    { id: 'gelir', label: 'Gelir Tablosu', icon: TrendingUp, badge: 'TABLO' },
    { id: 'bilanco', label: 'Bilanço', icon: Scale, badge: 'TABLO' },
    { id: 'kurfarki', label: 'Kur Farkı Dekontları', icon: Coins, badge: 'DÖVİZ' },
    { id: 'yansitma', label: 'Yansıtma Şablonları', icon: SlidersHorizontal, badge: 'AYAR' },
    { id: 'sabitkiymet', label: 'Sabit Kıymetler', icon: Coins, badge: 'AMORTİSMAN' },
    { id: 'donemkilit', label: 'Dönem Kilitleri', icon: Calendar, badge: 'KİLİT' },
  ];

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', background: 'var(--bg-surface-secondary)', color: 'var(--text-main)' }}>
      {/* Üst Tab Menüsü */}
      <div style={{ background: 'var(--bg-surface)', borderBottom: '1px solid var(--border-color)', padding: '8px 16px 0', display: 'flex', gap: '4px', overflowX: 'auto' }}>
        {tabs.map(t => (
          <button
            key={t.id}
            onClick={() => setActiveTab(t.id)}
            style={{
              padding: '10px 14px', border: 'none', background: activeTab === t.id ? 'var(--bg-surface)' : 'transparent',
              borderTopLeftRadius: 'var(--radius-sm, 6px)', borderTopRightRadius: 'var(--radius-sm, 6px)',
              borderBottom: activeTab === t.id ? '2px solid var(--info)' : '2px solid transparent',
              color: activeTab === t.id ? 'var(--info)' : 'var(--text-muted)', fontWeight: activeTab === t.id ? 700 : 600,
              fontSize: 'var(--fs-base, 13px)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap',
            }}
          >
            <t.icon size={16} />
            <span>{t.label}</span>
            <span style={{ fontSize: 'var(--fs-2xs, 10px)', padding: '1px 5px', borderRadius: 'var(--radius-xs, 4px)', background: activeTab === t.id ? 'var(--info-bg)' : 'var(--bg-surface-secondary)', color: activeTab === t.id ? 'var(--info)' : 'var(--text-muted)', fontWeight: 700 }}>
              {t.badge}
            </span>
          </button>
        ))}
      </div>

      {/* Tab İçeriği */}
      <div style={{ flex: 1, padding: '20px 24px', overflowY: 'auto' }}>
        <div style={{ maxWidth: '1320px', margin: '0 auto' }}>
          {/* Araç Çubuğu */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)' }}>
                <Calendar size={14} color="var(--info)" />
                <span>Dönem</span>
                <input type="date" aria-label="Başlangıç tarihi" value={from} onChange={e => setFrom(e.target.value)} style={inputStyle} />
                <span>–</span>
                <input type="date" aria-label="Bitiş tarihi" value={to} onChange={e => setTo(e.target.value)} style={inputStyle} />
              </div>
              {(from || to) && <button className="btn btn-secondary btn-sm" onClick={() => { setFrom(''); setTo(''); }}>Temizle</button>}
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button onClick={() => setRefresh(r => r + 1)} disabled={loading} style={{ padding: '8px 12px', background: 'var(--bg-surface)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md, 8px)', color: 'var(--text-main)', fontSize: 'var(--fs-sm, 12px)', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <RefreshCw size={14} /> Yenile
              </button>
              {(activeTab === 'mizan' || activeTab === 'fisler') && (
                <button onClick={exportCsv} style={{ padding: '8px 12px', background: 'var(--primary)', border: 'none', borderRadius: 'var(--radius-md, 8px)', color: 'var(--text-on-primary)', fontSize: 'var(--fs-sm, 12px)', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Download size={14} /> CSV
                </button>
              )}
              <button onClick={() => window.print()} style={{ padding: '8px 12px', background: 'var(--bg-surface)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md, 8px)', color: 'var(--text-main)', fontSize: 'var(--fs-sm, 12px)', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <Printer size={14} /> Yazdır
              </button>
            </div>
          </div>

          {error && (
            <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '12px 16px', marginBottom: '16px', borderRadius: 'var(--radius-md, 8px)', background: 'var(--danger-bg)', color: 'var(--danger-text)', border: '1px solid var(--danger-border)' }}>
              <AlertTriangle size={16} /> {error}
            </div>
          )}

          <AccountingGuidancePanel
            key={(to || from).slice(0, 7)}
            initialPeriod={(to || from).slice(0, 7) || undefined}
            refreshKey={refresh}
            onGoTab={(tab) => setActiveTab(tab as TabId)}
          />

          {loading && !tb && <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>Muhasebe defteri yükleniyor…</div>}

          {/* ════════ MİZAN ════════ */}
          {activeTab === 'mizan' && tb && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', marginBottom: '16px' }}>
                <Kpi label="Fiş Sayısı" value={String(entries.length)} />
                <Kpi label="Borç Toplamı" value={`${fmt(tb.totalDebit)} ₺`} />
                <Kpi label="Alacak Toplamı" value={`${fmt(tb.totalCredit)} ₺`} />
                <Kpi label="Denklik" value={tb.balanced ? 'DENK' : 'FARK VAR'} tone={tb.balanced ? 'success' : 'danger'} />
              </div>
              {!tb.balanced && <div role="alert" style={{ padding: '10px 14px', marginBottom: '12px', borderRadius: '8px', background: 'var(--danger-bg)', color: 'var(--danger-text)' }}>Mizan denk değil — borç/alacak toplamları eşitlenmiyor.</div>}
              <div style={cardStyle}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
                    <th style={thStyle}>Hesap Kodu</th><th style={thStyle}>Hesap Adı</th><th style={{ ...thStyle, textAlign: 'right' }}>Borç Tutarı</th>
                    <th style={{ ...thStyle, textAlign: 'right' }}>Alacak Tutarı</th><th style={{ ...thStyle, textAlign: 'right' }}>Borç Bakiye</th><th style={{ ...thStyle, textAlign: 'right' }}>Alacak Bakiye</th>
                  </tr></thead>
                  <tbody>
                    {tb.rows.map(r => (
                      <tr key={r.accountCode} onClick={() => openLedgerFor(r.accountCode)} style={{ cursor: 'pointer' }} title="Kebir defterini aç">
                        <td style={{ ...tdStyle, fontFamily: 'monospace', fontWeight: 700, color: 'var(--info)' }}>{r.accountCode}</td>
                        <td style={tdStyle}>{r.accountName}</td>
                        <td style={numStyle}>{fmt(r.debit)}</td>
                        <td style={numStyle}>{fmt(r.credit)}</td>
                        <td style={{ ...numStyle, fontWeight: 700, color: r.balanceDebit > 0 ? 'var(--success-text)' : 'var(--text-muted)' }}>{r.balanceDebit > 0 ? `${fmt(r.balanceDebit)}` : '-'}</td>
                        <td style={{ ...numStyle, fontWeight: 700, color: r.balanceCredit > 0 ? 'var(--warning-text)' : 'var(--text-muted)' }}>{r.balanceCredit > 0 ? `${fmt(r.balanceCredit)}` : '-'}</td>
                      </tr>
                    ))}
                    {tb.rows.length === 0 && <tr><td colSpan={6} style={{ ...tdStyle, textAlign: 'center', color: 'var(--text-muted)', padding: '30px' }}>Bu dönemde muhasebeleşmiş kayıt yok.</td></tr>}
                  </tbody>
                  <tfoot><tr style={{ background: 'var(--bg-surface-secondary)', fontWeight: 700 }}>
                    <td style={{ ...tdStyle, fontWeight: 700 }} colSpan={2}>Genel Toplam</td>
                    <td style={{ ...numStyle, fontWeight: 700 }}>{fmt(tb.totalDebit)}</td>
                    <td style={{ ...numStyle, fontWeight: 700 }}>{fmt(tb.totalCredit)}</td>
                    <td style={{ ...numStyle, fontWeight: 700, color: 'var(--success-text)' }}>{fmt(tb.totalBalanceDebit)}</td>
                    <td style={{ ...numStyle, fontWeight: 700, color: 'var(--warning-text)' }}>{fmt(tb.totalBalanceCredit)}</td>
                  </tr></tfoot>
                </table>
              </div>
              {skipped.length > 0 && (
                <div style={{ marginTop: '16px', ...cardStyle, padding: '14px 16px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700, marginBottom: '8px' }}><AlertTriangle size={15} color="var(--warning)" /> Muhasebeleşmemiş kayıtlar ({skipped.length})</div>
                  <div style={{ fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)', display: 'grid', gap: '4px' }}>
                    {skipped.slice(0, 15).map((s, i) => <div key={i}><b>{s.documentNo}</b> — {s.reason}</div>)}
                    {skipped.length > 15 && <div>… ve {skipped.length - 15} kayıt daha</div>}
                  </div>
                </div>
              )}
            </>
          )}

          {/* ════════ FİŞLER ════════ */}
          {activeTab === 'fisler' && (
            <>
              <div style={{ display: 'flex', gap: '8px', marginBottom: '12px', flexWrap: 'wrap' }}>
                <select aria-label="Kaynak filtresi" value={sourceFilter} onChange={e => setSourceFilter(e.target.value)} style={inputStyle}>
                  <option value="ALL">Tüm kaynaklar ({entries.length})</option>
                  {sources.map(s => <option key={s} value={s}>{SOURCE_LABELS[s] || s}</option>)}
                </select>
                <input aria-label="Fiş ara" type="search" placeholder="Belge no veya açıklama ara…" value={search} onChange={e => setSearch(e.target.value)} style={{ ...inputStyle, minWidth: '240px' }} />
              </div>
              <div style={cardStyle}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
                    <th style={thStyle}>Tarih</th><th style={thStyle}>Fiş / Belge</th><th style={thStyle}>Kaynak</th><th style={thStyle}>Açıklama</th>
                    <th style={{ ...thStyle, textAlign: 'right' }}>Borç</th><th style={{ ...thStyle, textAlign: 'right' }}>Alacak</th><th style={thStyle}></th>
                  </tr></thead>
                  <tbody>
                    {filteredEntries.map(e => {
                      const d = e.lines.reduce((s, l) => s + l.debit, 0);
                      const c = e.lines.reduce((s, l) => s + l.credit, 0);
                      const open = expanded === e.id;
                      return (
                        <React.Fragment key={e.id}>
                          <tr onClick={() => setExpanded(open ? null : e.id)} style={{ cursor: 'pointer' }}>
                            <td style={tdStyle}>{e.date}</td>
                            <td style={{ ...tdStyle, fontWeight: 700 }}>{e.documentNo}{e.approximate && <span title="Eksik belge alanı nedeniyle dengeleme satırı eklendi" style={{ marginLeft: '6px', color: 'var(--warning)' }}>≈</span>}</td>
                            <td style={tdStyle}>{SOURCE_LABELS[e.source] || e.source}</td>
                            <td style={{ ...tdStyle, color: 'var(--text-muted)' }}>{e.description}</td>
                            <td style={numStyle}>{fmt(d)}</td><td style={numStyle}>{fmt(c)}</td>
                            <td style={tdStyle}>{open ? '−' : '+'}</td>
                          </tr>
                          {open && (
                            <tr><td colSpan={7} style={{ padding: '0 14px 12px 30px', background: 'var(--bg-surface-secondary)' }}>
                              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 'var(--fs-sm, 12px)' }}>
                                <thead><tr style={{ color: 'var(--text-muted)' }}><th style={{ textAlign: 'left', padding: '6px 8px' }}>Hesap</th><th style={{ textAlign: 'left', padding: '6px 8px' }}>Açıklama</th><th style={{ textAlign: 'right', padding: '6px 8px' }}>Borç</th><th style={{ textAlign: 'right', padding: '6px 8px' }}>Alacak</th></tr></thead>
                                <tbody>{e.lines.map(l => (
                                  <tr key={l.id}><td style={{ padding: '4px 8px', fontFamily: 'monospace' }}>{l.accountCode} {l.accountName}</td><td style={{ padding: '4px 8px', color: 'var(--text-muted)' }}>{l.description}</td><td style={{ padding: '4px 8px', textAlign: 'right' }}>{l.debit > 0 ? fmt(l.debit) : ''}</td><td style={{ padding: '4px 8px', textAlign: 'right' }}>{l.credit > 0 ? fmt(l.credit) : ''}</td></tr>
                                ))}</tbody>
                              </table>
                            </td></tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                    {filteredEntries.length === 0 && <tr><td colSpan={7} style={{ ...tdStyle, textAlign: 'center', color: 'var(--text-muted)', padding: '30px' }}>Filtreye uyan fiş yok.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* ════════ YEVMIYE ════════ */}
          {activeTab === 'yevmiye' && (
            <div style={cardStyle}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
                  <th style={thStyle}>Tarih</th><th style={thStyle}>Fiş No</th><th style={thStyle}>Hesap Kodu</th><th style={thStyle}>Hesap Adı</th><th style={thStyle}>Açıklama</th>
                  <th style={{ ...thStyle, textAlign: 'right' }}>Borç</th><th style={{ ...thStyle, textAlign: 'right' }}>Alacak</th>
                </tr></thead>
                <tbody>
                  {entries.flatMap(e => e.lines.map((l, i) => (
                    <tr key={l.id}>
                      <td style={tdStyle}>{i === 0 ? e.date : ''}</td><td style={{ ...tdStyle, fontWeight: 700 }}>{i === 0 ? e.documentNo : ''}</td>
                      <td style={{ ...tdStyle, fontFamily: 'monospace', color: 'var(--info)' }}>{l.accountCode}</td><td style={tdStyle}>{l.accountName}</td>
                      <td style={{ ...tdStyle, color: 'var(--text-muted)' }}>{l.description || ''}</td>
                      <td style={{ ...numStyle, fontWeight: l.debit > 0 ? 700 : 400 }}>{l.debit > 0 ? fmt(l.debit) : ''}</td>
                      <td style={{ ...numStyle, fontWeight: l.credit > 0 ? 700 : 400 }}>{l.credit > 0 ? fmt(l.credit) : ''}</td>
                    </tr>
                  )))}
                  {entries.length === 0 && <tr><td colSpan={7} style={{ ...tdStyle, textAlign: 'center', color: 'var(--text-muted)', padding: '30px' }}>Bu dönemde yevmiye fişi yok.</td></tr>}
                </tbody>
              </table>
            </div>
          )}

          {/* ════════ KEBİR ════════ */}
          {activeTab === 'kebir' && (
            <>
              <div style={{ display: 'flex', gap: '8px', marginBottom: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                <select aria-label="Hesap seç" value={ledgerCode} onChange={e => { setLedgerCode(e.target.value); setLedger(null); }} style={{ ...inputStyle, minWidth: '300px' }}>
                  <option value="">Hesap seçin…</option>
                  {accounts.map(a => <option key={a.code} value={a.code}>{a.code} — {a.name}</option>)}
                </select>
                {tb && <span style={{ fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)' }}>Mizan satırına tıklayarak da açabilirsiniz.</span>}
              </div>
              {ledger && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px', marginBottom: '12px' }}>
                    <Kpi label="Açılış Borç" value={`${fmt(ledger.openingDebit)} ₺`} /><Kpi label="Açılış Alacak" value={`${fmt(ledger.openingCredit)} ₺`} />
                    <Kpi label="Kapanış Borç" value={`${fmt(ledger.closingDebit)} ₺`} /><Kpi label="Kapanış Alacak" value={`${fmt(ledger.closingCredit)} ₺`} />
                  </div>
                  <div style={{ fontWeight: 700, marginBottom: '8px' }}>{ledger.accountCode} — {ledger.accountName}</div>
                  <div style={cardStyle}>
                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                      <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
                        <th style={thStyle}>Tarih</th><th style={thStyle}>Belge No</th><th style={thStyle}>Açıklama</th><th style={{ ...thStyle, textAlign: 'right' }}>Borç</th><th style={{ ...thStyle, textAlign: 'right' }}>Alacak</th><th style={{ ...thStyle, textAlign: 'right' }}>Bakiye</th>
                      </tr></thead>
                      <tbody>
                        {ledger.movements.map((m, i) => (
                          <tr key={i}><td style={tdStyle}>{m.date}</td><td style={tdStyle}>{m.documentNo}</td><td style={{ ...tdStyle, color: 'var(--text-muted)' }}>{m.description}</td>
                            <td style={numStyle}>{m.debit > 0 ? fmt(m.debit) : ''}</td><td style={numStyle}>{m.credit > 0 ? fmt(m.credit) : ''}</td><td style={{ ...numStyle, fontWeight: 700 }}>{fmt(m.balance)}</td></tr>
                        ))}
                        {ledger.movements.length === 0 && <tr><td colSpan={6} style={{ ...tdStyle, textAlign: 'center', color: 'var(--text-muted)', padding: '24px' }}>Bu hesapta dönem içi hareket yok.</td></tr>}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
              {!ledgerCode && <div style={{ padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>Büyük defter (kebir) için bir hesap seçin.</div>}
            </>
          )}

          {/* ════════ GELİR TABLOSU ════════ */}
          {activeTab === 'gelir' && income && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', marginBottom: '16px' }}>
                <Kpi label="Net Satışlar" value={`${fmt(income.netRevenue)} ₺`} />
                <Kpi label="Brüt Kâr" value={`${fmt(income.grossProfit)} ₺`} />
                <Kpi label="Faaliyet Giderleri" value={`${fmt(income.operatingExpenses)} ₺`} />
                <Kpi label="Dönem Net Kârı" value={`${fmt(income.netProfit)} ₺`} tone={income.netProfit >= 0 ? 'success' : 'danger'} />
              </div>
              <div style={cardStyle}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}><th style={thStyle}>Hesap</th><th style={thStyle}>Açıklama</th><th style={{ ...thStyle, textAlign: 'right' }}>Tutar</th></tr></thead>
                  <tbody>
                    <Line label="Satış Gelirleri" value={income.revenue} />
                    <Line label="(−) Satıştan İadeler ve İskontolar" value={-income.returnsAndDiscounts} />
                    <Line label="= Net Satışlar" value={income.netRevenue} bold />
                    <Line label="(−) Satılan Ticari Malların Maliyeti" value={-income.costOfSales} />
                    <Line label="= Brüt Kâr" value={income.grossProfit} bold />
                    <Line label="(−) Faaliyet Giderleri" value={-income.operatingExpenses} />
                    <Line label="(±) Finansman Giderleri" value={-income.financialExpenses} />
                    <Line label="= Dönem Net Kârı" value={income.netProfit} bold />
                    {income.rows.map(r => (
                      <tr key={r.code}><td style={{ ...tdStyle, fontFamily: 'monospace', color: 'var(--info)' }}>{r.code}</td><td style={tdStyle}>{r.name}</td><td style={numStyle}>{fmt(r.amount)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* ════════ BİLANÇO ════════ */}
          {activeTab === 'bilanco' && bs && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', marginBottom: '16px' }}>
                <Kpi label="Aktif Toplamı" value={`${fmt(bs.assets.total)} ₺`} />
                <Kpi label="Pasif + Özkaynak" value={`${fmt(bs.liabilities.total)} ₺`} />
                <Kpi label="Fark" value={`${fmt(bs.difference)} ₺`} tone={bs.balanced ? 'success' : 'danger'} />
                <Kpi label="Denklik" value={bs.balanced ? 'DENK' : 'FARK VAR'} tone={bs.balanced ? 'success' : 'danger'} />
              </div>
              {!bs.balanced && <div role="alert" style={{ padding: '10px 14px', marginBottom: '12px', borderRadius: '8px', background: 'var(--danger-bg)', color: 'var(--danger-text)' }}>Bilanço denk değil (Aktif ≠ Pasif + Özkaynak, fark {fmt(bs.difference)} ₺).</div>}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '16px' }}>
                <div style={cardStyle}>
                  <div style={{ padding: '12px 16px', fontWeight: 700, borderBottom: '1px solid var(--border-color)' }}>AKTİF</div>
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <tbody>
                      <Section label="Dönen Varlıklar" total={bs.assets.current} />
                      {bs.assets.rows.filter(r => ['100.01', '102.01', '108.01', '120.01', '121.01', '131.01', '135.01', '153.01', '159.01', '191.01'].includes(r.code)).map(r => <Row key={r.code} label={`${r.code} ${r.name}`} value={r.amount} />)}
                      <Section label="Duran Varlıklar" total={bs.assets.fixed} />
                    </tbody>
                  </table>
                </div>
                <div style={cardStyle}>
                  <div style={{ padding: '12px 16px', fontWeight: 700, borderBottom: '1px solid var(--border-color)' }}>PASİF & ÖZKAYNAK</div>
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <tbody>
                      <Section label="Kısa Vadeli Yabancı Kaynaklar" total={bs.liabilities.shortTerm} />
                      {bs.liabilities.rows.filter(r => ['300.01', '320.01', '321.01', '331.01', '360.01', '391.01'].includes(r.code)).map(r => <Row key={r.code} label={`${r.code} ${r.name}`} value={r.amount} />)}
                      <Section label="Uzun Vadeli Yabancı Kaynaklar" total={bs.liabilities.longTerm} />
                      <Section label="Özkaynaklar" total={bs.liabilities.equity} />
                      {bs.liabilities.rows.filter(r => r.code === 'NET.KAR' || ['500.01', '570.01', '580.01'].includes(r.code)).map(r => <Row key={r.code} label={r.code === 'NET.KAR' ? r.name : `${r.code} ${r.name}`} value={r.amount} />)}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {/* ════════ KUR FARKI ════════ */}
          {activeTab === 'kurfarki' && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
                <div style={{ fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)' }}>
                  Dövizli fatura/tahsilat eşleşmesinde fatura kuru ile ödeme günü kuru arasındaki <b>gerçekleşmiş</b> kur farkı. Her dekont yevmiyede ayrı fiş olarak görünür (602 Kur Farkı Kazancı / 656 Kambiyo Zararı).
                </div>
                <button className="btn btn-primary btn-sm" onClick={() => setShowFxForm(true)}><Plus size={14} /> Kur Farkı Dekontu</button>
              </div>
              <div style={cardStyle}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
                    <th style={thStyle}>Dekont No</th><th style={thStyle}>Tarih</th><th style={thStyle}>Tür</th><th style={thStyle}>Döviz</th>
                    <th style={{ ...thStyle, textAlign: 'right' }}>Döviz Tutarı</th><th style={{ ...thStyle, textAlign: 'right' }}>Fatura Kuru</th><th style={{ ...thStyle, textAlign: 'right' }}>Ödeme Kuru</th>
                    <th style={{ ...thStyle, textAlign: 'right' }}>Defter (TL)</th><th style={{ ...thStyle, textAlign: 'right' }}>Fiili (TL)</th><th style={{ ...thStyle, textAlign: 'right' }}>Fark</th>
                  </tr></thead>
                  <tbody>
                    {notes.map(n => (
                      <tr key={n.id}>
                        <td style={{ ...tdStyle, fontWeight: 700 }}>{n.documentNo}</td><td style={tdStyle}>{n.date}</td>
                        <td style={tdStyle}>{n.type === 'CREDIT' ? 'Alacak (tahsilat)' : 'Borç (ödeme)'}</td><td style={tdStyle}>{n.currency}</td>
                        <td style={numStyle}>{fmt(n.originalAmount)}</td><td style={numStyle}>{n.invoiceRate}</td><td style={numStyle}>{n.paymentRate}</td>
                        <td style={numStyle}>{fmt(n.bookAmount)}</td><td style={numStyle}>{fmt(n.actualAmount)}</td>
                        <td style={{ ...numStyle, fontWeight: 700, color: n.direction === 'GAIN' ? 'var(--success-text)' : n.direction === 'LOSS' ? 'var(--danger-text)' : 'var(--text-muted)' }}>
                          {n.difference > 0 ? '+' : ''}{fmt(n.difference)}
                        </td>
                      </tr>
                    ))}
                    {notes.length === 0 && <tr><td colSpan={10} style={{ ...tdStyle, textAlign: 'center', color: 'var(--text-muted)', padding: '30px' }}>Henüz kur farkı dekontu yok.</td></tr>}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* ════════ YANSITMA ŞABLONLARI ════════ */}
          {activeTab === 'yansitma' && (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
                <div style={{ fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)' }}>
                  Modüllerin (fatura, gider, kasa, banka, çek…) hangi hesaba nasıl yansıyacağını belirler. Firmanıza özel değişiklik kaydedebilirsiniz; kaldırırsanız varsayılan Tekdüzen eşlemesine döner.
                </div>
                <button className="btn btn-secondary btn-sm" onClick={() => setShowAccountForm(true)}><Plus size={14} /> Hesap Planına Hesap Ekle</button>
              </div>
              <div style={cardStyle}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                  <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
                    <th style={thStyle}>Kaynak</th><th style={thStyle}>Borç Hesabı</th><th style={thStyle}>Alacak Hesabı</th><th style={thStyle}>KDV (Borç)</th><th style={thStyle}>KDV (Alacak)</th><th style={thStyle}>Durum</th><th style={thStyle}></th>
                  </tr></thead>
                  <tbody>
                    {templates.map(t => (
                      <tr key={t.source}>
                        <td style={{ ...tdStyle, fontWeight: 700 }}>{t.label || SOURCE_LABELS[t.source] || t.source}</td>
                        <td style={tdStyle}>{t.debit || '—'}</td><td style={tdStyle}>{t.credit || '—'}</td><td style={tdStyle}>{t.vatDebit || '—'}</td><td style={tdStyle}>{t.vatCredit || '—'}</td>
                        <td style={tdStyle}>{t.isCustom ? <span style={{ color: 'var(--success-text)', fontWeight: 700 }}>Özel</span> : <span style={{ color: 'var(--text-muted)' }}>Varsayılan</span>}</td>
                        <td style={{ ...tdStyle, whiteSpace: 'nowrap' }}>
                          <button className="btn btn-secondary btn-sm" onClick={() => setEditTpl({ ...t })}>Düzenle</button>
                          {t.isCustom && <button className="btn btn-secondary btn-sm" style={{ marginLeft: '4px' }} onClick={() => resetTemplate(t.source)}>Sıfırla</button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={{ marginTop: '16px', fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)' }}>
                Hesap planı: <b>{accounts.length}</b> hesap {accounts.length === 32 ? '(varsayılan Tekdüzen)' : '(firmaya özel)'} · <span title="Yevmiye fişleri her okumada kaynak belgelerden türetilir; yansıtma değişikliği geçmiş fişlere de anında yansır.">Yansıtma değişikliği tüm fişlere anında uygulanır.</span>
              </div>
            </>
          )}
      {/* 2026-12-17: SABİT KIYMET / AMORTİSMAN (Logo Cloud uyarlaması). Salt hesaplayıcı: yevmiye YAZMAZ. */}
      {activeTab === 'sabitkiymet' && (
        <div style={{ display: 'grid', gap: '14px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <label style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Durum Tarihi
                <input type="date" aria-label="Durum tarihi" value={faAsOf} onChange={e => setFaAsOf(e.target.value)} style={{ ...inputStyle, marginLeft: '6px' }} />
              </label>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRefresh(r => r + 1)}><RefreshCw size={13} /> Yenile</button>
            </div>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setShowFaForm(true)}><Plus size={14} /> Sabit Kıymet Ekle</button>
          </div>
          {faTotals && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
              <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '10px 12px' }}><div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>KAYIT (AKTİF / ELDEN ÇIKAN)</div><div style={{ fontSize: '16px', fontWeight: 800 }}>{faTotals.count} ({faTotals.activeCount} / {faTotals.disposedCount})</div></div>
              <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '10px 12px' }}><div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>TOPLAM MALİYET</div><div style={{ fontSize: '16px', fontWeight: 800 }}>{fmt(faTotals.totalCost)} ₺</div></div>
              <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '10px 12px' }}><div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>BİRİKMİŞ AMORTİSMAN</div><div style={{ fontSize: '16px', fontWeight: 800 }}>{fmt(faTotals.accumulatedDepreciation)} ₺</div></div>
              <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '10px 12px' }}><div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>NET DEFTER DEĞERİ</div><div style={{ fontSize: '16px', fontWeight: 800, color: 'var(--success-text)' }}>{fmt(faTotals.netBookValue)} ₺</div></div>
            </div>
          )}
          <div style={cardStyle}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
                <th style={thStyle}>Kod / Ad</th><th style={thStyle}>Kategori</th><th style={{ ...thStyle, textAlign: 'right' }}>Maliyet</th>
                <th style={{ ...thStyle, textAlign: 'right' }}>Aylık Amortisman</th><th style={{ ...thStyle, textAlign: 'right' }}>Birikmiş</th>
                <th style={{ ...thStyle, textAlign: 'right' }}>Net Değer</th><th style={thStyle}>Süre (ay)</th><th style={thStyle}>Edinme</th><th style={thStyle}>Durum</th><th style={thStyle}>İşlem</th>
              </tr></thead>
              <tbody>
                {fixedAssets.map((a: any) => (
                  <tr key={a.id}>
                    <td style={{ ...tdStyle, fontWeight: 700 }}>{a.code ? `${a.code} · ` : ''}{a.name}</td>
                    <td style={tdStyle}>{a.category || '—'}</td>
                    <td style={numStyle}>{fmt(a.cost)} ₺</td>
                    <td style={numStyle}>{a.summary ? fmt(a.summary.monthlyAmount) : '—'}</td>
                    <td style={numStyle}>{a.summary ? fmt(a.summary.accumulated) : '—'}</td>
                    <td style={{ ...numStyle, fontWeight: 700 }}>{a.summary ? fmt(a.summary.bookValue) : '—'}</td>
                    <td style={tdStyle}>{a.summary ? `${a.summary.monthsElapsed}/${a.summary.monthsTotal}` : a.usefulLifeMonths}</td>
                    <td style={tdStyle}>{a.acquiredAt}</td>
                    <td style={tdStyle}>{a.status === 'DISPOSED' ? `Elden çıktı (${a.disposedAt || ''})` : a.summary?.fullyDepreciated ? 'Tam amortisman' : 'Aktif'}</td>
                    <td style={{ ...tdStyle, whiteSpace: 'nowrap' }}>
                      {a.status === 'DISPOSED' ? <button type="button" className="btn btn-secondary btn-sm" onClick={() => restoreFixedAsset(a)}>Aktif Et</button>
                        : <button type="button" className="btn btn-secondary btn-sm" onClick={() => disposeFixedAsset(a)}>Elden Çıkar</button>}
                      <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: '4px' }} onClick={() => deleteFixedAsset(a)}>Sil</button>
                    </td>
                  </tr>
                ))}
                {fixedAssets.length === 0 && <tr><td colSpan={10} style={{ ...tdStyle, textAlign: 'center', color: 'var(--text-muted)', padding: '24px' }}>Henüz sabit kıymet kaydı yok.</td></tr>}
              </tbody>
            </table>
          </div>
          {showFaForm && (
            <div className="modal-overlay" onClick={() => setShowFaForm(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
              <div role="dialog" aria-modal="true" aria-label="Sabit Kıymet Ekle" onClick={e => e.stopPropagation()} style={{ background: 'var(--bg-surface)', borderRadius: '12px', padding: '18px', width: 'min(620px, 95vw)', border: '1px solid var(--border-color)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                  <h3 style={{ margin: 0, fontSize: '16px' }}>Sabit Kıymet Ekle</h3>
                  <button type="button" aria-label="Kapat" onClick={() => setShowFaForm(false)} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}><X size={18} /></button>
                </div>
                <form onSubmit={createFixedAsset} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <label style={{ gridColumn: '1 / -1' }}>Kıymet Adı<input className="form-input" required value={faForm.name} onChange={e => setFaForm({ ...faForm, name: e.target.value })} /></label>
                  <label>Kod<input className="form-input" value={faForm.code} onChange={e => setFaForm({ ...faForm, code: e.target.value })} /></label>
                  <label>Kategori<input className="form-input" value={faForm.category} onChange={e => setFaForm({ ...faForm, category: e.target.value })} /></label>
                  <label>Maliyet (₺)<input type="number" min="0" step="any" className="form-input" required value={faForm.cost} onChange={e => setFaForm({ ...faForm, cost: e.target.value })} /></label>
                  <label>Kalıntı Değer (₺)<input type="number" min="0" step="any" className="form-input" value={faForm.salvageValue} onChange={e => setFaForm({ ...faForm, salvageValue: e.target.value })} /></label>
                  <label>Faydalı Ömür (ay)<input type="number" min="1" max="600" step="1" className="form-input" required value={faForm.usefulLifeMonths} onChange={e => setFaForm({ ...faForm, usefulLifeMonths: e.target.value })} /></label>
                  <label>Edinme Tarihi<input type="date" className="form-input" required value={faForm.acquiredAt} onChange={e => setFaForm({ ...faForm, acquiredAt: e.target.value })} /></label>
                  <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                    <button type="button" className="btn btn-secondary" onClick={() => setShowFaForm(false)}>Vazgeç</button>
                    <button type="submit" className="btn btn-primary" disabled={faSaving}>{faSaving ? 'Kaydediliyor…' : 'Kaydet'}</button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}
      {/* 2026-12-17: DÖNEM KİLİDİ (eklemeli) — kilitli aya fatura/gider yazılamaz (409). */}
      {activeTab === 'donemkilit' && (
        <div style={{ display: 'grid', gap: '14px' }}>
          <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '12px 14px', display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <label style={{ fontSize: '12px', color: 'var(--text-muted)', display: 'grid', gap: '4px' }}>Dönem (YYYY-AA)
              <input type="month" aria-label="Kilitlenecek dönem" value={lockPeriod} onChange={e => setLockPeriod(e.target.value)} style={inputStyle} />
            </label>
            <label style={{ fontSize: '12px', color: 'var(--text-muted)', display: 'grid', gap: '4px', minWidth: '200px' }}>Not (opsiyonel)
              <input type="text" aria-label="Dönem kilidi notu" value={lockNote} onChange={e => setLockNote(e.target.value)} placeholder="ör. Kasım kapanışı" style={inputStyle} />
            </label>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void createPeriodLock()} disabled={lockSaving}>{lockSaving ? 'Kilitleniyor…' : 'Dönemi Kilitle (basit)'}</button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void closePeriod()} disabled={lockSaving} title="Yevmiyeyi değişmez snapshot olarak dondurur ve dönemi kilitler">{lockSaving ? 'Kapatılıyor…' : 'Dönemi Kapat (yevmiye dondur)'}</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRefresh(r => r + 1)}><RefreshCw size={13} /> Yenile</button>
          </div>
          <p role="note" style={{ margin: 0, fontSize: '12px', color: 'var(--text-muted)' }}>
            Kilitli döneme fatura (satış/alış) ve gider kaydı yazılamaz (409 PERIOD_LOCKED). Kilit yalnız o ayı etkiler; kilidi açmak yeniden yazıma izin verir.
          </p>
          <div style={cardStyle}>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
                <th style={thStyle}>Dönem</th><th style={thStyle}>Not</th><th style={thStyle}>Kilitleyen</th><th style={thStyle}>Kilit Tarihi</th><th style={thStyle}>İşlem</th>
              </tr></thead>
              <tbody>
                {periodLocks.map(l => (
                  <tr key={l.id}>
                    <td style={{ ...tdStyle, fontWeight: 700, fontFamily: 'monospace' }}>{l.period}</td>
                    <td style={tdStyle}>{l.note || '—'}</td>
                    <td style={tdStyle}>{l.lockedBy || '—'}</td>
                    <td style={tdStyle}>{String(l.lockedAt || '').slice(0, 16).replace('T', ' ')}</td>
                    <td style={tdStyle}><button type="button" className="btn btn-secondary btn-sm" onClick={() => void deletePeriodLock(l.period)}>Kilidi Aç</button></td>
                  </tr>
                ))}
                {periodLocks.length === 0 && <tr><td colSpan={5} style={{ ...tdStyle, textAlign: 'center', color: 'var(--text-muted)', padding: '24px' }}>Kilitli dönem yok — tüm aylara belge yazılabilir.</td></tr>}
              </tbody>
            </table>
          </div>
          {/* 2026-12-23 (D5): KAPANMIŞ DÖNEMLER — yevmiye snapshot'ları (kalıcı, hash'li). */}
          <div style={cardStyle} data-testid="journal-snapshots-card">
            <div style={{ padding: '8px 12px', fontWeight: 700, fontSize: '12px', background: 'var(--bg-surface-secondary)' }}>
              Kapanmış Dönemler — Kalıcı Yevmiye Snapshot'ları ({journalSnapshots.length})
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead><tr style={{ background: 'var(--bg-surface-secondary)' }}>
                <th style={thStyle}>Dönem</th><th style={thStyle}>Fiş</th><th style={thStyle}>Borç</th><th style={thStyle}>Alacak</th><th style={thStyle}>Denge</th><th style={thStyle}>Hash</th><th style={thStyle}>Kapatan</th><th style={thStyle}>Kapanış</th>
              </tr></thead>
              <tbody>
                {journalSnapshots.map(sn => (
                  <tr key={sn.id}>
                    <td style={{ ...tdStyle, fontWeight: 700, fontFamily: 'monospace' }}>{sn.period}</td>
                    <td style={tdStyle}>{sn.entryCount}</td>
                    <td style={tdStyle}>{fmt(sn.debitTotal)} ₺</td>
                    <td style={tdStyle}>{fmt(sn.creditTotal)} ₺</td>
                    <td style={{ ...tdStyle, color: sn.balanced && sn.hashValid ? 'var(--success-text)' : 'var(--danger-text)', fontWeight: 700 }}>
                      {sn.balanced ? (sn.hashValid ? 'Dengeli ✓' : 'HASH HATASI') : 'Dengesiz'}
                    </td>
                    <td style={{ ...tdStyle, fontFamily: 'monospace', fontSize: '10px' }} title={sn.hash}>{sn.hash.slice(0, 12)}…</td>
                    <td style={tdStyle}>{sn.closedBy || '—'}</td>
                    <td style={tdStyle}>{String(sn.closedAt || '').slice(0, 16).replace('T', ' ')}</td>
                  </tr>
                ))}
                {journalSnapshots.length === 0 && <tr><td colSpan={8} style={{ ...tdStyle, textAlign: 'center', color: 'var(--text-muted)', padding: '24px' }}>Henüz kapatılmış dönem yok. "Dönemi Kapat" ile bir ayın yevmiyesini dondurun.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
        </div>
      </div>

      {/* Yeni hesap modalı */}
      {showAccountForm && (
        <Modal title="Hesap Planına Hesap Ekle" onClose={() => setShowAccountForm(false)}>
          <form onSubmit={createAccount} style={{ display: 'grid', gap: '10px' }}>
            <label>Hesap Kodu<input aria-label="Hesap kodu" required placeholder="ör. 100.02" value={acctForm.code} onChange={e => setAcctForm({ ...acctForm, code: e.target.value })} style={{ ...inputStyle, width: '100%' }} /></label>
            <label>Hesap Adı<input aria-label="Hesap adı" required value={acctForm.name} onChange={e => setAcctForm({ ...acctForm, name: e.target.value })} style={{ ...inputStyle, width: '100%' }} /></label>
            <label>Grup<select aria-label="Hesap grubu" value={acctForm.group} onChange={e => setAcctForm({ ...acctForm, group: e.target.value })} style={{ ...inputStyle, width: '100%' }}>{accountGroups.map(g => <option key={g.id} value={g.id}>{g.label}</option>)}</select></label>
            <label>Normal Bakiye<select aria-label="Normal bakiye" value={acctForm.normalBalance} onChange={e => setAcctForm({ ...acctForm, normalBalance: e.target.value })} style={{ ...inputStyle, width: '100%' }}><option value="DEBIT">Borç</option><option value="CREDIT">Alacak</option></select></label>
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '8px' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setShowAccountForm(false)}>Vazgeç</button>
              <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Kaydediliyor…' : 'Kaydet'}</button>
            </div>
          </form>
        </Modal>
      )}

      {/* Yansıtma şablonu modalı */}
      {editTpl && (
        <Modal title={`Yansıtma Şablonu — ${editTpl.label || SOURCE_LABELS[editTpl.source] || editTpl.source}`} onClose={() => setEditTpl(null)}>
          <form onSubmit={saveTemplate} style={{ display: 'grid', gap: '10px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <label>Borç Hesabı<input aria-label="Borç hesabı" value={editTpl.debit || ''} onChange={e => setEditTpl({ ...editTpl, debit: e.target.value })} style={{ ...inputStyle, width: '100%' }} /></label>
              <label>Alacak Hesabı<input aria-label="Alacak hesabı" value={editTpl.credit || ''} onChange={e => setEditTpl({ ...editTpl, credit: e.target.value })} style={{ ...inputStyle, width: '100%' }} /></label>
              <label>KDV (Borç)<input aria-label="KDV borç hesabı" value={editTpl.vatDebit || ''} onChange={e => setEditTpl({ ...editTpl, vatDebit: e.target.value })} style={{ ...inputStyle, width: '100%' }} /></label>
              <label>KDV (Alacak)<input aria-label="KDV alacak hesabı" value={editTpl.vatCredit || ''} onChange={e => setEditTpl({ ...editTpl, vatCredit: e.target.value })} style={{ ...inputStyle, width: '100%' }} /></label>
            </div>
            <div style={{ fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)' }}>Boş bırakılan alan varsayılanı korur. Örnek hesaplar: {accounts.slice(0, 8).map(a => a.code).join(', ')}…</div>
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '8px' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setEditTpl(null)}>Vazgeç</button>
              <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Kaydediliyor…' : 'Kaydet'}</button>
            </div>
          </form>
        </Modal>
      )}

      {/* Kur farkı dekont modalı */}
      {showFxForm && (
        <Modal title="Kur Farkı Dekontu Oluştur" onClose={() => setShowFxForm(false)}>
          <form onSubmit={createFxNote} style={{ display: 'grid', gap: '10px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <label>Tür<select aria-label="Dekont türü" value={fxForm.type} onChange={e => setFxForm({ ...fxForm, type: e.target.value })} style={{ ...inputStyle, width: '100%' }}><option value="CREDIT">Alacak (tahsilat kapanışı)</option><option value="DEBIT">Borç (ödeme kapanışı)</option></select></label>
              <label>Tarih<input aria-label="Dekont tarihi" type="date" required value={fxForm.date} onChange={e => setFxForm({ ...fxForm, date: e.target.value })} style={{ ...inputStyle, width: '100%' }} /></label>
              <label>Döviz<select aria-label="Döviz cinsi" value={fxForm.currency} onChange={e => setFxForm({ ...fxForm, currency: e.target.value })} style={{ ...inputStyle, width: '100%' }}><option>USD</option><option>EUR</option><option>GBP</option></select></label>
              <label>Döviz Tutarı<input aria-label="Döviz tutarı" type="number" min="0" step="any" required value={fxForm.originalAmount} onChange={e => setFxForm({ ...fxForm, originalAmount: e.target.value })} style={{ ...inputStyle, width: '100%' }} /></label>
              <label>Fatura Kuru<input aria-label="Fatura kuru" type="number" min="0" step="any" required value={fxForm.invoiceRate} onChange={e => setFxForm({ ...fxForm, invoiceRate: e.target.value })} style={{ ...inputStyle, width: '100%' }} /></label>
              <label>Ödeme / Tahsilat Kuru<input aria-label="Ödeme kuru" type="number" min="0" step="any" required value={fxForm.paymentRate} onChange={e => setFxForm({ ...fxForm, paymentRate: e.target.value })} style={{ ...inputStyle, width: '100%' }} /></label>
              <label>Kapatılan Tutar (kısmi)<input aria-label="Kapatılan tutar" type="number" min="0" step="any" placeholder="boşsa tamamı" value={fxForm.settledAmount} onChange={e => setFxForm({ ...fxForm, settledAmount: e.target.value })} style={{ ...inputStyle, width: '100%' }} /></label>
              <label>Açıklama<input aria-label="Açıklama" value={fxForm.description} onChange={e => setFxForm({ ...fxForm, description: e.target.value })} style={{ ...inputStyle, width: '100%' }} /></label>
            </div>
            {Number(fxForm.originalAmount) > 0 && Number(fxForm.invoiceRate) > 0 && Number(fxForm.paymentRate) > 0 && (() => {
              const settled = fxForm.settledAmount !== '' ? Math.min(Number(fxForm.settledAmount), Number(fxForm.originalAmount)) : Number(fxForm.originalAmount);
              const diff = Math.round((settled * (Number(fxForm.paymentRate) - Number(fxForm.invoiceRate))) * 100) / 100;
              return <div style={{ padding: '8px 12px', borderRadius: '8px', background: 'var(--bg-surface-secondary)', fontSize: 'var(--fs-sm, 12px)' }}>Kur farkı: <b>{fmt(diff)} ₺</b> ({diff > 0 ? 'tahsilatta kazanç / ödemede zarar' : diff < 0 ? 'tahsilatta zarar / ödemede kazanç' : 'fark yok'})</div>;
            })()}
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '8px' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setShowFxForm(false)}>Vazgeç</button>
              <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Kaydediliyor…' : 'Dekontu Oluştur'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
};

// ─── Küçük yardımcı bileşenler ──────────────────────────────────────────────

const Kpi: React.FC<{ label: string; value: string; tone?: 'success' | 'danger' }> = ({ label, value, tone }) => (
  <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md, 8px)', padding: '12px 14px' }}>
    <div style={{ fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)', marginBottom: '4px' }}>{label}</div>
    <div style={{ fontSize: 'var(--fs-lg, 18px)', fontWeight: 800, color: tone === 'success' ? 'var(--success-text)' : tone === 'danger' ? 'var(--danger-text)' : 'var(--text-main)' }}>{value}</div>
  </div>
);

const Line: React.FC<{ label: string; value: number; bold?: boolean }> = ({ label, value, bold }) => (
  <tr style={bold ? { background: 'var(--bg-surface-secondary)' } : undefined}>
    <td style={tdStyle} colSpan={2}>{bold ? <b>{label}</b> : label}</td>
    <td style={{ ...numStyle, fontWeight: bold ? 800 : 400, color: value < 0 ? 'var(--danger-text)' : 'inherit' }}>{fmt(value)}</td>
  </tr>
);

const Section: React.FC<{ label: string; total: number }> = ({ label, total }) => (
  <tr style={{ background: 'var(--bg-surface-secondary)' }}>
    <td style={{ ...tdStyle, fontWeight: 700 }}>{label}</td>
    <td style={{ ...numStyle, fontWeight: 700 }}>{fmt(total)}</td>
  </tr>
);

const Row: React.FC<{ label: string; value: number }> = ({ label, value }) => (
  <tr><td style={{ ...tdStyle, paddingLeft: '26px', color: 'var(--text-muted)' }}>{label}</td><td style={numStyle}>{fmt(value)}</td></tr>
);

const Modal: React.FC<{ title: string; onClose: () => void; children: React.ReactNode }> = ({ title, onClose, children }) => (
  <div className="modal-overlay" onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
    <div role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()} style={{ background: 'var(--bg-surface)', borderRadius: '12px', padding: '18px', width: 'min(560px, 94vw)', maxHeight: '90vh', overflowY: 'auto', border: '1px solid var(--border-color)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
        <h3 style={{ margin: 0, fontSize: 'var(--fs-lg, 16px)' }}>{title}</h3>
        <button type="button" aria-label="Kapat" onClick={onClose} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }}><X size={18} /></button>
      </div>
      {children}
    </div>
  </div>
);
