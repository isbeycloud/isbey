import { defaultWarehouseId } from '../../../utils/defaultWarehouse';
import React, { useState, useEffect } from 'react';
import { DataGrid } from '../../common/DataGrid';
import type { Column } from '../../common/DataGrid';
import type { Quote, Order, Warehouse } from '../../../types';
import { api } from '../../../services/api';
import { useApp } from '../../../context/AppContext';
import { useWorkspacePreference } from '../../../hooks/useWorkspacePreference';
import { useToast } from '../../../context/ToastContext';
import { useAuth } from '../../../context/AuthContext';
import { QuoteModal } from './QuoteModal';
import { OrderFulfillmentModal } from './OrderFulfillmentModal';
import { ReplenishmentPanel } from './ReplenishmentPanel';
import { Plus, FileText, ArrowRight, Printer, CheckCircle2, ShoppingCart, Truck, PackageSearch } from 'lucide-react';

const QUOTE_STATUS_LABELS: Record<string, { label: string; badge: string }> = {
  DRAFT: { label: 'Taslak', badge: 'badge-secondary' },
  SENT: { label: 'Gönderildi', badge: 'badge-info' },
  WAITING_APPROVAL: { label: 'Onay Bekleniyor', badge: 'badge-warning' },
  ACCEPTED: { label: 'Kabul Edildi', badge: 'badge-success' },
  REJECTED: { label: 'Reddedildi', badge: 'badge-danger' },
  EXPIRED: { label: 'Süresi Doldu', badge: 'badge-danger' },
  CONVERTED: { label: 'Dönüştürüldü', badge: 'badge-success' },
  CANCELLED: { label: 'İptal', badge: 'badge-danger' },
};

const ORDER_STATUS_LABELS: Record<string, { label: string; badge: string }> = {
  PENDING: { label: 'Onay Bekliyor', badge: 'badge-warning' },
  CONFIRMED: { label: 'Onaylandı', badge: 'badge-info' },
  PREPARING: { label: 'Hazırlanıyor', badge: 'badge-warning' },
  PARTIALLY_SHIPPED: { label: 'Kısmi Sevk', badge: 'badge-warning' },
  SHIPPED: { label: 'Sevk Edildi', badge: 'badge-success' },
  COMPLETED: { label: 'Tamamlandı', badge: 'badge-success' },
  CANCELLED: { label: 'İptal', badge: 'badge-danger' },
};

