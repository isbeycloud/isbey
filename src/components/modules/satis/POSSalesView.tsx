import { defaultWarehouseId } from '../../../utils/defaultWarehouse';
import React, { useState, useEffect, useRef } from 'react';
import {
  Barcode,
  Search,
  Trash2,
  Plus,
  Minus,
  CheckCircle,
  AlertTriangle,
  Coins,
  Calculator,
  CreditCard,
  DollarSign,
  User,
  ShoppingBag,
  UserPlus,
  ChevronDown,
  Building,
  Camera,
  Image as ImageIcon
} from 'lucide-react';
import confetti from 'canvas-confetti';
import type { Product, Customer, InvoiceItem, Warehouse } from '../../../types';
import { api, FinancialStatusUncertainError } from '../../../services/api';
import { FinancialRecoveryButton } from '../../common/FinancialRecoveryButton';
import { useAuth } from '../../../context/AuthContext';
import { FiscalDeviceSettings } from '../pos/FiscalDeviceSettings';

import { useToast } from '../../../context/ToastContext';
import { useApp } from '../../../context/AppContext';
import { soundFX } from '../../../utils/sound';
import { usePriceListPricing } from '../../../hooks/usePriceListPricing';
import { useWorkspaceDraft } from '../../../hooks/useWorkspaceDraft';
import { CustomerSelectorModal } from '../../common/CustomerSelectorModal';
import { QuickCustomerCreateModal } from '../../common/QuickCustomerCreateModal';
import { ProductImageEditModal } from '../../common/ProductImageEditModal';
import { QuantityInput } from '../../common/QuantityInput';
import { CashDenominationButtons } from '../../common/CashDenominationButtons';
import { quantitySubunit, roundStockQuantity, validQuantity } from '../../../utils/quantityUnits';
import { parseRetailUnitPrice, validRetailUnitPrice } from '../../../utils/retailPricing';
import { calculateInvoiceLineTax } from '../../../utils/invoiceTaxes';
import { formatUnitLabel } from '../../../utils/unitDisplay';
import { addCashDenomination, cashDifferenceMinor } from '../../../utils/cashChange';
import type { RetailPaymentAccounts } from '../../../types/posPaymentAccounts';
import { ChangeCalculator } from '../kasa/ChangeCalculator';
import { PosPaymentAccountsPanel } from '../kasa/PosPaymentAccountsPanel';
import { Modal } from '../../common/Modal';
import { UnitPricePicker } from '../../common/UnitPricePicker';
import './POSSalesView.css';

type BasketItem = InvoiceItem & { priceInput?: string; quantityInput?: string | number; priceLocked?: boolean };

function calculateBasketItem(item: BasketItem): BasketItem {
  const { unitPrice, discount1, discount2, vatRate } = item;
  const valid = validQuantity(item.quantity, item.unit, true);
  const quantity = valid ? roundStockQuantity(item.quantity) : item.quantity;
  const gross = valid && validRetailUnitPrice(unitPrice, quantity) ? quantity * unitPrice : 0;
  const discounted = gross * (1 - discount1 / 100) * (1 - discount2 / 100);
  const { lineTotal, lineGrandTotal, vatAmount } = calculateInvoiceLineTax(discounted, vatRate, true);
  return { ...item, quantity, lineTotal, lineGrandTotal, vatAmount };
}

const displayUnitPrice = new Intl.NumberFormat('tr-TR', { useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 20 });

