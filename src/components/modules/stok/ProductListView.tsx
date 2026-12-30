import React, { useState, useEffect } from 'react';
import { useWorkspacePreference } from '../../../hooks/useWorkspacePreference';
import { DataGrid } from '../../common/DataGrid';
import type { Column } from '../../common/DataGrid';

import type { Product, PriceList, Warehouse, StockSlipType } from '../../../types';
import { STOCK_SLIP_DEFINITIONS } from '../../../types';
import { api } from '../../../services/api';
import { priceListName } from '../../../utils/priceResolver';

import { useApp } from '../../../context/AppContext';
import { useAuth } from '../../../context/AuthContext';
import { useToast } from '../../../context/ToastContext';
import { ProductModal } from './ProductModal';
import { StockMovementModal } from './StockMovementModal';
import { WarehouseTransferModal } from './WarehouseTransferModal';
import { WarehouseCreateModal } from './WarehouseCreateModal';
import { VariantOptionsTab } from './VariantOptionsTab';
import { SerialLotReportTab } from './SerialLotReportTab';
import { ProductTaxonomyTab } from './ProductTaxonomyTab';
import { ProductBrandsTab } from './ProductBrandsTab';
import { CountVarianceSlipsTab } from './CountVarianceSlipsTab';
import { RecipeTab } from './RecipeTab';
import {
  Plus,
  ArrowRightLeft,
  ArrowUpDown,
  Edit2,
  AlertTriangle,
  Layers,
  List,
  Package,
  Warehouse as WarehouseIcon,
} from 'lucide-react';

export const ProductListView: React.FC = () => {
  const { activeTenant } = useAuth();
  return <TenantProductList key={activeTenant?.id} />;
};

