import React, { useState, useEffect } from 'react';
import { Modal } from '../../common/Modal';
import type { CurrentTransaction, Customer } from '../../../types';
import { customerVoucherLabels, isCustomerVoucherType } from '../../../types/customerVoucher';
import { financeCurrencyLabel, formatFinanceAmount } from '../../../utils/financeCurrency';
import { api } from '../../../services/api';

import { useApp } from '../../../context/AppContext';
import { Printer, RefreshCw, Download } from 'lucide-react';
import { BalanceClosingPanel } from './BalanceClosingPanel';

interface CustomerStatementModalProps {
  isOpen: boolean;
  onClose: () => void;
  customer: Customer | null;
}

export const CustomerStatementModal: React.FC<CustomerStatementModalProps> = ({ isOpen, onClose, customer }) => {
  const { openPrintModal } = useApp();
  const [statement, setStatement] = useState<CurrentTransaction[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<'statement' | 'closing'>('statement');

  useEffect(() => {
    if (isOpen && customer) {
      loadStatement(customer.id);
    }
  }, [isOpen, customer]);

  const loadStatement = async (id: string) => {
    setLoading(true);
    try {
      const res = await api.getCustomerStatement(id);
      if (res.success) {
        setStatement(res.statement);
        setSummary(res.summary);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  if (!customer) return null;
  const currency = financeCurrencyLabel(customer.currency);
  const balance = summary?.currentBalance ?? customer.balance;

  const handlePrint = () => {
    openPrintModal('STATEMENT', `${customer.title} - Cari Ekstre`, {
      customer,
      statement,
      summary,
    });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={`Cari Hesap Ekstresi: ${customer.title} (${customer.code})`}
      size="full"
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Kapat
          </button>
          <button type="button" className="btn btn-primary" onClick={handlePrint}>
            <Printer size={14} />
            <span>Yazdır / PDF Önizle</span>
          </button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
        <nav aria-label="Cari ekstre sekmeleri" style={{ display: 'flex', gap: '8px' }}>
          <button type="button" className={`btn btn-sm ${tab === 'statement' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={tab === 'statement'} onClick={() => setTab('statement')}>Ekstre</button>
          <button type="button" className={`btn btn-sm ${tab === 'closing' ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={tab === 'closing'} onClick={() => setTab('closing')}>Bakiye Kapama</button>
        </nav>
        {tab === 'statement' && <>
        {summary?.balancesByCurrency?.length > 0 && <div role="status">{summary.balancesByCurrency.map((row:any)=><span key={row.currency} style={{marginRight:20}}>{formatFinanceAmount(row.balance,row.currency)}</span>)}</div>}
        {/* Customer Mini Info Bar */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '12px', background: 'var(--bg-surface-secondary)', padding: '14px 16px', borderRadius: '8px', border: '1px solid var(--border-color)' }}>
          <div>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Cari Ünvan:</div>
            <div style={{ fontSize: '13px', fontWeight: 700 }}>{customer.title}</div>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Tel: {customer.phone}</div>
          </div>
          <div>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Toplam Borç (Bizim Alacağımız):</div>
            <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--info-text)' }}>
              {formatFinanceAmount(summary?.totalDebit ?? customer.totalDebit ?? 0, customer.currency)}
            </div>
          </div>
          <div>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Toplam Alacak (Ödemeler/Alış):</div>
            <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--success-text)' }}>
              {formatFinanceAmount(summary?.totalCredit ?? customer.totalCredit ?? 0, customer.currency)}
            </div>
          </div>
          <div>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Net Güncel Bakiye:</div>
            <div style={{ fontSize: '16px', fontWeight: 800, color: balance > 0 ? 'var(--danger-text)' : 'var(--success-text)' }}>
              {formatFinanceAmount(balance, customer.currency)} {balance > 0 ? '(Müşteri Borçlu)' : balance < 0 ? '(Borcumuz Var)' : ''}
            </div>
          </div>
        </div>

        {/* Statement Table */}
        <div style={{ border: '1px solid var(--border-color)', borderRadius: '8px', overflow: 'hidden' }}>
          <table className="datagrid-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>Tarih</th>
                <th>Belge No</th>
                <th>İşlem Türü</th>
                <th>Açıklama</th>
                <th style={{ textAlign: 'right' }}>Borç ({currency})</th>
                <th style={{ textAlign: 'right' }}>Alacak ({currency})</th>
                <th style={{ textAlign: 'right' }}>Kümülatif Bakiye ({currency})</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '30px' }}>
                    <RefreshCw size={20} className="animate-spin" /> Ekstre hesaplanıyor...
                  </td>
                </tr>
              ) : statement.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: '30px', color: 'var(--text-muted)' }}>
                    Bu cari hesaba ait hareket kaydı bulunamadı.
                  </td>
                </tr>
              ) : (
                statement.map(row => (
                  <tr key={row.id}>
                    <td>{row.date}</td>
                    <td style={{ fontWeight: 600, color: 'var(--primary)' }}>{row.documentNo}</td>
                    <td>{isCustomerVoucherType(row.documentType) ? customerVoucherLabels[row.documentType] : row.documentType}</td>
                    <td>{row.description}</td>
                    <td style={{ textAlign: 'right', fontWeight: 600, color: row.debit > 0 ? 'var(--info-text)' : 'inherit' }}>
                      {row.debit > 0 ? formatFinanceAmount(row.debit,row.currency || customer.currency) : '-'}
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 600, color: row.credit > 0 ? 'var(--success-text)' : 'inherit' }}>
                      {row.credit > 0 ? formatFinanceAmount(row.credit,row.currency || customer.currency) : '-'}
                    </td>
                    <td style={{ textAlign: 'right', fontWeight: 700 }}>
                      {formatFinanceAmount(row.runningBalance ?? row.balance, row.currency || customer.currency)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        </>}
        {tab === 'closing' && <BalanceClosingPanel key={`${customer.tenantId || 't'}:${customer.id}`} customer={customer} />}
      </div>
    </Modal>
  );
};
