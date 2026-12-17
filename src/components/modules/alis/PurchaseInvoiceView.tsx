import React, { useState, useEffect } from 'react';
import { DataGrid } from '../../common/DataGrid';
import type { Column } from '../../common/DataGrid';
import type { Invoice } from '../../../types';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';
import { useAuth } from '../../../context/AuthContext';
import { useToast } from '../../../context/ToastContext';
import { allowsElectronicService } from '../../../data/serviceAccess';
import { NewInvoiceModal } from '../satis/NewInvoiceModal';
import { OfficialEInvoiceViewerModal } from '../edonusum/OfficialEInvoiceViewerModal';
import { InvoiceImportModal } from '../edonusum/ElectronicDocumentRegistryView';
import {
  Plus,
  Printer,
  Trash2,
  Eye,
  ShoppingBag,
  Copy,
  RotateCcw,
  CheckCircle2,
  DownloadCloud,
  FileDown,
} from 'lucide-react';

export const PurchaseInvoiceView: React.FC = () => {
  const {
    isNewInvoiceModalOpen,
    setIsNewInvoiceModalOpen,
    newInvoiceType,
    setNewInvoiceType,
    refreshKey,
    triggerRefresh,
    openPrintModal,
  } = useApp();
  const { showToast } = useToast();
  const { user, canAccessModule } = useAuth();
  const canImportIncoming = canAccessModule('edonusum') && allowsElectronicService(user?.serviceModuleIds, 'EFATURA');

  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);

  // Official Viewer Modal
  const [viewingInvoice, setViewingInvoice] = useState<Invoice | null>(null);
  const [isViewerModalOpen, setIsViewerModalOpen] = useState(false);

  const [isIncomingModalOpen, setIsIncomingModalOpen] = useState(false);

  useEffect(() => {
    loadInvoices();
  }, [refreshKey]);

  const loadInvoices = async () => {
    setLoading(true);
    try {
      const res = await api.getInvoices({ type: 'PURCHASE' });
      if (res.success) {
        setInvoices(res.invoices);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handlePrint = (inv: Invoice) => {
    if (inv.invoiceDesignId && !inv.eInvoiceUUID && (!inv.eInvoiceStatus || inv.eInvoiceStatus === 'DRAFT')) {
      openPrintModal('A4_INVOICE', `Alış Faturası - ${inv.invoiceNo}`, inv);
      return;
    }
    setViewingInvoice(inv);
    setIsViewerModalOpen(true);
  };

  /**
   * 2026-10-12: TASLAK PDF (giden alış taslağı) + GELEN havuz belgesi PDF'i.
   * Sunucudan yazdırılabilir HTML alınır, yeni sekmede açılır.
   */
  const handleDraftPdf = async (inv: Invoice) => {
    try {
      const token = localStorage.getItem('isbey_token');
      const res = await fetch(`/api/v1/draft-pdfs/outgoing/${encodeURIComponent(inv.id)}/html`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({ message: 'Taslak PDF alınamadı.' }));
        throw new Error(body.message || 'Taslak PDF alınamadı.');
      }
      const win = window.open('', '_blank');
      if (!win) {
        showToast('Yeni sekme engellendi. Tarayıcı açılır pencere izni verin.', 'warning');
        return;
      }
      win.document.write(await res.text());
      win.document.close();
    } catch (err: any) {
      showToast(err.message || 'Taslak PDF alınamadı.', 'error');
    }
  };

  /**
   * 2026-10-12: GELEN + GİDEN taslak raporu (alış ekranından iki yönlü).
   */
  const handleDraftReport = async () => {
    try {
      const token = localStorage.getItem('isbey_token');
      const res = await fetch('/api/v1/draft-pdfs/report?kind=ALL', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const body = await res.json();
      if (!res.ok || !body.success) throw new Error(body.message || 'Rapor alınamadı.');
      const row = (r: any, i: number) => `
        <tr>
          <td style="padding:6px 8px;border:1px solid #ddd;text-align:center;">${i + 1}</td>
          <td style="padding:6px 8px;border:1px solid #ddd;">${r.documentNo}</td>
          <td style="padding:6px 8px;border:1px solid #ddd;">${r.date}</td>
          <td style="padding:6px 8px;border:1px solid #ddd;">${r.counterparty}</td>
          <td style="padding:6px 8px;border:1px solid #ddd;text-align:right;">${Number(r.grandTotal || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ${r.currency}</td>
          <td style="padding:6px 8px;border:1px solid #ddd;">${r.status}</td>
        </tr>`;
      const win = window.open('', '_blank');
      if (!win) {
        showToast('Yeni sekme engellendi. Tarayıcı açılır pencere izni verin.', 'warning');
        return;
      }
      win.document.write(`
      <html><head><meta charset="utf-8"><title>Taslak Faturalar Raporu (Gelen + Giden)</title></head>
      <body style="font-family:Arial,sans-serif;max-width:900px;margin:0 auto;padding:24px;">
        <div style="background:#fef3c7;border:2px dashed #d97706;text-align:center;font-weight:800;padding:8px;margin-bottom:16px;">TASLAK RAPORU — MALİ DEĞERİ YOKTUR</div>
        <h2>Giden Taslaklar (${body.report?.totals?.outgoingCount || 0} belge — ${Number(body.report?.totals?.outgoingTotal || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺)</h2>
        <table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:20px;">
          <thead><tr style="background:#f3f4f6;">
            <th style="padding:6px 8px;border:1px solid #ddd;">#</th>
            <th style="padding:6px 8px;border:1px solid #ddd;">Belge No</th>
            <th style="padding:6px 8px;border:1px solid #ddd;">Tarih</th>
            <th style="padding:6px 8px;border:1px solid #ddd;">Karşı Taraf</th>
            <th style="padding:6px 8px;border:1px solid #ddd;">Toplam</th>
            <th style="padding:6px 8px;border:1px solid #ddd;">Durum</th>
          </tr></thead>
          <tbody>${(body.report?.outgoing || []).map(row).join('') || '<tr><td colspan="6" style="padding:8px;border:1px solid #ddd;text-align:center;">Taslak yok</td></tr>'}</tbody>
        </table>
        <h2>Gelen Taslaklar (${body.report?.totals?.incomingCount || 0} belge — ${Number(body.report?.totals?.incomingTotal || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺)</h2>
        <table style="width:100%;border-collapse:collapse;font-size:12px;">
          <thead><tr style="background:#f3f4f6;">
            <th style="padding:6px 8px;border:1px solid #ddd;">#</th>
            <th style="padding:6px 8px;border:1px solid #ddd;">Belge No</th>
            <th style="padding:6px 8px;border:1px solid #ddd;">Tarih</th>
            <th style="padding:6px 8px;border:1px solid #ddd;">Karşı Taraf</th>
            <th style="padding:6px 8px;border:1px solid #ddd;">Toplam</th>
            <th style="padding:6px 8px;border:1px solid #ddd;">Durum</th>
          </tr></thead>
          <tbody>${(body.report?.incoming || []).map(row).join('') || '<tr><td colspan="6" style="padding:8px;border:1px solid #ddd;text-align:center;">Taslak yok</td></tr>'}</tbody>
        </table>
      </body></html>`);
      win.document.close();
    } catch (err: any) {
      showToast(err.message || 'Rapor alınamadı.', 'error');
    }
  };

  const handleDelete = async (inv: Invoice) => {
    if (!window.confirm(`${inv.invoiceNo} nolu alış faturasını iptal etmek istediğinize emin misiniz?`)) {
      return;
    }
    try {
      const res = await api.deleteInvoice(inv.id);
      if (res.success) {
        showToast(res.message, 'success');
        triggerRefresh();
      }
    } catch (err: any) {
      showToast(err.message || 'Fatura iptal edilemedi.', 'error');
    }
  };

  const handleDuplicate = async (inv: Invoice) => {
    try {
      const res = await api.duplicateInvoice(inv.id);
      if (res.success) {
        showToast(res.message, 'success');
        triggerRefresh();
      }
    } catch (err: any) {
      showToast(err.message || 'Fatura kopyalanamadı.', 'error');
    }
  };

  const handleConvertReturn = async (inv: Invoice) => {
    if (!window.confirm(`${inv.invoiceNo} nolu alış faturası için İade Çıkış Faturası oluşturulsun mu?`)) return;
    try {
      const res = await api.convertInvoiceToReturn(inv.id);
      if (res.success) {
        showToast(res.message, 'success');
        triggerRefresh();
      }
    } catch (err: any) {
      showToast(err.message || 'İade faturası oluşturulamadı.', 'error');
    }
  };

  const handleOpenViewer = (inv: Invoice) => {
    setViewingInvoice(inv);
    setIsViewerModalOpen(true);
  };

  const columns: Column<Invoice>[] = [
    {
      key: 'invoiceNo',
      title: 'Fatura No',
      width: '130px',
      render: inv => (
        <div>
          <span style={{ fontWeight: 700, color: 'var(--primary)' }}>{inv.invoiceNo}</span>
          {inv.invoiceCategory === 'IADE' && (
            <span className="badge badge-danger" style={{ marginLeft: '4px' }}>
              İADE
            </span>
          )}
        </div>
      ),
    },
    {
      key: 'date',
      title: 'Tarih',
      width: '100px',
    },
    {
      key: 'customerTitle',
      title: 'Tedarikçi Firma',
      render: inv => (
        <div>
          <div style={{ fontWeight: 600 }}>{inv.customerTitle}</div>
          <div style={{ fontSize: 'var(--fs-xs, 11px)', color: 'var(--text-muted)' }}>
            {inv.customerCode} {inv.recipientTaxNumber ? `| VKN: ${inv.recipientTaxNumber}` : ''}
          </div>
        </div>
      ),
    },
    {
      key: 'itemsCount',
      title: 'Kalem',
      numeric: true,
      width: '70px',
      render: inv => <span>{inv.items?.length || 0} Adet</span>,
    },
    {
      key: 'subTotal',
      title: 'Ara Toplam (Net)',
      numeric: true,
      width: '120px',
      render: inv => <span>{(inv.subTotal || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺</span>,
    },
    {
      key: 'totalVat',
      title: 'KDV',
      numeric: true,
      width: '100px',
      render: inv => <span>{(inv.totalVat || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺</span>,
    },
    {
      key: 'grandTotal',
      title: 'Genel Toplam',
      numeric: true,
      width: '140px',
      render: inv => (
        <span style={{ fontWeight: 700, color: 'var(--danger)', fontSize: 'var(--fs-md, 14px)' }}>
          {(inv.grandTotal || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺
        </span>
      ),
    },
    {
      key: 'paymentStatus',
      title: 'Ödeme Durumu',
      width: '120px',
      render: inv => (
        <span className={`badge ${inv.paymentStatus === 'PAID' ? 'badge-success' : 'badge-danger'}`}>
          {inv.paymentStatus === 'PAID' ? 'Ödendi' : 'Borçlu / Açık'}
        </span>
      ),
    },
    {
      key: 'actions',
      title: 'İşlemler',
      sortable: false,
      width: '180px',
      render: inv => (
        <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }} onClick={e => e.stopPropagation()}>
          <button
            className="btn btn-secondary btn-sm"
            title="GİB Görselini İncele"
            style={{ color: 'var(--info)', padding: '4px 6px' }}
            onClick={() => handleOpenViewer(inv)}
          >
            <Eye size={14} />
          </button>
          <button
            className="btn btn-secondary btn-sm"
            title="Faturayı Çoğalt"
            style={{ padding: '4px 6px' }}
            onClick={() => handleDuplicate(inv)}
          >
            <Copy size={13} />
          </button>
          <button
            className="btn btn-secondary btn-sm"
            title="İade Çıkış Faturası Oluştur"
            style={{ color: 'var(--warning)', padding: '4px 6px' }}
            onClick={() => handleConvertReturn(inv)}
          >
            <RotateCcw size={13} />
          </button>
          <button
            className="btn btn-secondary btn-sm"
            title="A4 Yazdır"
            style={{ padding: '4px 6px' }}
            onClick={() => handlePrint(inv)}
          >
            <Printer size={13} />
          </button>
          {/* 2026-10-12: TASLAK PDF (TASLAK damgalı). */}
          <button
            className="btn btn-secondary btn-sm"
            title="Taslak PDF (TASLAK damgalı önizleme)"
            style={{ padding: '4px 6px' }}
            onClick={() => handleDraftPdf(inv)}
          >
            <FileDown size={13} color="var(--warning-text)" />
          </button>
          <button
            className="btn btn-secondary btn-sm"
            title="İptal Et"
            style={{ padding: '4px 6px' }}
            onClick={() => handleDelete(inv)}
          >
            <Trash2 size={13} color="var(--danger)" />
          </button>
        </div>
      ),
    },
  ];

  return (
    <div className="view-content-container">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
        <div>
          <h2 style={{ fontSize: 'var(--fs-lg, 16px)', fontWeight: 700 }}>Alış Faturaları ve Mal Girişleri</h2>
          <p style={{ fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)' }}>Tedarikçi faturaları ve stok giriş kayıtları</p>
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          {/* 2026-10-12: GELEN + GİDEN taslak raporu. */}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={handleDraftReport}
            title="Gelen + giden taslakların özet raporu (TASLAK damgalı)"
          >
            <FileDown size={14} />
            <span>Taslak Raporu</span>
          </button>
          {canImportIncoming && <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setIsIncomingModalOpen(true)}
            style={{ display: 'flex', alignItems: 'center', gap: '6px' }}
          >
            <DownloadCloud size={16} color="var(--info)" />
            <span>Gelen e-Faturalardan Aktar</span>
          </button>}

          <button
            className="btn btn-primary"
            onClick={() => {
              setNewInvoiceType('PURCHASE');
              setIsNewInvoiceModalOpen(true);
            }}
          >
            <Plus size={16} />
            <span>Yeni Alış Faturası Girişi</span>
          </button>
        </div>
      </div>

      <DataGrid
        columns={columns}
        data={invoices}
        searchPlaceholder="Alış fatura no veya tedarikçi adı ile ara..."
        onRowClick={inv => handleOpenViewer(inv)}
        showTotals={true}
        totalColumns={['subTotal', 'totalVat', 'grandTotal']}
      />

      <NewInvoiceModal
        isOpen={isNewInvoiceModalOpen}
        onClose={() => setIsNewInvoiceModalOpen(false)}
        invoiceType="PURCHASE"
      />

      <OfficialEInvoiceViewerModal
        isOpen={isViewerModalOpen}
        onClose={() => setIsViewerModalOpen(false)}
        invoice={viewingInvoice}
      />

      {canImportIncoming && isIncomingModalOpen && <InvoiceImportModal section="incoming-invoice" onClose={() => setIsIncomingModalOpen(false)} />}
    </div>
  );
};