const TenantProductList: React.FC = () => {
  const { isNewProductModalOpen, setIsNewProductModalOpen, refreshKey, triggerRefresh, setActiveView, setIsNewInvoiceModalOpen, setNewInvoiceType, setInitialInvoiceProduct } = useApp();
  const { user, canAccessModule } = useAuth();
  const { showToast } = useToast();
  const allows = (permission: string) => user?.permissionCodes?.some(code =>
    code === '*' || code === permission || code === `${permission.split('.')[0]}.*`);
  const canCreate = allows('products.create');
  const canEdit = allows('products.update');
  const canMove = allows('warehouses.update');
  const canAddWarehouse = canMove && user?.allowedWarehouseIds == null
    && ['SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN'].includes(user?.role || '');
  const hasWarehouseScope = user?.allowedWarehouseIds != null;
  const canEditProduct = (product: Product) => canEdit && (!hasWarehouseScope || (!!product.warehouseId && !product.partialVariantStock));
  const [products, setProducts] = useState<Product[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [warehouseId, setWarehouseId] = useState('');
  const [isWarehouseCreateOpen, setIsWarehouseCreateOpen] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [criticalOnly, setCriticalOnly] = useState(false);
  // 2026-10-12: Stok ekranı iki sekmelidir: ürün listesi + varyant özellikleri.
  const [stockTab, setStockTab] = useWorkspacePreference('stock-tab', ['PRODUCTS', 'VARIANTS', 'SERIAL_LOT', 'TAXONOMY', 'BRANDS', 'COUNT_VARIANCE', 'RECIPES'], 'PRODUCTS');
  // 2026-10-12: "Fiyat Listeleri" sütununda liste ADLARINI gösterebilmek için
  // liste tanımları gerekir; ürün yalnız `priceListId` taşır.
  const [priceLists, setPriceLists] = useState<PriceList[]>([]);

  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [movementProduct, setMovementProduct] = useState<Product | null>(null);
  const [slipOpen, setSlipOpen] = useState(false);
  const [slipType, setSlipType] = useState<StockSlipType | ''>('');
  const [isTransferOpen, setIsTransferOpen] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true); setLoadError('');
    api.getProducts({ criticalOnly, warehouseId: warehouseId || undefined }).then(res => {
      if (active) setProducts(res.products);
    }).catch(error => { if (active) { setProducts([]); setLoadError(error.message); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [criticalOnly, warehouseId, refreshKey]);

  useEffect(() => {
    let active = true;
    api.getProductMeta().then(res => { if (active) setWarehouses(res.warehouses); })
      .catch(error => { if (active) showToast(error.message, 'error'); });
    return () => { active = false; };
  }, [refreshKey, showToast]);

  useEffect(() => {
    // Liste adları yardımcı bir gösterimdir; yükleme hatası ürün listesini
    // ENGELLEMEZ (sütun kimlik yerine "—" gösterir).
    api.getPriceLists()
      .then(res => { if (res.success) setPriceLists(res.priceLists); })
      .catch(err => console.error(err));
  }, [refreshKey]);

  const editProduct = async (product: Product) => {
    if (!canEditProduct(product)) return;
    try {
      setEditingProduct(warehouseId ? (await api.getProductDetail(product.id)).product : product);
    } catch (error) { showToast((error as Error).message, 'error'); }
  };

  const columns: Column<Product>[] = [
    {
      key: 'barcode',
      title: 'Barkod / Kod',
      width: '140px',
      render: p => (
        <div>
          <div style={{ fontWeight: 700, color: 'var(--primary)', fontFamily: 'var(--font-mono)' }}>{p.code}</div>
          <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>{p.barcode}</div>
        </div>
      ),
    },
    {
      key: 'name',
      title: 'Stok Adı / Ürün',
      render: p => (
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          {p.imageUrl ? (
            <img
              src={p.imageUrl}
              alt={p.name}
              style={{ width: '32px', height: '32px', borderRadius: '6px', objectFit: 'cover', border: '1px solid var(--border-color)', flexShrink: 0 }}
            />
          ) : (
            <div style={{ width: '32px', height: '32px', borderRadius: '6px', background: 'var(--bg-surface-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid var(--border-color)', flexShrink: 0, color: 'var(--text-light)', fontSize: '12px' }}>
              <Package size={18} aria-hidden="true" />
            </div>
          )}
          <div>
            <div style={{ fontWeight: 600 }}>{p.name}</div>
            {/* 2026-10-12: Varyantlı ürün rozeti + varyant adları (filtre/rapor). */}
            {(p.variants || []).filter(v => v.active !== false).length > 0 && (
              <div
                style={{ fontSize: '10px', color: 'var(--primary)', fontWeight: 600 }}
                title={(p.variants || []).filter(v => v.active !== false).map(v => `${v.name} (${v.currentStock} ${p.unit})`).join('\n')}
              >
                <Layers size={10} /> {(p.variants || []).filter(v => v.active !== false).length} varyant: {(p.variants || []).filter(v => v.active !== false).slice(0, 3).map(v => v.name).join(', ')}{(p.variants || []).filter(v => v.active !== false).length > 3 ? '…' : ''}
              </div>
            )}
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
              {p.groupName || 'Genel'}{p.warehouseName ? ` • ${p.warehouseName}` : ''}
            </div>
          </div>
        </div>
      ),
    },
    {
      key: 'unit',
      title: 'Birim',
      width: '70px',
    },
    {
      key: 'currentStock',
      title: 'Mevcut Stok',
      numeric: true,
      width: '120px',
      render: p => {
        const isCritical = p.currentStock <= p.criticalStock;
        return (
          <div>
            <span style={{ fontWeight: 800, color: isCritical ? 'var(--danger-text)' : 'var(--success-text)', fontSize: '14px' }}>
              {p.currentStock} {p.unit}
            </span>
            {isCritical && (
              <div style={{ fontSize: '10px', color: 'var(--danger-text)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '2px' }}>
                <AlertTriangle size={10} /> Kritik Seviye (≤{p.criticalStock})
              </div>
            )}
          </div>
        );
      },
    },
    {
      // 2026-12-17: Açık satış siparişlerinin sevk edilmemiş kalanı rezervedir;
      // kullanılabilir = mevcut − rezerve (Logo Cloud uyarlaması).
      key: 'availableStock',
      title: 'Kullanılabilir / Rezerve',
      numeric: true,
      width: '150px',
      sortable: false,
      render: p => (
        <div title="Kullanılabilir = mevcut stok − açık satış siparişlerindeki sevk edilmemiş rezerve miktar">
          <span style={{ fontWeight: 700, color: (p.availableStock ?? p.currentStock) < 0 ? 'var(--danger-text)' : 'var(--text-main)', fontSize: '13px' }}>
            {(p.availableStock ?? p.currentStock).toLocaleString('tr-TR', { maximumFractionDigits: 3 })} {p.unit}
          </span>
          {(p.reservedStock || 0) > 0 && (
            <div style={{ fontSize: '10px', color: 'var(--warning-text)', fontWeight: 600 }}>
              Rezerve: {(p.reservedStock || 0).toLocaleString('tr-TR', { maximumFractionDigits: 3 })}
            </div>
          )}
        </div>
      ),
    },
    {
      key: 'purchasePrice',
      title: 'Alış Fiyatı',
      numeric: true,
      width: '120px',
      render: p => <span>{p.purchasePrice.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺</span>,
    },
    {
      key: 'salePrice',
      title: 'Satış Fiyatı',
      numeric: true,
      width: '120px',
      render: p => (
        <span style={{ fontWeight: 700, color: 'var(--primary)' }}>
          {p.salePrice.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺
        </span>
      ),
    },
    {
      // 2026-10-12: Ürün başına kaç fiyat listesi fiyatı tanımlı olduğunu
      // gösterir. Tanımsız ürünlerde boş kalır (taban fiyat geçerli).
      key: 'salePrices',
      title: 'Fiyat Listeleri',
      sortable: false,
      width: '130px',
      render: p => {
        const entries = p.salePrices || [];
        if (entries.length === 0) {
          return <span style={{ color: 'var(--text-light)', fontSize: 'var(--fs-xs)' }}>—</span>;
        }
        return (
          <span
            title={entries
              .map(e => `${priceListName(priceLists, e.priceListId)}: ${e.salePrice.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺`)
              .join('\n')}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '3px',
              fontSize: 'var(--fs-xs)',
              padding: '1px 6px',
              borderRadius: '10px',
              background: 'var(--bg-surface-hover)',
              color: 'var(--text-muted)',
            }}
          >
            <List size={11} />
            {entries.length} liste
          </span>
        );
      },
    },
    {
      key: 'vatRate',
      title: 'KDV',
      width: '70px',
      render: p => <span>%{p.vatRate}</span>,
    },
    {
      key: 'actions',
      title: 'İşlemler',
      sortable: false,
      width: '150px',
      render: p => (
        <div style={{ display: 'flex', gap: '4px' }} onClick={e => e.stopPropagation()}>
          {canMove && warehouses.length > 0 && <button
            className="btn btn-secondary btn-sm"
            title="Stok Hareketi Ekle"
            onClick={() => { setSlipType(''); setMovementProduct(p); }}
          >
            <ArrowUpDown size={13} color="var(--primary)" />
            <span>Hareket</span>
          </button>}
          {canAccessModule('satis') && <button
            className="btn btn-secondary btn-sm"
            title="Bu üründen satış faturası aç"
            onClick={() => { setInitialInvoiceProduct(p); setNewInvoiceType('SALES'); setIsNewInvoiceModalOpen(true); setActiveView('satis'); }}
          >
            <span>Satış</span>
          </button>}
          {canEditProduct(p) && <button
            className="btn btn-secondary btn-sm"
            title="Düzenle"
            onClick={() => void editProduct(p)}
          >
            <Edit2 size={13} />
          </button>}
        </div>
      ),
    },
  ];

  return (
    <div className="view-content-container">
      {/* 2026-10-12: Üst seviye sekmeler (ürün listesi / varyant özellikleri). */}
      <div style={{ display: 'flex', gap: '8px' }}>
        <button
          className={`btn ${stockTab === 'PRODUCTS' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
          onClick={() => setStockTab('PRODUCTS')}
        >
          <Package size={14} />
          <span>Ürünler</span>
        </button>
        <button
          className={`btn ${stockTab === 'VARIANTS' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
          onClick={() => setStockTab('VARIANTS')}
        >
          <Layers size={14} />
          <span>Varyantlar</span>
        </button>
        <button
          className={`btn ${stockTab === 'SERIAL_LOT' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
          onClick={() => setStockTab('SERIAL_LOT')}
        >
          <span>Seri / Lot</span>
        </button>
        <button
          className={`btn ${stockTab === 'TAXONOMY' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
          onClick={() => setStockTab('TAXONOMY')}
        >
          <span>Kategoriler</span>
        </button>
        <button
          className={`btn ${stockTab === 'BRANDS' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
          onClick={() => setStockTab('BRANDS')}
        >
          <span>Markalar</span>
        </button>
        <button
          className={`btn ${stockTab === 'COUNT_VARIANCE' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
          onClick={() => setStockTab('COUNT_VARIANCE')}
        >
          <span>Sayım Farkı</span>
        </button>
        <button
          className={`btn ${stockTab === 'RECIPES' ? 'btn-primary' : 'btn-secondary'} btn-sm`}
          onClick={() => setStockTab('RECIPES')}
        >
          <span>Reçete (BOM)</span>
        </button>
      </div>

      {stockTab === 'VARIANTS' && <VariantOptionsTab />}
      {stockTab === 'SERIAL_LOT' && <SerialLotReportTab />}
      {stockTab === 'TAXONOMY' && <ProductTaxonomyTab />}
      {stockTab === 'BRANDS' && <ProductBrandsTab />}
      {stockTab === 'COUNT_VARIANCE' && <CountVarianceSlipsTab />}
      {stockTab === 'RECIPES' && <RecipeTab />}

      {stockTab === 'PRODUCTS' && (
      <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          <select className="form-select" aria-label="Stok deposu" style={{ width: 'auto' }} value={warehouseId} onChange={e => setWarehouseId(e.target.value)}>
            <option value="">Tüm erişilebilir depolar</option>
            {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
          <button
            className={`btn ${!criticalOnly ? 'btn-primary' : 'btn-secondary'} btn-sm`}
            onClick={() => setCriticalOnly(false)}
          >
            Tüm Stok Kartları ({products.length})
          </button>
          <button
            className={`btn ${criticalOnly ? 'btn-danger' : 'btn-secondary'} btn-sm`}
            onClick={() => setCriticalOnly(true)}
          >
            <AlertTriangle size={14} />
            <span>Kritik Stok Seviyeleri</span>
          </button>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {canAddWarehouse && <button type="button" className="btn btn-secondary" onClick={() => setIsWarehouseCreateOpen(true)}>
            <WarehouseIcon size={15} /> Depo Ekle
          </button>}
          {canMove && warehouses.length > 0 && <select aria-label="Malzeme fişi" className="form-select" style={{ width: 'auto' }}
            value={slipType}
            onChange={e => {
              const code = e.target.value as StockSlipType | 'TRANSFER';
              if (code === 'TRANSFER') { e.target.value = ''; setIsTransferOpen(true); return; }
              setSlipType(code); if (code) setSlipOpen(true);
            }}>
            <option value="">Malzeme Fişi Seç…</option>
            {STOCK_SLIP_DEFINITIONS.map(d => <option key={d.code} value={d.code}>({d.erpNo}) {d.label}</option>)}
            <option value="TRANSFER" disabled={warehouses.length <= 1}>(14) Devir Fişi — Depo Transferi</option>
          </select>}
          {canMove && warehouses.length > 1 && <button className="btn btn-secondary" onClick={() => setIsTransferOpen(true)}>
            <ArrowRightLeft size={15} />
            <span>Depo Transferi</span>
          </button>}
          {canCreate && <button className="btn btn-primary" disabled={!warehouses.length} onClick={() => setIsNewProductModalOpen(true)}>
            <Plus size={16} />
            <span>Yeni Stok Kartı Ekle</span>
          </button>}
        </div>
      </div>

      {loadError && <p role="alert">{loadError}</p>}
      {!warehouses.length && !loading && <p>{canAddWarehouse ? 'Stok kartı açmak için bir depo ekleyin.' : 'Erişebildiğiniz aktif depo bulunmuyor.'}</p>}
      <DataGrid
        columns={columns}
        data={products}
        loading={loading}
        searchPlaceholder="Ürün adı, stok kodu veya barkod ile ara..."
        onRowClick={p => void editProduct(p)}
        showTotals={true}
        totalColumns={['currentStock']}
      />
      </>
      )}

      <ProductModal
        isOpen={(canCreate && isNewProductModalOpen) || !!editingProduct}
        onClose={() => {
          setIsNewProductModalOpen(false);
          setEditingProduct(null);
        }}
        productToEdit={editingProduct}
        preferredWarehouseId={warehouseId}
      />

      <StockMovementModal
        isOpen={!!movementProduct}
        onClose={() => setMovementProduct(null)}
        product={movementProduct}
        initialSlipType={slipType}
      />
      <StockMovementModal
        isOpen={slipOpen}
        onClose={() => { setSlipOpen(false); setSlipType(''); }}
        initialSlipType={slipType}
      />

      <WarehouseTransferModal
        isOpen={isTransferOpen}
        onClose={() => setIsTransferOpen(false)}
      />
      {isWarehouseCreateOpen && <WarehouseCreateModal onClose={() => setIsWarehouseCreateOpen(false)} onCreated={warehouse => {
        setWarehouses(current => [...current, warehouse]);
        setWarehouseId(warehouse.id);
        setIsWarehouseCreateOpen(false);
        showToast('Depo oluşturuldu.', 'success');
        triggerRefresh();
      }} />}
    </div>
  );
};