export const QuotesOrdersView: React.FC = () => {
  const { isNewQuoteModalOpen, setIsNewQuoteModalOpen, refreshKey, triggerRefresh, openPrintModal } = useApp();
  const { showToast } = useToast();
  const { user, activeTenant, canAccessModule } = useAuth();
  const canApprove = user?.role === 'SUPER_ADMIN' || user?.permissionCodes?.some(code => ['*', 'quotes.*', 'quotes.update'].includes(code));
  const canCreate = user?.role === 'SUPER_ADMIN' || user?.permissionCodes?.some(code => ['*', 'quotes.*', 'quotes.create'].includes(code));
  const canShip = canAccessModule('irsaliye') && (user?.role === 'SUPER_ADMIN' || user?.permissionCodes?.some(code => ['*', 'waybills.*', 'waybills.create'].includes(code)));
  const canCreateInvoice = user?.role === 'SUPER_ADMIN' || user?.permissionCodes?.some(code => ['*', 'invoices.*', 'invoices.create'].includes(code));
  const canViewWaybills = canAccessModule('irsaliye') && (user?.role === 'SUPER_ADMIN' || user?.permissionCodes?.some(code => ['*', 'waybills.*', 'waybills.view'].includes(code)));
  const canInvoice = (purchase: boolean) => !!canCreateInvoice && canAccessModule(purchase ? 'alis' : 'satis');

  const [activeSubTab, setActiveSubTab] = useWorkspacePreference('quotes-orders', ['QUOTES', 'ORDERS'], 'QUOTES');
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [converting, setConverting] = useState<string | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<{ order: Order; tenantId?: string }>();
  const [orderEntry, setOrderEntry] = useState<{ warehouseId: string; tenantId?: string }>();
  // 2026-10-17: Dönüştürme (teklif→fatura, sipariş→irsaliye) artık DEPO ister.
  // Seçici yoktu; sunucu eski hâlde `warehouses[0]` (başka firmanın deposu
  // olabilir) ya da canlıda VAR OLMAYAN `'wh-1'` kimliğine yazıyordu.
  // Liste yalnız SEÇİLİ FIRMANIN depolarını içerir (sunucu tenant'a göre süzer).
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [warehouseId, setWarehouseId] = useState('');
  const [isReplenishmentOpen, setIsReplenishmentOpen] = useState(false);

  useEffect(() => {
    loadData();
  }, [activeSubTab, refreshKey]);

  useEffect(() => {
    api
      .getProductMeta()
      .then(res => {
        if (res.success) {
          setWarehouses(res.warehouses || []);
          setWarehouseId(defaultWarehouseId(res.warehouses || []));
        }
      })
      .catch(() => setWarehouses([]));
  }, [refreshKey]);

  /** Depo seçilmemişse işlemi başlatmaz; kullanıcıya nedenini söyler. */
  const requireWarehouse = (): string | null => {
    if (!warehouseId) {
      showToast(
        warehouses.length === 0
          ? 'Bu firma için tanımlı depo yok. İşlem için önce bir depo tanımlayın.'
          : 'İşlem için önce bir depo seçiniz.',
        'warning'
      );
      return null;
    }
    return warehouseId;
  };

  const loadData = async () => {
    setLoading(true);
    try {
      if (activeSubTab === 'QUOTES') {
        const res = await api.getQuotes();
        if (res.success) setQuotes(res.quotes);
      } else {
        const res = await api.getOrders();
        if (res.success) setOrders(res.orders);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleConvertToOrder = async (quote: Quote) => {
    if (converting) return;
    const whId = requireWarehouse();
    if (!whId) return;
    setConverting(quote.id);
    try {
      const deliveryDate = new Date(Date.now() + 7 * 86400000).toISOString().split('T')[0];
      const res = await api.convertQuoteToOrder(quote.id, { deliveryDate, warehouseId: whId });
      if (res.success) {
        showToast(res.message || 'Teklif başarıyla siparişe dönüştürüldü!', 'success');
        setActiveSubTab('ORDERS');
        triggerRefresh();
      }
    } catch (err: any) {
      showToast(err.message || 'Siparişe dönüştürülemedi.', 'error');
    } finally {
      setConverting(null);
    }
  };

  const handleConvertToInvoice = async (quote: Quote) => {
    if (converting) return;
    const whId = requireWarehouse();
    if (!whId) return;
    setConverting(quote.id);
    try {
      const res = await api.convertQuoteToInvoice(quote.id, { warehouseId: whId });
      if (res.success) {
        showToast(res.message || 'Teklif başarıyla faturaya dönüştürüldü!', 'success');
        triggerRefresh();
      }
    } catch (err: any) {
      showToast(err.message || 'Faturaya dönüştürülemedi.', 'error');
    } finally {
      setConverting(null);
    }
  };

  const approveOrder = async (order: Order) => {
    if (converting) return;
    setConverting(order.id);
    try {
      await api.approveOrder(order.id);
      showToast('Sipariş onaylandı.', 'success');
      triggerRefresh();
    } catch (err: any) {
      showToast(err.message || 'Sipariş onaylanamadı.', 'error');
    } finally {
      setConverting(null);
    }
  };

  const approveOrShip = async (quote: Quote, ship: boolean) => {
    if (converting) return;
    const warehouse = ship ? requireWarehouse() : null;
    if (ship && !warehouse) return;
    setConverting(quote.id);
    try {
      if (warehouse) {
        const result = await api.shipQuote(quote.id, warehouse);
        showToast(`${result.waybill.waybillNo} numaralı irsaliye oluşturuldu.`, 'success');
      } else {
        await api.updateQuoteStatus(quote.id, 'ACCEPTED');
        showToast('Teklif onaylandı.', 'success');
      }
      triggerRefresh();
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Teklif işlemi tamamlanamadı.', 'error');
    } finally {
      setConverting(null);
    }
  };

  const quoteColumns: Column<Quote>[] = [
    {
      key: 'quoteNo',
      title: 'Teklif No',
      width: '130px',
      render: q => <span style={{ fontWeight: 700, color: 'var(--primary)' }}>{q.quoteNo}</span>,
    },
    { key: 'date', title: 'Tarih', width: '100px' },
    {
      key: 'validUntil',
      title: 'Geçerlilik',
      width: '100px',
      render: q => {
        const expired = new Date(q.validUntil) < new Date();
        return <span style={{ color: expired ? 'var(--danger-text)' : 'var(--text-muted)' }}>{q.validUntil}</span>;
      },
    },
    {
      key: 'customerTitle',
      title: 'Muhatap Cari',
      render: q => (
        <div>
          <div style={{ fontWeight: 600 }}>{q.customerTitle}</div>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{q.notes || '-'}</div>
        </div>
      ),
    },
    {
      key: 'grandTotal',
      title: 'Genel Toplam',
      numeric: true,
      width: '130px',
      render: q => (
        <span style={{ fontWeight: 800, color: 'var(--text-main)', fontSize: '13px' }}>
          {q.grandTotal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺
        </span>
      ),
    },
    {
      key: 'status',
      title: 'Durum',
      width: '130px',
      render: q => {
        const s = QUOTE_STATUS_LABELS[q.status] || { label: q.status, badge: 'badge-secondary' };
        return <span className={`badge ${s.badge}`}>{s.label}</span>;
      },
    },
    {
      key: 'actions',
      title: 'İşlemler',
      sortable: false,
      width: '220px',
      render: q => (
        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }} onClick={e => e.stopPropagation()}>
          <button className="btn btn-secondary btn-sm" title="Yazdır / PDF" onClick={() => openPrintModal('QUOTE', `Teklif - ${q.quoteNo}`, q)}>
            <Printer size={13} />
          </button>
          {/* 2026-12-21: PROFORMA çıktısı — aynı teklif verisinden, "mali değeri yoktur"
              bantlı proforma düzeni; muhasebe/stok/cari hareketi DOĞURMAZ. */}
          <button className="btn btn-secondary btn-sm" title="Proforma Yazdır / PDF" onClick={() => openPrintModal('PROFORMA', `Proforma - ${q.quoteNo}`, q)}>
            <FileText size={13} />
          </button>
          {canApprove && ['DRAFT', 'SENT', 'WAITING_APPROVAL'].includes(q.status) && <button type="button" className="btn btn-secondary btn-sm"
            disabled={!!converting} onClick={() => void approveOrShip(q, false)}>Onayla</button>}
          {canShip && q.status === 'ACCEPTED' && <button type="button" className="btn btn-primary btn-sm" title="İrsaliye Oluştur"
            disabled={!!converting} onClick={() => void approveOrShip(q, true)}><Truck size={13} /> Sevk Et</button>}
          {!['CONVERTED', 'CANCELLED', 'REJECTED', 'EXPIRED'].includes(q.status) && (
            <>
              {canApprove && <button
                className="btn btn-warning btn-sm"
                title="Siparişe Dönüştür"
                disabled={converting === q.id}
                onClick={() => handleConvertToOrder(q)}
                // 2026-09-13 (tasarım sadeleştirmesi): dekoratif gradyan yerine düz uyarı token'ı.
                style={{ background: 'var(--warning)', color: 'var(--text-on-primary)', border: 'none' }}
              >
                <ShoppingCart size={13} />
                <span>Siparişe</span>
              </button>}
              {canInvoice(q.type === 'PURCHASE_QUOTE') && <button
                className="btn btn-success btn-sm"
                title="Faturaya Dönüştür"
                disabled={converting === q.id}
                onClick={() => handleConvertToInvoice(q)}
              >
                <ArrowRight size={13} />
                <span>Faturala</span>
              </button>}
            </>
          )}
          {q.status === 'CONVERTED' && (
            <span style={{ fontSize: '11px', color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '2px' }}>
              <CheckCircle2 size={12} color="#10b981" /> {q.convertedWaybillNo || q.convertedInvoiceNo || q.convertedOrderNo || 'Dönüştürüldü'}
            </span>
          )}
        </div>
      ),
    },
  ];

  const orderColumns: Column<Order>[] = [
    {
      key: 'orderNo',
      title: 'Sipariş No',
      width: '130px',
      render: o => <span style={{ fontWeight: 700, color: 'var(--primary)' }}>{o.orderNo}</span>,
    },
    { key: 'date', title: 'Sipariş Tarihi', width: '110px' },
    {
      key: 'deliveryDate',
      title: 'Teslim Tarihi',
      width: '110px',
      render: o => {
        const overdue = new Date(o.deliveryDate) < new Date() && o.status !== 'COMPLETED';
        return <span style={{ color: overdue ? 'var(--danger-text)' : 'inherit' }}>{o.deliveryDate}</span>;
      },
    },
    {
      key: 'customerTitle',
      title: 'Müşteri / Cari',
      render: o => (
        <div>
          <div style={{ fontWeight: 600 }}>{o.customerTitle}</div>
          {o.sourceQuoteNo && <div style={{ fontSize: '11px', color: 'var(--primary)' }}>← {o.sourceQuoteNo}</div>}
        </div>
      ),
    },
    {
      key: 'grandTotal',
      title: 'Tutar',
      numeric: true,
      width: '130px',
      render: o => <span style={{ fontWeight: 800 }}>{o.grandTotal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺</span>,
    },
    {
      key: 'status',
      title: 'Durum / İlerleme',
      width: '160px',
      render: o => {
        const s = ORDER_STATUS_LABELS[o.status] || { label: o.status, badge: 'badge-secondary' };
        return <span className={`badge ${s.badge}`}>{s.label}</span>;
      },
    },
    {
      key: 'actions',
      title: 'İşlemler',
      sortable: false,
      width: '180px',
      render: o => (
        <div style={{ display: 'flex', gap: '4px' }} onClick={e => e.stopPropagation()}>
          {o.status === 'PENDING' && canApprove && <button type="button" className="btn btn-primary btn-sm" disabled={!!converting}
            onClick={() => void approveOrder(o)}>Siparişi Onayla</button>}
          {!['PENDING', 'CANCELLED'].includes(o.status) && <button type="button" className="btn btn-primary btn-sm"
            onClick={() => setSelectedOrder({ order: o, tenantId: activeTenant?.id })}>
            <Truck size={13} /> {canShip || canInvoice(o.type === 'PURCHASE_ORDER') ? 'Sevk Et / Faturala' : 'Sipariş İşlemleri'}
          </button>}
        </div>
      ),
    },
  ];

  return (
    <div className="view-content-container">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            className={`btn ${activeSubTab === 'QUOTES' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
            onClick={() => setActiveSubTab('QUOTES')}
          >
            <FileText size={14} />
            <span>Teklifler ({quotes.length})</span>
          </button>
          <button
            className={`btn ${activeSubTab === 'ORDERS' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
            onClick={() => setActiveSubTab('ORDERS')}
          >
            <ShoppingCart size={14} />
            <span>Siparişler ({orders.length})</span>
          </button>
        </div>

        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          {/* 2026-10-17: Dönüştürme işlemlerinin hedef deposu. Tek depo varsa
              otomatik seçilir; hiç yoksa dönüştürme başlatılmaz. */}
          <select
            className="form-select"
            style={{ minWidth: '190px' }}
            value={warehouseId}
            onChange={e => setWarehouseId(e.target.value)}
            disabled={warehouses.length === 0}
            title="Dönüştürme işlemlerinde kullanılacak depo"
            aria-label="Dönüştürme işlemlerinde kullanılacak depo"
          >
            {warehouses.length === 0 ? (
              <option value="">Depo tanımlı değil</option>
            ) : (
              <>
                <option value="">-- Depo Seçiniz --</option>
                {warehouses.map(w => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </>
            )}
          </select>
          {activeSubTab === 'ORDERS' && <button className="btn btn-secondary" onClick={() => setIsReplenishmentOpen(true)} title="Kritik stoktaki ürünler için otomatik satınalma siparişi önerisi">
            <PackageSearch size={15} />
            <span>Tedarik Önerisi</span>
          </button>}
          {canCreate && <button className="btn btn-primary" onClick={() => {
            if (activeSubTab === 'QUOTES') setIsNewQuoteModalOpen(true);
            else {
              const chosen = requireWarehouse();
              if (chosen) setOrderEntry({ warehouseId: chosen, tenantId: activeTenant?.id });
            }
          }}>
            <Plus size={16} />
            <span>{activeSubTab === 'QUOTES' ? 'Yeni Teklif' : 'Yeni Sipariş'}</span>
          </button>}
        </div>
      </div>

      {warehouses.length === 0 && (
        <div style={{ fontSize: '12px', color: 'var(--danger, #ef4444)' }}>
          Bu firma için tanımlı depo yok. Teklif/sipariş dönüştürme ve stok hareketi
          kaydedilemez; lütfen Depolar ekranından bir depo tanımlayın.
        </div>
      )}

      {activeSubTab === 'QUOTES' ? (
        <DataGrid
          columns={quoteColumns}
          data={quotes}
          loading={loading}
          searchPlaceholder="Teklif no, muhatap cari veya proje notu ile ara..."
          showTotals={true}
          totalColumns={['grandTotal']}
        />
      ) : (
        <DataGrid
          columns={orderColumns}
          data={orders}
          loading={loading}
          searchPlaceholder="Sipariş no veya cari adı ile ara..."
          showTotals={true}
          totalColumns={['grandTotal']}
        />
      )}

      <QuoteModal
        isOpen={isNewQuoteModalOpen}
        onClose={() => setIsNewQuoteModalOpen(false)}
      />
      {orderEntry && orderEntry.tenantId === activeTenant?.id && <QuoteModal isOpen orderEntry={orderEntry} onClose={() => setOrderEntry(undefined)} />}
      <ReplenishmentPanel isOpen={isReplenishmentOpen} onClose={() => setIsReplenishmentOpen(false)} warehouseId={warehouseId || undefined} />
      {selectedOrder && selectedOrder.tenantId === activeTenant?.id && <OrderFulfillmentModal key={selectedOrder.order.id}
        order={selectedOrder.order} warehouses={warehouses} preferredWarehouse={warehouseId} canShip={!!canShip}
        canInvoice={canInvoice(selectedOrder.order.type === 'PURCHASE_ORDER')}
        canInvoiceWaybills={!!canViewWaybills && canInvoice(selectedOrder.order.type === 'PURCHASE_ORDER')}
        onClose={() => setSelectedOrder(undefined)} onSaved={triggerRefresh} />}
    </div>
  );
};