export const POSSalesView: React.FC = () => {
  const { canAccessModule } = useAuth();
  const canOpenCustomers = canAccessModule('cari');
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const [posAccountsOpen, setPosAccountsOpen] = useState(false);
  const { showToast } = useToast();
  const { openPrintModal, triggerRefresh } = useApp();

  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [isCustomerSelectorOpen, setIsCustomerSelectorOpen] = useState(false);
  const [isQuickCustomerCreateOpen, setIsQuickCustomerCreateOpen] = useState(false);
  const [editingImageProduct, setEditingImageProduct] = useState<Product | null>(null);

  const [barcodeInput, setBarcodeInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [basket, setBasket] = useState<BasketItem[]>([]);

  const [paymentType, setPaymentType] = useState<'CASH' | 'CREDIT_CARD' | 'BANK_TRANSFER' | 'OPEN_ACCOUNT'>('CASH');
  const [accounts, setAccounts] = useState<RetailPaymentAccounts>();
  const [accountsError, setAccountsError] = useState('');
  const [cashRegisterId, setCashRegisterId] = useState('');
  const [bankAccountId, setBankAccountId] = useState('');
  const [posAccountId, setPosAccountId] = useState('');
  const [tenderedAmount, setTenderedAmount] = useState<number | string>('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [recovery, setRecovery] = useState<FinancialStatusUncertainError>();
  // 2026-10-17: POS satışının stok hareketi HANGİ depoya yazılacak. Alan yoktu;
  // sunucu eski hâlde canlıda VAR OLMAYAN `'wh-1'` kimliğine ya da ürünün kırık
  // depo referansına düşüyordu. Liste tenant'a göre süzülmüş uçtan gelir.
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [warehouseId, setWarehouseId] = useState('');
  const saleDraft = useWorkspaceDraft('pos', true, {
    basket, selectedCustomerId, warehouseId, paymentType, cashRegisterId, bankAccountId, posAccountId, tenderedAmount,
  }, basket.length > 0);

  const barcodeInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    saleDraft.start(saved => {
      if (!Array.isArray(saved.basket)) return;
      setBasket(saved.basket);
      setSelectedCustomerId(saved.selectedCustomerId);
      setWarehouseId(saved.warehouseId);
      setPaymentType(saved.paymentType);
      setCashRegisterId(saved.cashRegisterId);
      setBankAccountId(saved.bankAccountId);
      setPosAccountId(saved.posAccountId);
      setTenderedAmount(saved.tenderedAmount);
    });
    loadData();
    void loadAccounts();
    focusBarcodeInput();
  }, []);

  async function loadAccounts() {
    setAccountsError('');
    try {
      const result = await api.getRetailPaymentAccounts();
      const selectAccount = (options: { id: string; isDefault?: boolean }[], current: string) =>
        options.some(row => row.id === current) ? current : (options.find(row => row.isDefault)?.id || (options.length === 1 ? options[0].id : ''));
      setAccounts(result);
      setCashRegisterId(current => selectAccount(result.cashRegisters, current));
      setBankAccountId(current => selectAccount(result.bankAccounts, current));
      setPosAccountId(current => selectAccount(result.posAccounts, current));
    } catch (err) { setAccountsError(err instanceof Error ? err.message : 'Ödeme hesapları alınamadı.'); }
  }

  // F2: Hızlı Cari Seçiciyi Aç
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        setIsCustomerSelectorOpen(true);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const loadData = async () => {
    try {
      const catalog = await api.getRetailCatalog();
      setProducts(catalog.products);
      setCustomers(catalog.customers);
      setSelectedCustomerId(current => current || catalog.customers[0]?.id || '');
      setWarehouses(catalog.warehouses);
      setWarehouseId(current => defaultWarehouseId(catalog.warehouses, current));
    } catch (err) {
      console.error(err);
    }
  };

  const selectedCustomer = customers.find(c => c.id === selectedCustomerId) || null;

  // 2026-10-12: POS'ta da carinin fiyat listesi geçerlidir. POS kalıcı bir
  // ekran olduğu için `isOpen` daima true'dur; liste bir kez yüklenir.
  const { resolvePrice, trackProduct, repriceItems } = usePriceListPricing({
    isOpen: true,
    customer: selectedCustomer,
  });

  const handleSelectCustomer = (customer: Customer) => {
    setSelectedCustomerId(customer.id);
    if (!customers.some(c => c.id === customer.id)) {
      setCustomers(prev => [customer, ...prev]);
    }
    setIsCustomerSelectorOpen(false);
    showToast(`Cari seçildi: ${customer.title}`, 'info');
    focusBarcodeInput();
  };

  /**
   * 2026-10-12: Cari değişince sepetteki elle dokunulmamış satırları yeniden
   * fiyatla. POS'ta tüm tutarlar KDV DAHİL olduğundan dönüşüm burada yapılır;
   * elle düzenlenmiş satırlara dokunulmaz (kural: usePriceListPricing).
   */
  useEffect(() => {
    setBasket(prevItems => repriceItems(prevItems, calculateBasketItem));
  }, [selectedCustomerId, repriceItems]);

  const handleQuickCustomerCreated = (customer: Customer) => {
    setCustomers(prev => [customer, ...prev]);
    setSelectedCustomerId(customer.id);
    setIsQuickCustomerCreateOpen(false);
    showToast(`Yeni cari oluşturuldu ve seçildi: ${customer.title}`, 'success');
    focusBarcodeInput();
  };

  const handleProductImageUpdated = (updatedProduct: Product) => {
    setProducts(prev => prev.map(p => p.id === updatedProduct.id ? updatedProduct : p));
  };

  const focusBarcodeInput = () => {
    setTimeout(() => {
      barcodeInputRef.current?.focus();
    }, 100);
  };

  // Add Product to Basket (or increment if already exists)
  // 2026-10-12: Varyantlı üründe varyant ayrı satır olur (stok+fiyat varyanta ait).
  const addProductToBasket = (product: Product, variant?: import('../../../types').ProductVariant) => {
    soundFX.playBeep();
    const available = variant ? Number(variant.currentStock) || 0 : product.currentStock;
    const label = variant ? `${product.name} (${variant.name})` : product.name;
    if (available <= 0) {
      showToast(`Uyarı: "${label}" için mevcut stok 0'dır!`, 'warning');
    }

    // Fiyat, sepet güncelleyicisinin DIŞINDA bir kez çözülür: state
    // güncelleyicisi saf kalmalı ve StrictMode'da iki kez çalışabilir.
    const resolved = resolvePrice(product, variant);

    setBasket(prev => {
      const existingIndex = prev.findIndex(
        item => item.productId === product.id && (item.variantId || undefined) === (variant?.id || undefined)
      );
      if (existingIndex > -1) {
        // Increment quantity
        const updated = [...prev];
        const item = updated[existingIndex];
        updated[existingIndex] = calculateBasketItem({ ...item, quantity: item.quantity + 1, quantityInput: undefined });
        return updated;
      } else {
        // Add new line
        const vatRate = product.vatRate ?? 20;
        // 2026-10-12: POS fiyatı da carinin listesinden gelir; liste yoksa
        // ürünün taban salePrice'ına düşer (mevcut perakende davranışı).
        const unitPrice = resolved.unitPrice;
        const newItem = calculateBasketItem({
          productId: product.id,
          variantId: variant?.id,
          variantName: variant?.name,
          productCode: product.code,
          productName: label,
          barcode: variant?.barcode || product.barcode,
          quantity: 1,
          unit: product.unit,
          unitPrice,
          discount1: resolved.discountRate,
          discount2: 0,
          discountAmount: 0,
          vatRate,
          vatAmount: 0,
          vatIncluded: true,
          priceListId: resolved.priceListId,
          lineTotal: 0,
          lineGrandTotal: 0,
        });
        return [...prev, newItem];
      }
    });

    trackProduct(product);
    showToast(`"${label}" sepete eklendi.`, 'success');
  };

  // Barcode enter trigger
  const handleBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!barcodeInput.trim()) return;

    const query = barcodeInput.trim().toLowerCase();
    // 2026-10-12: Varyant barkodları da aranır.
    let foundProduct: Product | undefined;
    let foundVariant: import('../../../types').ProductVariant | undefined;
    for (const p of products) {
      if (p.barcode === query || p.code.toLowerCase() === query) {
        foundProduct = p;
        break;
      }
      const v = (p.variants || []).find(vv => vv.barcode === query);
      if (v) {
        foundProduct = p;
        foundVariant = v;
        break;
      }
    }

    if (foundProduct) {
      addProductToBasket(foundProduct, foundVariant);
      setBarcodeInput('');
    } else {
      showToast(`"${barcodeInput}" barkoduna sahip ürün bulunamadı.`, 'error');
    }
  };

  const updateItemQuantity = (index: number, nextQuantity: (current: number) => number | string, removeAtZero = false) => {
    setBasket(prev => {
      const updated = [...prev];
      const item = updated[index];
      const quantityInput = nextQuantity(item.quantity);
      const quantity = Number(quantityInput);
      if (quantity <= 0 && removeAtZero) {
        return prev.filter((_, i) => i !== index);
      }
      updated[index] = calculateBasketItem({ ...item, quantity, quantityInput });
      return updated;
    });
  };

  const updateItemPrice = (index: number, priceInput: string) => {
    const unitPrice = parseRetailUnitPrice(priceInput);
    setBasket(prev => prev.map((item, i) => i === index
      ? calculateBasketItem({ ...item, unitPrice, priceInput, priceLocked: true, priceListId: undefined })
      : item));
  };

  const removeItem = (index: number) => {
    setBasket(prev => prev.filter((_, i) => i !== index));
  };

  // Basket calculations
  const grandTotal = basket.reduce((sum, item) => sum + Math.round(item.lineGrandTotal * 100), 0) / 100;
  const netTotal = basket.reduce((sum, item) => sum + item.lineTotal, 0);
  const totalVat = grandTotal - netTotal;

  const numTendered = tenderedAmount === '' ? grandTotal : Number(tenderedAmount);
  const changeDue = cashDifferenceMinor(grandTotal, numTendered) / 100;
  const accountSelection = paymentType === 'CASH' ? {
    label: 'Nakit kasa', options: accounts?.cashRegisters, value: cashRegisterId, select: setCashRegisterId,
  } : paymentType === 'CREDIT_CARD' ? {
    label: 'POS hesabı', options: accounts?.posAccounts, value: posAccountId, select: setPosAccountId,
  } : paymentType === 'BANK_TRANSFER' ? {
    label: 'EFT banka hesabı', options: accounts?.bankAccounts, value: bankAccountId, select: setBankAccountId,
  } : undefined;

  // Complete Checkout
  const handleCompleteSale = async () => {
    if (basket.length === 0) {
      showToast('Lütfen sepete en az bir ürün ekleyiniz.', 'warning');
      return;
    }
    if (basket.some(item => !validQuantity(item.quantity, item.unit, true))) {
      showToast('Miktarı stok biriminde en fazla üç ondalık basamakla giriniz.', 'warning');
      return;
    }
    if (basket.some(item => !validRetailUnitPrice(item.unitPrice, item.quantity))) {
      showToast('Her ürün için geçerli bir birim fiyat giriniz.', 'warning');
      return;
    }
    if (!selectedCustomer) {
      showToast('Lütfen bir müşteri seçiniz.', 'warning');
      return;
    }
    // 2026-10-17: Depo seçimi ZORUNLU — sunucu artık varsayılan seçmiyor.
    if (!warehouses.some(warehouse => warehouse.id === warehouseId)) {
      showToast(
        warehouses.length === 0
          ? 'Bu firma için tanımlı depo yok. Satış kaydedilemez; lütfen önce bir depo tanımlayın.'
          : 'Satışın stok hareketi için önce bir depo seçiniz.',
        'warning'
      );
      return;
    }
    if (grandTotal > 0 && accountSelection && !accountSelection.options?.some(account => account.id === accountSelection.value)) {
      showToast(`${accountSelection.label} seçin.`, 'warning');
      return;
    }
    if (paymentType === 'CASH' && (!Number.isFinite(numTendered) || numTendered < 0 || changeDue < 0)) {
      showToast('Alınan nakit satış tutarından az.', 'warning');
      return;
    }

    // 2026-10-20: SIFIR TUTARLI PERAKENDE SATIŞ — sessiz geçemez.
    // Canlıda SAT-2026-000005 tam bu yoldan (RETAIL_POS, 3 kalem × 0 TL)
    // kesildi: 3 adet stok çıktı, alacak doğmadı, nedeni hiçbir yerde yazmıyor.
    // Sunucu kapısı gerekçesiz 0 TL satışı reddediyor; kasiyer bunu satış
    // tamamlandıktan sonra hata olarak görmesin diye burada ÖNCE sorulur.
    let zeroTotalReason: string | undefined;
    if (grandTotal <= 0) {
      const sifirSatirlar = basket
        .filter(it => (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0) <= 0)
        .map(it => `${it.productCode} ${it.productName} (${it.quantity} × ${Number(it.unitPrice) || 0} ₺)`)
        .join(', ');
      const cevap = window.prompt(
        `Sepet toplamı ${grandTotal.toFixed(2)} ₺.\n\n` +
        `Sıfır tutarlı satış stok çıkışı doğurur ama alacak doğurmaz.\n` +
        `Kalemler: ${sifirSatirlar || `${basket.length} satır`}\n\n` +
        `Bu bilinçli bir işlemse GEREKÇESİNİ yazın (en az 10 karakter).\n` +
        `Vazgeçerseniz satış kaydedilmez; fiyatları düzeltebilirsiniz.`,
        ''
      );
      if (cevap === null) {
        showToast('Sıfır tutarlı satış kaydedilmedi. Fiyatları kontrol edin.', 'warning');
        return;
      }
      if (cevap.trim().length < 10) {
        showToast('Gerekçe en az 10 karakter olmalı. Satış kaydedilmedi.', 'warning');
        return;
      }
      zeroTotalReason = cevap.trim();
    }

    saleDraft.clear();
    setIsProcessing(true);
    try {
      const payload = {
        type: 'RETAIL_POS',
        customerId: selectedCustomerId,
        items: basket.map(({ priceInput: _price, quantityInput: _qty, priceLocked: _locked, ...item }) => item),
        paymentType,
        cashRegisterId: paymentType === 'CASH' && cashRegisterId ? cashRegisterId : undefined,
        bankAccountId: paymentType === 'BANK_TRANSFER' && bankAccountId ? bankAccountId : undefined,
        posAccountId: paymentType === 'CREDIT_CARD' && posAccountId ? posAccountId : undefined,
        tenderedAmount: paymentType === 'CASH' && tenderedAmount !== '' ? numTendered : undefined,
        date: new Date().toISOString().split('T')[0],
        warehouseId,
        zeroTotalReason,
      };

      const res = await api.createRetailSale(payload);
      if (res.success && res.invoice) {
        setRecovery(undefined);
        soundFX.playSuccess();
        // Confetti celebration
        try {
          confetti({
            particleCount: 80,
            spread: 70,
            origin: { y: 0.6 },
          });
        } catch (e) {}


        showToast(`Satış tamamlandı! Fiş No: ${res.invoice.invoiceNo}`, 'success');

        // Automatically open thermal receipt preview
        openPrintModal('THERMAL_80MM', `POS Satış Fişi (${res.invoice.invoiceNo})`, res.invoice);

        // Reset basket
        setBasket([]);
        setTenderedAmount('');
        saleDraft.start(() => {});
        triggerRefresh();
        void loadData();
        focusBarcodeInput();
      }
    } catch (err: any) {
      saleDraft.keepIfRejected(err);
      setRecovery(err instanceof FinancialStatusUncertainError ? err : undefined);
      showToast(err.message || 'Satış kaydedilemedi.', 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  const filteredProducts = searchQuery.trim()
    ? products.filter(p =>
        p.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        p.code.toLowerCase().includes(searchQuery.toLowerCase()) ||
        p.barcode.includes(searchQuery)
      )
    : products;

  return (
    <div className="view-content-container" style={{ padding: '12px' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
        {canAccessModule('companies') && <button className="btn btn-secondary btn-sm" onClick={() => setDevicesOpen(true)}>Yazar Kasa / POS Bağlantıları</button>}
        {canAccessModule('roles-permissions') && <button className="btn btn-secondary btn-sm" onClick={() => setPosAccountsOpen(true)}>POS Hesapları</button>}
        <button className="btn btn-secondary btn-sm" onClick={() => setCalculatorOpen(true)}><Calculator size={16} /> Para Üstü Hesaplama</button>
      </div>
      {saleDraft.restored && <p role="status">Hızlı satış sepeti taslaktan geri yüklendi.</p>}
      {calculatorOpen && <ChangeCalculator total={grandTotal} close={() => setCalculatorOpen(false)} />}
      {posAccountsOpen && <Modal isOpen title="POS Hesapları" onClose={() => setPosAccountsOpen(false)}>
        <PosPaymentAccountsPanel canCreate onCreated={() => void loadAccounts()} />
      </Modal>}
      {devicesOpen && <div className="modal-overlay"><div className="modal-dialog" role="dialog" aria-modal="true" aria-labelledby="pos-devices-title" style={{ width: 'min(1150px, calc(100vw - 24px))', maxWidth: 1150, maxHeight: '90vh', overflow: 'auto' }}><div className="modal-header"><h2 id="pos-devices-title">Mağaza Cihaz Bağlantıları</h2><button type="button" onClick={() => setDevicesOpen(false)}>Kapat</button></div><div className="modal-body" style={{ padding: 20 }}><FiscalDeviceSettings /></div></div></div>}
      <div className="pos-sale-layout">
        
        {/* SOL BÖLÜM: BARKOD GİRİŞİ & SEPET LİSTESİ */}
        <div className="card-panel" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
          
          {/* Barkod Giriş ve Gelişmiş Cari Seçim Çubuğu */}
          <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--border-color)', background: 'var(--bg-surface-secondary)', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            {/* Barkod Alanı */}
            <form onSubmit={handleBarcodeSubmit} style={{ flex: 1, minWidth: '220px', display: 'flex', gap: '6px' }}>
              <div style={{ position: 'relative', flex: 1 }}>
                <Barcode size={18} color="var(--primary)" style={{ position: 'absolute', left: '10px', top: '9px' }} />
                <input
                  ref={barcodeInputRef}
                  type="text"
                  className="form-input"
                  placeholder="Barkod Okutun veya Enter'a Basın..."
                  value={barcodeInput}
                  onChange={e => setBarcodeInput(e.target.value)}
                  style={{ paddingLeft: '34px', fontSize: 'var(--fs-base, 13px)', fontWeight: 600, height: '36px' }}
                />
              </div>
              <button type="submit" className="btn btn-primary btn-sm" style={{ height: '36px', padding: '0 14px' }}>
                <span>Ekle</span>
              </button>
            </form>

            <div style={{ width: '1px', height: '28px', background: 'var(--border-color)' }} />

            {/* Cari Seçici & Yeni Cari Ekleme Grubu */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              {/* Seçili Cari Kartı / Seç Butonu */}
              <div
                onClick={() => setIsCustomerSelectorOpen(true)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '4px 10px',
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--border-color)',
                  borderRadius: 'var(--radius-sm)',
                  cursor: 'pointer',
                  height: '36px',
                  minWidth: '200px',
                  maxWidth: '280px',
                  transition: 'all 0.15s ease',
                }}
                title="Cari Değiştir / Ara (F2)"
              >
                <div style={{
                  width: '24px', height: '24px', borderRadius: '4px',
                  background: 'var(--primary-light)', color: 'var(--primary)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0
                }}>
                  <Building size={14} />
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 'var(--fs-sm, 12px)', fontWeight: 700, color: 'var(--text-main)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {selectedCustomer?.title || 'Cari Seçilmedi'}
                  </div>
                  <div style={{ fontSize: 'var(--fs-2xs, 10px)', color: 'var(--text-muted)', display: 'flex', gap: '6px' }}>
                    <span>{selectedCustomer?.code || '-'}</span>
                    {selectedCustomer && (
                      <span style={{ color: (selectedCustomer.balance || 0) > 0 ? 'var(--danger)' : 'var(--success)', fontWeight: 600 }}>
                        {Math.abs(selectedCustomer.balance || 0).toLocaleString('tr-TR')} ₺ {(selectedCustomer.balance || 0) > 0 ? '(B)' : '(A)'}
                      </span>
                    )}
                  </div>
                </div>

                <ChevronDown size={14} color="var(--text-muted)" style={{ flexShrink: 0 }} />
              </div>

              {/* Yeni Cari Ekle Butonu */}
              {canOpenCustomers && <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => setIsQuickCustomerCreateOpen(true)}
                style={{ height: '36px', display: 'flex', alignItems: 'center', gap: '4px', color: 'var(--text-on-primary)' }}
                title="Hızlı Yeni Cari Oluştur"
              >
                <UserPlus size={14} />
                <span>+ Yeni</span>
              </button>}
            </div>
          </div>

          {/* Sepet Tablosu */}
          <div className="pos-basket-scroll">
            <table className="datagrid-table pos-basket-table">
              <thead>
                <tr>
                  <th>Ürün</th>
                  <th className="pos-basket-quantity-heading">Miktar</th>
                  <th className="pos-basket-price-heading">Birim Fiyat</th>
                  <th style={{ textAlign: 'right', width: '100px' }}>Toplam</th>
                  <th style={{ width: '40px' }}></th>
                </tr>
              </thead>
              <tbody>
                {basket.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-muted)' }}>
                      <ShoppingBag size={40} style={{ opacity: 0.3, margin: '0 auto 12px' }} />
                      <div style={{ fontSize: 'var(--fs-md, 14px)', fontWeight: 600 }}>Sepetiniz Boş</div>
                      <div style={{ fontSize: 'var(--fs-sm, 12px)', marginTop: '4px' }}>Barkod okutun veya sağdaki listeden ürün seçin</div>
                    </td>
                  </tr>
                ) : (
                  basket.map((item, idx) => (
                    <tr key={`${item.productId}:${item.variantId || ''}`}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{item.productName}</div>
                        <div style={{ fontSize: 'var(--fs-xs, 11px)', color: 'var(--text-muted)' }}>
                          {item.barcode ? `Barkod: ${item.barcode} | ` : ''}KDV: %{item.vatRate}
                        </div>
                      </td>
                      <td>
                        <div className="pos-basket-quantity">
                          {!quantitySubunit(item.unit) && <button type="button" className="btn btn-secondary btn-sm"
                            disabled={isProcessing} aria-label={`${item.productName} miktarını azalt`}
                            onClick={() => updateItemQuantity(idx, current => current - 1, true)}>
                            <Minus size={12} />
                          </button>}
                          <QuantityInput unit={item.unit} label={`${item.productName} miktarı`} allowFractional disabled={isProcessing}
                            value={item.quantityInput ?? item.quantity} onChange={value => updateItemQuantity(idx, () => value)} />
                          {!quantitySubunit(item.unit) && <button type="button" className="btn btn-secondary btn-sm"
                            disabled={isProcessing} aria-label={`${item.productName} miktarını artır`}
                            onClick={() => updateItemQuantity(idx, current => current + 1)}>
                            <Plus size={12} />
                          </button>}
                        </div>
                      </td>
                      <td>
                        <div className="pos-basket-price">
                          <UnitPricePicker item={item} customerId={selectedCustomerId || undefined} disabled={isProcessing}
                            onSelect={price => setBasket(rows => rows.map((row, i) => i === idx
                              ? calculateBasketItem({ ...row, ...price, priceInput: undefined }) : row))}>
                            <input type="text" inputMode="decimal" autoComplete="off" className="form-input" disabled={isProcessing}
                              aria-label={`${item.productName} birim fiyatı`} aria-invalid={!validRetailUnitPrice(item.unitPrice, item.quantity)}
                              title="KDV dahil birim fiyat" value={item.priceInput ?? displayUnitPrice.format(item.unitPrice)}
                              onFocus={event => event.currentTarget.select()} onChange={event => updateItemPrice(idx, event.target.value)} />
                          </UnitPricePicker>
                          <small>₺ / {formatUnitLabel(item.unit)}{item.discount1 ? ` · %${item.discount1} isk.` : ''}</small>
                        </div>
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--primary)' }}>
                        {item.lineGrandTotal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺
                      </td>
                      <td>
                        <button
                          onClick={() => removeItem(idx)}
                          style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--danger)' }}
                          title="Sil"
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Sepet Dip Toplamları ve Hızlı Ödeme Butonu */}
          <div style={{ padding: '14px 18px', borderTop: '1px solid var(--border-color)', background: 'var(--bg-surface-secondary)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-base, 13px)', marginBottom: '4px' }}>
              <span style={{ color: 'var(--text-muted)' }}>Ara Toplam (Net):</span>
              <span>{netTotal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-base, 13px)', marginBottom: '8px' }}>
              <span style={{ color: 'var(--text-muted)' }}>Toplam KDV:</span>
              <span>{totalVat.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 'var(--fs-xl, 20px)', fontWeight: 700, borderTop: '2px solid var(--border-color)', paddingTop: '8px' }}>
              <span>Genel Toplam:</span>
              <span style={{ color: 'var(--primary)' }}>{grandTotal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺</span>
            </div>
          </div>
        </div>

        {/* SAĞ BÖLÜM: ÜRÜN KATALOĞU & ÖDEME PANELİ */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', height: '100%' }}>
          
          {/* Hızlı Ödeme Türü ve Para Üstü Hesabı */}
          <div className="card-panel" style={{ padding: '14px' }}>
            <div style={{ fontSize: 'var(--fs-base, 13px)', fontWeight: 700, marginBottom: '10px' }}>Ödeme Türü & Tahsilat</div>

            {/* 2026-10-17: Satışın stok hareketi bu depoya yazılır. Seçilmezse
                satış tamamlanmaz (sunucu varsayılan depo SEÇMEZ). */}
            <div className="form-group" style={{ marginBottom: '12px' }}>
              <label className="form-label required" htmlFor="pos-warehouse">Depo (Stok Hareketi)</label>
              <select
                id="pos-warehouse"
                className="form-select"
                value={warehouseId}
                onChange={e => setWarehouseId(e.target.value)}
                disabled={warehouses.length === 0}
              >
                {warehouses.length === 0 ? (
                  <option value="">Depo tanımlı değil — önce depo tanımlayın</option>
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
            </div>


            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(70px, 1fr))', gap: '8px', marginBottom: '12px' }}>
              <button
                type="button"
                className={`btn ${paymentType === 'CASH' ? 'btn-success' : 'btn-secondary'}`}
                onClick={() => setPaymentType('CASH')}
                style={{ padding: '12px 6px', display: 'flex', flexDirection: 'column', gap: '4px' }}
              >
                <DollarSign size={20} />
                <span>Nakit</span>
              </button>
              <button
                type="button"
                className={`btn ${paymentType === 'CREDIT_CARD' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setPaymentType('CREDIT_CARD')}
                style={{ padding: '12px 6px', display: 'flex', flexDirection: 'column', gap: '4px' }}
              >
                <CreditCard size={20} />
                <span>POS</span>
              </button>
              <button
                type="button"
                className={`btn ${paymentType === 'BANK_TRANSFER' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setPaymentType('BANK_TRANSFER')}
                style={{ padding: '12px 6px', display: 'flex', flexDirection: 'column', gap: '4px' }}
              >
                <Building size={20} />
                <span>EFT</span>
              </button>
              <button
                type="button"
                className={`btn ${paymentType === 'OPEN_ACCOUNT' ? 'btn-danger' : 'btn-secondary'}`}
                onClick={() => setPaymentType('OPEN_ACCOUNT')}
                style={{ padding: '12px 6px', display: 'flex', flexDirection: 'column', gap: '4px' }}
              >
                <User size={20} />
                <span>Veresiye</span>
              </button>
            </div>
            {accountSelection && <div style={{ marginBottom: 12 }}>
              <label className="form-label">{accountSelection.label}
                <select className="form-select" aria-label={accountSelection.label} value={accountSelection.value} onChange={e => accountSelection.select(e.target.value)}
                  disabled={!accountSelection.options?.length}>
                  <option value="">{accountSelection.options?.length ? 'Hesap seçin' : accounts ? 'Aktif hesap bulunamadı' : 'Hesaplar yükleniyor…'}</option>
                  {accountSelection.options?.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
                </select>
              </label>
              {accountsError && <p role="alert">{accountsError} <button type="button" className="btn btn-secondary btn-sm" onClick={() => void loadAccounts()}>Tekrar dene</button></p>}
            </div>}

            {/* Görsel Nakit & Para Üstü Bölümü */}
            {paymentType === 'CASH' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '12px' }}>
                {/* Görsel TL Banknot Seçim Çubuğu */}
                <div>
                  <div style={{ fontSize: 'var(--fs-xs, 11px)', fontWeight: 600, color: 'var(--text-muted)', marginBottom: '6px' }}>
                    Banknot ekle
                  </div>

                  <CashDenominationButtons onAdd={note => {
                    soundFX.playBeep();
                    setTenderedAmount(current => addCashDenomination(current, note));
                  }} />

                  {/* Yardımcı Aksiyon Butonları (Tam Tutar & Temizle) */}
                  <div style={{ display: 'flex', gap: '6px', marginTop: '6px' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ flex: 1, fontSize: 'var(--fs-xs, 11px)', fontWeight: 600 }}
                      onClick={() => setTenderedAmount(grandTotal)}
                    >
                      Tam Tutar ({grandTotal.toLocaleString('tr-TR')} ₺)
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ fontSize: 'var(--fs-xs, 11px)', color: 'var(--danger)' }}
                      onClick={() => setTenderedAmount('')}
                    >
                      Sıfırla
                    </button>
                  </div>
                </div>

                {/* Görsel Para Üstü Hesap Kartı */}
                <div style={{
                  background: changeDue >= 0 ? 'var(--success-bg)' : 'var(--danger-bg)',
                  padding: '12px 14px',
                  borderRadius: 'var(--radius-lg, 10px)',
                  border: changeDue >= 0 ? '1.5px solid var(--success-border)' : '1.5px solid var(--danger-border)',
                  boxShadow: 'var(--shadow-sm)',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <div>
                      <div style={{ fontSize: 'var(--fs-xs, 11px)', color: changeDue >= 0 ? 'var(--success-text)' : 'var(--danger-text)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '5px' }}>
                        <span>Alınan Nakit Tutar</span>
                      </div>
                      <div style={{ fontSize: 'var(--fs-sm, 12px)', color: 'var(--text-muted)', marginTop: '2px' }}>
                        Ödenecek: <strong>{grandTotal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺</strong>
                      </div>
                    </div>

                    <div style={{ position: 'relative' }}>
                      <input
                        type="number"
                        className="form-input"
                        aria-label="Alınan nakit (TL)"
                        placeholder="0,00"
                        value={tenderedAmount}
                        onChange={e => setTenderedAmount(e.target.value)}
                        style={{
                          width: '130px',
                          fontWeight: 700,
                          fontSize: 'var(--fs-lg, 16px)',
                          textAlign: 'right',
                          color: 'var(--text-main)',
                          background: 'var(--bg-surface)',
                          borderColor: changeDue >= 0 ? 'var(--success-border)' : 'var(--danger-border)',
                        }}
                      />
                    </div>
                  </div>

                  {/* Para Üstü Sonucu & Görsel İllüstrasyon */}
                  <div style={{
                    borderTop: '1px dashed ' + (changeDue >= 0 ? 'var(--success-border)' : 'var(--danger-border)'),
                    paddingTop: '8px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <div style={{
                        width: '36px', height: '36px', borderRadius: '8px',
                        background: changeDue > 0 ? 'var(--success)' : changeDue === 0 ? 'var(--info)' : 'var(--danger)',
                        color: 'var(--text-on-primary)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: '18px',
                        boxShadow: 'var(--shadow-sm)',
                      }}>
                        {changeDue > 0 ? <Coins size={19} /> : changeDue === 0 ? <CheckCircle size={19} /> : <AlertTriangle size={19} />}
                      </div>
                      <div>
                        <div style={{ fontSize: 'var(--fs-2xs, 10px)', fontWeight: 700, color: changeDue >= 0 ? 'var(--success-text)' : 'var(--danger-text)', letterSpacing: '0.4px' }}>
                          {changeDue > 0 ? 'Müşteriye Verilecek Para Üstü' : changeDue === 0 ? 'Tam Ödeme Alındı' : 'Kalan Eksik Tutar'}
                        </div>
                        <div style={{ fontSize: 'var(--fs-xl, 20px)', fontWeight: 700, color: changeDue >= 0 ? 'var(--success-text)' : 'var(--danger)', fontFamily: 'var(--font-mono)' }}>
                          {Math.abs(changeDue).toLocaleString('tr-TR', { minimumFractionDigits: 2 })} ₺
                        </div>
                      </div>
                    </div>

                    {/* Dinamik Banknot/Bozuk Para Dağılım Rozeti */}
                    {changeDue > 0 && (
                      <div style={{
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'flex-end',
                        gap: '2px',
                        fontSize: 'var(--fs-2xs, 10px)',
                        color: 'var(--success-text)',
                        background: 'var(--success-bg)',
                        padding: '4px 8px',
                        borderRadius: 'var(--radius-sm, 6px)',
                        border: '1px solid var(--success-border)',
                      }}>
                        <span style={{ fontWeight: 700 }}>Para Dağılımı:</span>
                        <div style={{ display: 'flex', gap: '3px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          {(() => {
                            let rem = Math.floor(changeDue);
                            const notes: string[] = [];
                            [200, 100, 50, 20, 10, 5].forEach(n => {
                              const count = Math.floor(rem / n);
                              if (count > 0) {
                                notes.push(`${count}x${n}₺`);
                                rem %= n;
                              }
                            });
                            const kurus = Math.round((changeDue - Math.floor(changeDue)) * 100);
                            if (kurus > 0) notes.push(`${kurus}kr`);
                            return notes.slice(0, 3).map((nt, idx) => (
                              <span key={idx} style={{ background: 'var(--bg-surface)', padding: '1px 4px', borderRadius: 'var(--radius-xs, 4px)', fontWeight: 600, border: '1px solid var(--success-border)' }}>
                                {nt}
                              </span>
                            ));
                          })()}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* SATIŞI ONAYLA BUTONU */}
            {recovery && <FinancialRecoveryButton pending={recovery} confirmed={row => {
              if (!('invoiceNo' in row)) return;
              setRecovery(undefined);
              setBasket([]);
              saleDraft.start(() => {});
              setTenderedAmount('');
              triggerRefresh();
              void loadData();
              openPrintModal('THERMAL_80MM', 'POS Satış Fişi (' + row.invoiceNo + ')', row);
              focusBarcodeInput();
            }} />}
            <button
              className="btn btn-success btn-lg"
              style={{ width: '100%', padding: '14px', fontSize: 'var(--fs-lg, 16px)', fontWeight: 700, letterSpacing: '0.5px' }}
              disabled={basket.length === 0 || isProcessing}
              onClick={handleCompleteSale}
            >
              <CheckCircle size={22} />
              <span>Satışı Tamamla & Fiş Yazdır</span>
            </button>
          </div>

          {/* Hızlı Ürün Seçim Listesi */}
          <div className="card-panel" style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
            <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--border-color)', display: 'flex', alignItems: 'center', gap: '8px', background: 'var(--bg-surface-secondary)' }}>
              <Search size={15} color="var(--text-muted)" />
              <input
                type="text"
                placeholder="Hızlı ürün ara (kod, isim, barkod)..."
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                style={{ border: 'none', outline: 'none', background: 'transparent', width: '100%', fontSize: 'var(--fs-sm, 12px)' }}
              />
              <span style={{ fontSize: 'var(--fs-xs, 11px)', color: 'var(--text-light)', whiteSpace: 'nowrap' }}>
                {filteredProducts.length} Ürün
              </span>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '10px', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: '10px', alignContent: 'start' }}>
              {filteredProducts.map(p => (
                <div
                  key={p.id}
                  onClick={() => addProductToBasket(p)}
                  style={{
                    border: '1px solid var(--border-color)',
                    borderRadius: '8px',
                    background: 'var(--bg-surface)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                    transition: 'all 0.15s ease',
                    position: 'relative',
                  }}
                  className="kpi-card"
                  title={`${p.name} - ${p.salePrice.toLocaleString('tr-TR')} ₺ (Sepete Ekle)`}
                >
                  {/* Ürün Görseli Alanı */}
                  <div style={{
                    width: '100%',
                    height: '80px',
                    background: 'var(--bg-surface-secondary)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden',
                    position: 'relative',
                    borderBottom: '1px solid var(--border-light)',
                  }}>
                    {p.imageUrl ? (
                      <img
                        src={p.imageUrl}
                        alt={p.name}
                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                        onError={(e) => {
                          // Fallback to placeholder icon on image load error
                          (e.target as HTMLElement).style.display = 'none';
                        }}
                      />
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px', color: 'var(--text-light)' }}>
                        <ImageIcon size={26} style={{ opacity: 0.4 }} />
                        <span style={{ fontSize: '9px', opacity: 0.6 }}>Resim Yok</span>
                      </div>
                    )}

                    {/* Resim Ekle / Değiştir Hızlı Butonu */}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingImageProduct(p);
                      }}
                      style={{
                        position: 'absolute',
                        top: '4px',
                        right: '4px',
                        width: '24px',
                        height: '24px',
                        borderRadius: '50%',
                        background: 'rgba(0, 0, 0, 0.55)',
                        color: 'var(--text-on-primary)',
                        border: 'none',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer',
                        transition: 'transform 0.12s ease, background 0.12s ease',
                        // 2026-09-13 (tasarım sadeleştirmesi): backdropFilter: blur(2px) kaldırıldı
                        // (glassmorphism yasak). Düz yarı saydam siyah zemin korunuyor.
                      }}
                      title="Ürün Görseli Ekle / Değiştir"
                      onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--primary)'; (e.currentTarget as HTMLElement).style.transform = 'scale(1.1)'; }}
                      onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'rgba(0,0,0,0.55)'; (e.currentTarget as HTMLElement).style.transform = 'scale(1)'; }}
                    >
                      <Camera size={12} />
                    </button>
                  </div>

                  {/* Ürün Detayları */}
                  <div style={{ padding: '8px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', flex: 1 }}>
                    <div style={{
                      fontSize: '11.5px',
                      fontWeight: 600,
                      lineHeight: 1.25,
                      color: 'var(--text-main)',
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                      height: '28px',
                      marginBottom: '4px',
                    }}>
                      {p.name}
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', borderTop: '1px solid var(--border-light)', paddingTop: '4px' }}>
                      <span style={{ fontSize: 'var(--fs-2xs, 10px)', color: p.currentStock <= p.criticalStock ? 'var(--danger)' : 'var(--text-muted)', fontWeight: p.currentStock <= p.criticalStock ? 700 : 500 }}>
                        Stok: {p.currentStock}
                      </span>
                      <span style={{ fontSize: 'var(--fs-sm, 12px)', fontWeight: 700, color: 'var(--primary)', fontFamily: 'var(--font-mono)' }}>
                        {p.salePrice.toLocaleString('tr-TR')} ₺
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

        </div>

      </div>

      {/* Cari Seçici Modalı (F2) */}
      <CustomerSelectorModal
        isOpen={isCustomerSelectorOpen}
        onClose={() => {
          setIsCustomerSelectorOpen(false);
          focusBarcodeInput();
        }}
        onSelect={handleSelectCustomer}
        filterType="CUSTOMER"
        providedCustomers={canOpenCustomers ? undefined : customers}
        title="POS Satış — Cari Hesap Seçimi"
      />

      {/* Hızlı Yeni Cari Ekleme Modalı */}
      <QuickCustomerCreateModal
        isOpen={isQuickCustomerCreateOpen}
        onClose={() => {
          setIsQuickCustomerCreateOpen(false);
          focusBarcodeInput();
        }}
        onCustomerCreated={handleQuickCustomerCreated}
      />

      {/* Ürün Görseli Ekleme & Düzenleme Modalı */}
      <ProductImageEditModal
        isOpen={!!editingImageProduct}
        onClose={() => setEditingImageProduct(null)}
        product={editingImageProduct}
        onImageUpdated={handleProductImageUpdated}
      />
    </div>
  );
};
