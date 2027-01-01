import { profileAfterCheck, recipientProfileError } from '../../../utils/invoiceProfile';
import { fiscalInvoice } from '../../../utils/fiscalInvoice';
import { formatFinanceAmount } from '../../../utils/financeCurrency';
import { priceBases, type PriceBasis, type PriceOrigin } from '../../../types/productPricing';
import { defaultWarehouseId } from '../../../utils/defaultWarehouse';
import { formatUnitLabel } from '../../../utils/unitDisplay';
import React, { useState, useEffect, useRef } from 'react';
import { Modal } from '../../common/Modal';
import type { Customer, Product, InvoiceItem, InvoiceProfile, InvoiceCategory, InvoiceSubType, InvoiceFormOptions, InvoicePreferenceSelection, Warehouse } from '../../../types';
import { invoiceSubTypes } from '../../../types/invoiceSubType';
import { usePriceListPricing } from '../../../hooks/usePriceListPricing';
import { needsAutomaticQuote } from '../../../utils/priceResolver';
import { normalizeCustomerCurrency } from '../../../utils/customerRegistration';
import { loadDraftCustomer, useWorkspaceDraft } from '../../../hooks/useWorkspaceDraft';
import { api, ApiError, FinancialStatusUncertainError } from '../../../services/api';
import { FinancialRecoveryButton } from '../../common/FinancialRecoveryButton';
import { useToast } from '../../../context/ToastContext';
import { useAuth } from '../../../context/AuthContext';
import { useApp } from '../../../context/AppContext';
import { ProductSelectorModal, type ProductSelection } from '../../common/ProductSelectorModal';
import { CustomerSelectorModal } from '../../common/CustomerSelectorModal';
import { QuickProductCreateModal } from '../../common/QuickProductCreateModal';
import { QuickCustomerCreateModal } from '../../common/QuickCustomerCreateModal';
import { InvoiceLineTaxSelect } from '../../common/InvoiceLineTaxSelect';
import { QuantityInput } from '../../common/QuantityInput';
import { UnitPricePicker } from '../../common/UnitPricePicker';
import { InvoicePreferenceSelects } from '../../common/InvoicePreferenceSelects';
import { validQuantity } from '../../../utils/quantityUnits';
import { allowsExemption, allowsWithholding, findWithholding, validateInvoiceTaxes, VAT_RATES, zeroVatReason } from '../../../utils/invoiceTaxes';
// 2026-12-23 (D3): 5 kademe iskonto + ÖTV + cari tevkifat/muafiyet hesabı.
import { calculateInvoiceLine } from '../../../utils/invoiceLineMath';
import { Plus, Trash2, Search, Barcode, Package, ShieldAlert, Building, AlertTriangle } from 'lucide-react';

interface NewInvoiceModalProps {
  isOpen: boolean;
  onClose: () => void;
  invoiceType: 'SALES' | 'PURCHASE';
  initialCustomer?: Customer;
  /** 2026-12-30: Stok ekranından satış — ön-seçili ürün (varsa ilk satır). */
  initialProduct?: Product | null;
}

type InvoiceDraftItem = Omit<InvoiceItem, 'discountAmount' | 'lineTotal' | 'lineGrandTotal' | 'vatAmount' | 'withholdingAmount' | 'withholdingRate'> & { priceLocked?: boolean; trackSerial?: boolean; trackLot?: boolean };

export const NewInvoiceModal: React.FC<NewInvoiceModalProps> = ({ isOpen, onClose, invoiceType, initialCustomer, initialProduct }) => {
  const { showToast } = useToast();
  const { canAccessModule } = useAuth();
  const { triggerRefresh, openPrintModal, setActiveView } = useApp();

  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  // 2026-10-12: Fiyat listesi mantığı tek kaynakta (bkz. hooks/usePriceListPricing).
  const { priceLists, resolvePrice, trackProduct, repriceItems } = usePriceListPricing({
    isOpen,
    customer: selectedCustomer,
    isPurchase: invoiceType === 'PURCHASE',
  });
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [maturityDate, setMaturityDate] = useState('');
  const [paymentType, setPaymentType] = useState<'OPEN_ACCOUNT' | 'CASH' | 'CREDIT_CARD' | 'BANK_TRANSFER'>('OPEN_ACCOUNT');
  // 2026-10-17: Faturanın stok hareketi HANGİ depoya yazılacak. Bu alan yoktu
  // ve sunucu eski hâlde `'wh-1'` (canlıda VAR OLMAYAN kimlik) ya da ürünün
  // kırık `warehouseId` referansına düşüyordu. Liste yalnız SEÇİLİ FIRMANIN
  // depolarını içerir; seçim yoksa ve firmanın tek deposu varsa o seçilir.
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [warehouseId, setWarehouseId] = useState('');
  const [recovery, setRecovery] = useState<FinancialStatusUncertainError>();
  const [saving, setSaving] = useState(false);
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<InvoiceDraftItem[]>([]);

  // Advanced E-Invoice / E-Transformation state
  const [invoiceProfile, setInvoiceProfile] = useState<InvoiceProfile>('TICARIFATURA');
  const [customsDeclarationNo, setCustomsDeclarationNo] = useState('');
  const [buyerCountryCode, setBuyerCountryCode] = useState('');
  const [invoiceCategory, setInvoiceCategory] = useState<InvoiceCategory>('SATIS');
  // 2026-12-17: niş belge türü (Logo Cloud "ihraç kayıtlı, konsinye, fason,
  // numune, proforma…") — bilgi amaçlı; GİB tipini ve hesabı DEĞİŞTİRMEZ.
  const [invoiceSubType, setInvoiceSubType] = useState<InvoiceSubType>('NORMAL');
  // 2026-10-12: Sekmeli vergi seçimi (Genel / e-Devlet / Diğer) + Diğer sekmesi alanları.
  const [taxTab, setTaxTab] = useState<'GENEL' | 'EDEVLET' | 'DIGER'>('GENEL');
  const [replacesDespatch, setReplacesDespatch] = useState(false);
  const [ettnNo, setEttnNo] = useState('');
  const [invoiceOptions, setInvoiceOptions] = useState<InvoiceFormOptions>();
  const [invoiceSelection, setInvoiceSelection] = useState<InvoicePreferenceSelection>({ invoiceSeriesId: '', invoiceDesignId: '' });
  const [savingPreferences, setSavingPreferences] = useState(false);
  const [currency, setCurrency] = useState<'TRY' | 'USD' | 'EUR' | 'GBP'>('TRY');
  const [exchangeRate, setExchangeRate] = useState<number>(1);
  const rateRequest = useRef(0);
  const invalidateRate = React.useCallback(() => { rateRequest.current++; }, []);
  // 2026-12-22: Günlük kur otomatiği durumu. Kur alınamazsa rate 0 kalır (uydurma
  // yok) ve hata GÖRÜNÜR biçimde yazılır; "Tekrar dene" ile yeniden çekilir.
  const [rateLoading, setRateLoadingState] = useState(false);
  const [rateInfo, setRateInfo] = useState<{ rateDate?: string; source?: string; rateType?: string } | null>(null);
  const [rateError, setRateError] = useState('');
  // 2026-12-22: Kalıcı modal-içi hata (toast 4 sn kayboluyordu; kullanıcı
  // "hata mesajları görünür yerde değil" diyordu). Kaydetme/doğrulama hataları
  // burada kalır, kullanıcı kapatana veya düzeltene kadar.
  const [formError, setFormError] = useState('');
  const currencyChosen = useRef(false);
  const [priceBasis, setPriceBasis] = useState<PriceBasis>('AUTO');
  const [pricingProducts, setPricingProducts] = useState(false);
  const priceEpoch = useRef(0);
  useEffect(() => { priceEpoch.current++; }, [currency,date,exchangeRate,selectedCustomer?.id,isOpen,warehouseId,priceBasis]);
  const [isTaxpayerChecking, setIsTaxpayerChecking] = useState(false);
  const [taxpayerError, setTaxpayerError] = useState('');
  const [taxpayerRetry, setTaxpayerRetry] = useState(0);
  const resumedCustomerId = useRef<string | undefined>(undefined);
  const customerId = selectedCustomer?.id ?? resumedCustomerId.current;
  const hasDraft = !!(customerId || notes || items.length || ettnNo || replacesDespatch || paymentType !== 'OPEN_ACCOUNT' ||
    currency !== 'TRY' || exchangeRate !== 1 || invoiceCategory !== 'SATIS' || maturityDate || date !== new Date().toISOString().slice(0, 10));
  const draft = useWorkspaceDraft(`invoice-${invoiceType}-${initialCustomer?.id ?? ''}-${initialProduct?.id ?? ''}`, isOpen, {
    customerId, date, maturityDate, paymentType, warehouseId, notes, items, invoiceProfile, invoiceCategory,
    invoiceSubType,
    taxTab, replacesDespatch, ettnNo, invoiceSelection, currency, exchangeRate, priceBasis, pricingVersion: 1,
  }, hasDraft);
  // 2026-09-12: Üç değerli mükellefiyet alanları için açık tip (isEInvoiceUser: boolean | null)
  const [taxpayerInfo, setTaxpayerInfo] = useState<{
    vkn: string;
    title: string;
    isEInvoiceUser: boolean | null;
    isEArchiveUser: boolean | null;
    firstRegistrationDate?: string | null;
    aliases: Array<{ alias: string; type: 'GB' | 'PK'; creationDate?: string }>;
    taxOffice?: string;
    address?: string;
    city?: string;
    district?: string;
  } | null>(null);

  // Modals state
  const [isCustomerSelectorOpen, setIsCustomerSelectorOpen] = useState(false);
  const [isProductSelectorOpen, setIsProductSelectorOpen] = useState(false);
  const [isQuickCustomerOpen, setIsQuickCustomerOpen] = useState(false);
  const [isQuickProductOpen, setIsQuickProductOpen] = useState(false);

  // Fast Barcode Scanner input
  const [quickBarcode, setQuickBarcode] = useState('');
  const barcodeInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    if (isOpen) {
      resumedCustomerId.current = undefined;
      resetForm();
      let draftItemsRestored = false;
      draft.start(saved => {
        if (!Array.isArray(saved.items)) return;
        if (saved.items.length) draftItemsRestored = true;
        setDate(saved.date);
        setMaturityDate(saved.maturityDate);
        setPaymentType(saved.paymentType);
        setWarehouseId(saved.warehouseId);
        setNotes(saved.notes);
        setItems(saved.items);
        setInvoiceProfile(saved.invoiceProfile);
        setInvoiceCategory(saved.invoiceCategory);
        setInvoiceSubType(saved.invoiceSubType || 'NORMAL');
        setTaxTab(saved.taxTab);
        setReplacesDespatch(saved.replacesDespatch);
        setEttnNo(saved.ettnNo);
        setInvoiceSelection(saved.invoiceSelection);
        invalidateRate();
        currencyChosen.current = true;
        setCurrency(saved.currency);
        const savedRate = saved.currency !== 'TRY' && (saved.pricingVersion !== 1 || !(Number(saved.exchangeRate) > 0)) ? 0 : saved.exchangeRate;
        setExchangeRate(savedRate);
        setRateInfo(null);
        setRateError('');
        // 2026-12-22: Dövizli taslak geri yüklendiğinde kur yoksa OTOMATİK çekilir
        // (eski davranışta 0 kalıyor, kullanıcı elle girmek zorunda kalıyordu).
        if (saved.currency !== 'TRY' && !(Number(savedRate) > 0)) {
          const req = rateRequest.current;
          void loadDailyRate(saved.currency, req, savedRate === 0 && saved.pricingVersion !== 1 ? saved.exchangeRate : undefined);
        }
        setPriceBasis(saved.priceBasis || 'AUTO');
        if (saved.customerId && saved.customerId !== initialCustomer?.id) {
          resumedCustomerId.current = saved.customerId;
          setSelectedCustomer(null);
          void loadDraftCustomer(saved.customerId).then(customer => {
            if (active && resumedCustomerId.current === customer.id) {
              setSelectedCustomer(current => current ?? customer);
            }
          }).catch(() => { if (active) showToast('Taslağın cari kartı yüklenemedi. Cari kartı yeniden seçin.', 'warning'); });
        }
      });
      setInvoiceOptions(undefined);
      api.getInvoicePreferences(invoiceType).then(result => {
        if (!active) return;
        setInvoiceOptions(result);
        const defaultSeries = result.invoiceSeries.find(series => series.isDefault) || result.invoiceSeries[0];
        setInvoiceSelection(current => ({
          invoiceSeriesId: result.invoiceSeries.some(series => series.id === current.invoiceSeriesId)
            ? current.invoiceSeriesId : result.preferences.invoiceSeriesId || defaultSeries?.id || '',
          invoiceDesignId: result.invoiceDesigns.some(design => design.id === current.invoiceDesignId)
            ? current.invoiceDesignId : result.preferences.invoiceDesignId,
        }));
      }).catch(err => console.error(err));
      // 2026-10-17: Faturaya yazılacak depo listesi (tenant'a göre süzülmüş uç).
      api.getProductMeta()
        .then(res => {
          if (active && res.success) {
            setWarehouses(res.warehouses || []);
            setWarehouseId(current => defaultWarehouseId(res.warehouses || [], current));
          }
        })
        .catch(() => { if (active) setWarehouses([]); });
      // 2026-12-30: Stoktan satış — ürün ön-seçimi (yalnız boş faturada, taslak yoksa).
      if (initialProduct && invoiceType === 'SALES' && !draftItemsRestored) {
        void handleAddProductToItems(initialProduct);
      }
    }
    return () => { active = false; invalidateRate(); };
  }, [isOpen, invoiceType, initialCustomer, invalidateRate]);
  // Handle Taxpayer Check when Customer changes
  useEffect(() => {
    let active = true;
    setTaxpayerInfo(null);
    setTaxpayerError('');
    setIsTaxpayerChecking(false);
    if (!selectedCustomer) {
      setTaxpayerInfo(null);
      return;
    }
    if (invoiceType !== 'SALES') return;
    // 2026-12-20: VKN/TCKN artık ZORUNLU DEĞİL (kullanıcı kararı). Alıcının
    // vergi numarası YOKSA mükellefiyet sorgusu atlanır; fatura VKN'siz
    // kaydedilebilir (e-Arşiv/ticari profil varsayılan kalır). VKN VARSA
    // davranış eskisi gibi: 10/11 hane değilse açık uyarı, geçerliyse GİB sorgusu.
    const vkn = (selectedCustomer.taxNumber || '').trim().replace(/\D/g, '');
    if (!vkn) {
      return () => { active = false; };
    }
    if (vkn.length === 10 || vkn.length === 11) {
      checkTaxpayerStatus(vkn, () => active);
    } else {
      setTaxpayerError('Alıcının VKN/TCKN bilgisi 10 veya 11 hane olmalıdır (boş bırakabilirsiniz).');
    }
    return () => { active = false; };
  }, [selectedCustomer, invoiceType, taxpayerRetry]);

  const checkTaxpayerStatus = async (vkn: string, active: () => boolean) => {
    setIsTaxpayerChecking(true);
    try {
      const checked = await api.checkTaxpayerV1(vkn, true);
      if (!active()) return;
      if (!checked.success || typeof checked.taxpayer?.isEInvoiceUser !== 'boolean') throw new Error('Alıcı mükellefiyeti doğrulanamadı.');
      const t = checked.taxpayer;
      if (t.isEInvoiceUser && !t.aliasPK) throw new Error('Alıcının tekil e-Fatura posta kutusu doğrulanamadı.');
      const res = { success: true, taxpayer: { vkn: t.identifier, title: t.title, isEInvoiceUser: t.isEInvoiceUser,
        isEArchiveUser: null, aliases: [...(t.aliasPK ? [{ type: 'PK' as const, alias: t.aliasPK }] : []), ...(t.aliasGB ? [{ type: 'GB' as const, alias: t.aliasGB }] : [])] } };
      if (res.success && res.taxpayer) {
        setTaxpayerInfo(res.taxpayer);
        // 2026-09-12 (uydurma temizliği): `isEInvoiceUser` artık üç değerli —
        // true (mükellef), false (değil), null (DOĞRULANAMADI; yerel kayıt var ama
        // GİB durumu bilinmiyor). Bilinmeyen durumu "e-Arşiv" diye göstermek
        // uydurma bir mükellefiyet iddiası olurdu; o yüzden ayrı ele alınır.
        if (res.taxpayer.isEInvoiceUser === true) {
          setInvoiceProfile(current => profileAfterCheck(current, true));
          showToast(`✓ ${selectedCustomer?.title} GİB e-Fatura mükellefidir.`, 'success');
        } else if (res.taxpayer.isEInvoiceUser === false) {
          setInvoiceProfile(current => profileAfterCheck(current, false));
          showToast(`Müşteri e-Arşiv faturası kapsamındadır.`, 'info');
        }
      } else if (res && (res as any).message) {
        showToast(`${(res as any).message}`, 'info');
      }
    } catch (err) {
      if (active()) setTaxpayerError(err instanceof Error ? err.message : 'Alıcı sorgulanamadı.');
    } finally {
      if (active()) setIsTaxpayerChecking(false);
    }
  };

  // Keyboard Shortcuts
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        setIsCustomerSelectorOpen(true);
      } else if (e.key === 'F3') {
        e.preventDefault();
        setIsProductSelectorOpen(true);
      } else if (e.key === 'F4') {
        e.preventDefault();
        setIsQuickProductOpen(true);
      } else if (e.key === 'F5') {
        e.preventDefault();
        setIsQuickCustomerOpen(true);
      } else if (e.ctrlKey && e.key === 'Enter') {
        e.preventDefault();
        handleSaveInvoice();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, selectedCustomer, items, date, maturityDate, paymentType, notes, invoiceProfile, invoiceCategory, currency, exchangeRate, taxpayerInfo, taxpayerError, isTaxpayerChecking, taxTab, replacesDespatch, ettnNo, warehouseId, warehouses, invoiceType, invoiceOptions, invoiceSelection, saving]);

  const resetForm = () => {
    const today = new Date().toISOString().split('T')[0];
    setSelectedCustomer(initialCustomer ?? null);
    setDate(today);
    setMaturityDate(initialCustomer ? maturityFor(today, initialCustomer) : '');
    setPaymentType('OPEN_ACCOUNT');
    setWarehouseId('');
    setNotes('');
    setItems([]);
    setQuickBarcode('');
    setInvoiceProfile('TICARIFATURA');
    setInvoiceCategory('SATIS');
    setInvoiceSubType('NORMAL');
    currencyChosen.current = false;
    setPriceBasis(initialCustomer?.defaultPriceBasis || 'AUTO');
    applyCurrency(normalizeCustomerCurrency(initialCustomer?.currency).value || 'TRY');
    setTaxpayerInfo(null);
    setInvoiceSelection({ invoiceSeriesId: '', invoiceDesignId: '' });
    setTaxTab('GENEL');
    setReplacesDespatch(false);
    setEttnNo('');
  };

  const maturityFor = (start: string, cust: Customer) =>
    new Date(new Date(start).getTime() + (cust.maturityDays || 30) * 86400000).toISOString().split('T')[0];

  const handleSelectCustomer = (cust: Customer) => {
    resumedCustomerId.current = undefined;
    setSelectedCustomer(cust);
    setMaturityDate(maturityFor(date, cust));
    // 2026-12-19: Cari kartındaki FİYAT TİPİ (varsayılan fiyat kaynağı) yeni
    // eklenecek ürünlere başlangıç olur; boşsa AUTO (eski davranış).
    setPriceBasis(cust.defaultPriceBasis || 'AUTO');
    if (!items.length && !currencyChosen.current) {
      applyCurrency(normalizeCustomerCurrency(cust.currency).value || 'TRY');
    }
  };

  const applyCurrency = (code: typeof currency) => {
    const request = ++rateRequest.current;
    setCurrency(code);
    setRateError('');
    setRateInfo(null);
    setRateLoadingState(false);
    setExchangeRate(code === 'TRY' ? 1 : 0);
    if (code !== 'TRY') void loadDailyRate(code, request);
  };

  const chooseCurrency = (event: React.ChangeEvent<HTMLSelectElement>) => {
    currencyChosen.current = true;
    applyCurrency(event.target.value as typeof currency);
  };

  /**
   * 2026-12-22: Günlük TCMB kurunu çeker.
   *  - Alış faturası → `AlisKur`, satış → `SatisKur` (yön doğru kur tipini belirler).
   *  - Başarısızlıkta kur 0 kalır (uydurma yok), hata modal içinde GÖRÜNÜR kalır
   *    ve "Tekrar dene" ile aynı para birimi için yeniden denenebilir.
   *  - `fallbackRate`: daha önce geçerli/manüel bir kur kaydedilmişse hatada o korunur
   *    (taslak geri yüklemede eski kurun kaybolmaması için).
   */
  const loadDailyRate = async (code: typeof currency, request: number, fallbackRate?: number) => {
    if (code === 'TRY') return;
    const rateType = invoiceType === 'PURCHASE' ? 'AlisKur' : 'SatisKur';
    setRateLoadingState(true);
    setRateError('');
    setRateInfo(null);
    try {
      const res = await api.getDailyExchangeRate(code, rateType);
      if (request !== rateRequest.current) return;
      if (res.success && res.currency === code && typeof res.rate === 'number' && Number.isFinite(res.rate) && res.rate > 0) {
        setExchangeRate(res.rate);
        setRateInfo({ rateDate: res.rateDate, source: res.source || 'TCMB', rateType: res.rateType || rateType });
        showToast(`Günlük ${code} kuru otomatik alındı: 1 ${code} = ${res.rate.toFixed(4)} TL${res.rateDate ? ` (${res.rateDate})` : ''}.`, 'success');
      } else {
        if (typeof fallbackRate === 'number' && fallbackRate > 0) setExchangeRate(fallbackRate);
        const message = res.message || `${code} günlük kuru alınamadı; kuru elle girin.`;
        setRateError(message);
        showToast(message, 'warning');
      }
    } catch (err: any) {
      if (request !== rateRequest.current) return;
      if (typeof fallbackRate === 'number' && fallbackRate > 0) setExchangeRate(fallbackRate);
      const message = err?.message || `${code} günlük kuru alınamadı; kuru elle girin.`;
      setRateError(message);
      showToast(message, 'warning');
    } finally {
      if (request === rateRequest.current) setRateLoadingState(false);
    }
  };

  /** Kur alanındaki "Tekrar dene" — aynı para birimi ve yön için yeniden çeker. */
  const retryDailyRate = () => {
    if (currency === 'TRY') return;
    const request = ++rateRequest.current;
    void loadDailyRate(currency, request, exchangeRate > 0 ? exchangeRate : undefined);
  };

  const handleAddProductsToItems = async (selection: ProductSelection[]) => {
    if (pricingProducts) return;
    if (currency !== 'TRY' && (!(exchangeRate > 0) || !Number.isFinite(exchangeRate))) { showToast('Ürün eklemeden önce geçerli döviz kurunu girin.', 'warning'); return; }
    const epoch=priceEpoch.current;
    setPricingProducts(true);
    try {
    const additions = await Promise.all(selection.map(async ({ product, variant }) => {
      const resolved = resolvePrice(product, variant);
      let unitPrice = resolved.unitPrice;
      let origin: PriceOrigin | undefined;
      const autoQuote = needsAutomaticQuote(product, variant, invoiceType === 'PURCHASE', date, resolved.priceListId);
      if (priceBasis === 'AUTO' && !autoQuote && !resolved.unitPrice && product.priceDefinitions?.length) throw new Error('Bu tarih ve işlem türü için geçerli fiyat tanımı yok.');
      if (priceBasis !== 'AUTO' || autoQuote) {
        const quote=await api.getProductPrice(product.id,{basis:priceBasis,currency,date,exchangeRate,warehouseId,variantId:variant?.id,purchase:invoiceType==='PURCHASE',customerId:selectedCustomer?.id});
        unitPrice=quote.unitPrice;origin=quote.origin;
      } else if (currency !== 'TRY') {
        origin={basis:'AUTO',amount:unitPrice,currency:'TRY'};unitPrice=Math.round(unitPrice/exchangeRate*1e6)/1e6;
      }
      const vatRate = product.vatRate ?? 20;
      const label = variant ? `${product.name} (${variant.name})` : product.name;
      const newItem: InvoiceDraftItem = {
        productId: product.id,
        variantId: variant?.id,
        variantName: variant?.name,
        productCode: product.code,
        productName: label,
        barcode: variant?.barcode || product.barcode,
        quantity: 1,
        unit: product.unit,
        unitPrice,
        priceOrigin: origin,
        discount1: priceBasis === 'AUTO' ? resolved.discountRate : 0,
        discount2: 0,
        otvRate: product.otvRate,
        vatRate,
        vatIncluded: false,
        priceListId: priceBasis === 'AUTO' ? resolved.priceListId : undefined,
        ...(product.trackSerial ? { trackSerial: true } : {}),
        ...(product.trackLot ? { trackLot: true } : {}),
        ...(product.trackLot && invoiceType === 'PURCHASE' ? { lotNo: '' } : {}),
      };
      trackProduct(product);
      return newItem;
    }));
    if(epoch!==priceEpoch.current) throw new Error('Fiyat bilgileri değişti; ürünleri yeniden seçin.');
    // Apply the complete batch against current rows so existing-row increments
    // cannot overwrite another product added during the same React update.
    setItems(previous => additions.reduce((rows, item) => {
      const index = rows.findIndex(row => row.productId === item.productId
        && row.variantId === item.variantId && Number(row.vatRate) === item.vatRate
        && !row.exemptionReasonCode && !row.withholdingCode);
      if (index < 0) return [...rows, item];
      const next = [...rows];
      const existing = rows[index];
      next[index] = { ...existing, quantity: (Number(existing.quantity) || 1) + 1 };
      return next;
    }, previous));
    if (additions.length) showToast(additions.length === 1 ? `"${additions[0].productName}" faturaya eklendi.` : `${additions.length} ürün / varyant faturaya eklendi.`, 'success');
    } catch(error) { showToast(error instanceof Error ? error.message : 'Fiyat alınamadı.', 'warning'); }
    finally { setPricingProducts(false); }
  };

  const handleAddProductToItems = (product: Product, variant?: import('../../../types').ProductVariant) => {
    handleAddProductsToItems([{ product, variant }]);
  };

  /**
   * 2026-10-12: Cari (veya carinin fiyat listesi) değişince mevcut satırları
   * yeniden fiyatla. Elle düzenlenmiş satırlara DOKUNULMAZ; kural tek yerde
   * (usePriceListPricing) yaşar ki tüm belgeler aynı davransın.
   */
  useEffect(() => {
    if (currency === 'TRY') setItems(prevItems => repriceItems(prevItems, undefined, item => !item.priceOrigin));
  }, [selectedCustomer, priceLists, repriceItems, currency]);

  // Fast Barcode Scan Handler
  const handleBarcodeScan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickBarcode.trim()) return;

    try {
      const pRes = await api.getProducts();
      if (pRes.success) {
        const found = pRes.products.find(
          p => p.barcode === quickBarcode.trim() || p.code.toLowerCase() === quickBarcode.trim().toLowerCase()
        );
        if (found) {
          handleAddProductToItems(found);
          setQuickBarcode('');
        } else {
          showToast(`"${quickBarcode}" barkoduna ait ürün bulunamadı.`, 'warning');
          setIsQuickProductOpen(true);
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  const updateItem = (index: number, field: string, val: any) => {
    const updated = [...items];
    const item = { ...updated[index], ...(field === 'unitPrice' ? { priceOrigin: undefined } : {}), [field]: val };
    if (field === 'unitPrice' || field === 'discount1') item.priceLocked = true;
    if (field === 'unitPrice') item.priceListId = undefined;
    if (field === 'vatRate') {
      item.exemptionReasonCode = undefined;
      if (Number(val) === 0) item.withholdingCode = undefined;
    }

    updated[index] = item;
    setItems(updated);
  };

  const refreshItemPrice = async (index:number) => {
    const item=items[index];
    if(!item.priceOrigin || pricingProducts)return;
    const epoch=priceEpoch.current;setPricingProducts(true);
    try {
      const quote=await api.getProductPrice(item.productId,{basis:item.priceOrigin.basis,currency,date,exchangeRate,quantity:item.quantity,warehouseId,variantId:item.variantId,purchase:invoiceType==='PURCHASE',customerId});
      if(epoch!==priceEpoch.current)throw new Error('Fiyat bilgileri değişti; yeniden hesaplayın.');
      setItems(rows=>rows.map((row,i)=>i===index && row===item ? {...row,unitPrice:quote.unitPrice,priceOrigin:quote.origin}:row));
    }catch(error){showToast((error as Error).message,'warning');}
    finally{setPricingProducts(false);}
  };
  const removeItem = (index: number) => {
    setItems(items.filter((_, i) => i !== index));
  };

  // Math Calculations — 2026-12-23 (D3): tek saf fonksiyon (5 kademe iskonto +
  // ÖTV + tevkifat + cari KDV muafiyeti). Tüm yeni alanlar boşsa eski sonuçla birebir aynı.
  const customerVatExempt = Boolean(selectedCustomer?.vatExempt) && !allowsWithholding(invoiceCategory);
  const customerWithholdingPct = Number(selectedCustomer?.withholdingRate) || 0;
  const calculatedItems = items.map(item => {
    const vatRate = item.exemptionReasonCode ? 0 : Number(item.vatRate);
    const codeWithholding = (findWithholding(item.withholdingCode)?.Orani ?? 0) / 100;
    // Cari tevkifatı yalnız TEVKİFAT kategorisinde, satırda kod yokken devreye girer.
    const withholdingRate = codeWithholding > 0 ? codeWithholding
      : (allowsWithholding(invoiceCategory) && customerWithholdingPct > 0 ? Math.min(100, customerWithholdingPct) / 100 : 0);
    const otvRate = Number(item.otvRate ?? 0) || 0;
    const vatExempt = customerVatExempt && !item.vatIncluded && !item.withholdingCode;
    const math = calculateInvoiceLine({
      quantity: Number(item.quantity), unitPrice: Number(item.unitPrice),
      discount1: Number(item.discount1 || 0), discount2: Number(item.discount2 || 0),
      discount3: Number(item.discount3 || 0), discount4: Number(item.discount4 || 0), discount5: Number(item.discount5 || 0),
      vatRate, vatIncluded: Boolean(item.vatIncluded), otvRate,
      withholdingRate, vatExempt,
    });
    return {
      ...item,
      vatRate,
      withholdingRate,
      discountAmount: math.discountAmount,
      lineTotal: math.lineTotal,
      vatAmount: math.vatAmount,
      withholdingAmount: math.withholdingAmount,
      lineGrandTotal: math.lineGrandTotal,
      otvAmount: math.otvAmount,
      vatExempt,
    };
  });
  const subTotal = calculatedItems.reduce((sum, it) => sum + it.lineTotal, 0);
  const totalDiscount = calculatedItems.reduce((sum, it) => sum + it.discountAmount, 0);
  const totalVat = calculatedItems.reduce((sum, it) => sum + it.vatAmount, 0);
  const totalOtv = calculatedItems.reduce((sum, it) => sum + it.otvAmount, 0);
  const totalWithholding = calculatedItems.reduce((sum, it) => sum + it.withholdingAmount, 0);
  const showTaxCodes = allowsExemption(invoiceCategory) || allowsWithholding(invoiceCategory) || calculatedItems.some(item => item.vatRate === 0);
  const payableVat = Math.round((totalVat - totalWithholding) * 100) / 100;
  const grandTotal = Math.round(calculatedItems.reduce((sum, it) => sum + it.lineGrandTotal, 0) * 100) / 100;

  let officialTotal: number | undefined;
  if(invoiceType==='SALES' && currency!=='TRY' && exchangeRate>0) {
    try { officialTotal=fiscalInvoice({fiscalCurrency:'TRY',currency,exchangeRate,items:calculatedItems,subTotal,totalDiscount,totalVat,totalWithholding,payableVat,grandTotal,paidAmount:0}).grandTotal; }
    catch { /* Invalid snapshots cannot be displayed as a legal total. */ }
  }

  const handleCategoryChange = (cat: InvoiceCategory) => {
    setInvoiceCategory(cat);
    setItems(previous => previous.map(item => ({
      ...item,
      withholdingCode: allowsWithholding(cat) ? item.withholdingCode : undefined,
      exemptionReasonCode: allowsExemption(cat) || item.exemptionReasonCode === zeroVatReason.Kodu
        ? item.exemptionReasonCode : undefined,
    })));
  };

  // 2026-12-22: Dövizli faturada kur hiç gelmediyse (0) ve yükleme de yoksa
  // otomatik çekmeyi bir kez daha dener — kullanıcı elle girmek zorunda kalmasın.
  const autoRateAttempt = useRef<string>('');
  useEffect(() => {
    if (!isOpen || currency === 'TRY') return;
    if (exchangeRate > 0 || rateLoading || rateError) return;
    const key = `${currency}:${invoiceType}`;
    if (autoRateAttempt.current === key) return;
    autoRateAttempt.current = key;
    const request = ++rateRequest.current;
    void loadDailyRate(currency, request);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, currency, invoiceType, exchangeRate, rateLoading, rateError]);

  const savePersonalPreferences = async () => {
    setSavingPreferences(true);
    try {
      await api.saveInvoicePreferences(invoiceType, invoiceSelection);
      showToast('Fatura tercihlerinize kaydedildi.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Fatura tercihleri kaydedilemedi.', 'error');
    } finally {
      setSavingPreferences(false);
    }
  };

  const profileError = invoiceType === 'SALES' ? recipientProfileError(invoiceProfile, taxpayerInfo?.isEInvoiceUser) : '';
  const handleSaveInvoice = async () => {
    if (saving || pricingProducts) return;
    // 2026-12-30: Gönderim submitInvoice üzerinden yürür (eksiden satış kabulüyle tekrar için).
    void submitInvoice(false);
  };

  const submitInvoice = async (acceptNegativeStock: boolean) => {
    if (profileError) { setTaxTab('EDEVLET'); showToast(profileError, 'warning'); return; }
    setFormError('');
    if (currency !== 'TRY' && (!(exchangeRate > 0) || !Number.isFinite(exchangeRate))) { const m='Geçerli döviz kurunu girin.'; setFormError(m); showToast(m, 'warning'); return; }
    // 2026-12-20: VKN'siz alıcıda mükellefiyet sorgusu atlanır; yalnız VKN VARSA
    // sorgu sonucu beklenir/hatası gösterilir (kullanıcı kararı: TC/VKN zorunlu değil).
    const hasTaxId = !!(selectedCustomer?.taxNumber || '').replace(/\D/g, '');
    if (invoiceType === 'SALES' && hasTaxId && (isTaxpayerChecking || !taxpayerInfo || taxpayerError)) {
      const m = taxpayerError || 'Alıcının mükellefiyet sorgusunun tamamlanmasını bekleyin.'; setFormError(m); showToast(m, 'warning');
      return;
    }
    const taxError = validateInvoiceTaxes(invoiceCategory, calculatedItems);
    if (taxError) {
      setFormError(taxError);
      showToast(taxError, 'warning');
      return;
    }
    if (!selectedCustomer) {
      setFormError('Lütfen Cari Seçim Penceresi üzerinden bir cari seçiniz.');
      showToast('Lütfen Cari Seçim Penceresi üzerinden bir cari seçiniz.', 'warning');
      setIsCustomerSelectorOpen(true);
      return;
    }
    if (items.length === 0) {
      setFormError('Lütfen Ürün Seçim Penceresi veya Barkod ile en az bir ürün ekleyiniz.');
      showToast('Lütfen Ürün Seçim Penceresi veya Barkod ile en az bir ürün ekleyiniz.', 'warning');
      setIsProductSelectorOpen(true);
      return;
    }
    if (items.some(item => !validQuantity(item.quantity, item.unit))) {
      setFormError('Her ürün için geçerli bir miktar giriniz.');
      showToast('Her ürün için geçerli bir miktar giriniz.', 'warning');
      return;
    }

    // 2026-10-17: Depo seçimi ZORUNLU. Sunucu artık `'wh-1'`/ürünün kırık depo
    // referansı gibi yollara DÜŞMÜYOR; seçim yapılmadan hiç istek gönderilmez.
    if (!warehouses.some(warehouse => warehouse.id === warehouseId)) {
      showToast(
        warehouses.length === 0
          ? 'Bu firma için tanımlı depo yok. Fatura kaydedilemez; lütfen önce bir depo tanımlayın.'
          : 'Faturanın stok hareketi için önce bir depo seçiniz.',
        'warning'
      );
      return;
    }

    // 2026-10-20: SIFIR TUTARLI SATIŞ — sessiz geçemez.
    // Sunucu kapısı (`server/services/zeroPriceGate.ts`) gerekçesiz 0 TL satışı
    // reddediyor. Kullanıcı bunu ancak kaydettikten sonra hata olarak görmesin:
    // burada, göndermeden ÖNCE sorulur. Vazgeçerse hiç istek gitmez; yazarsa
    // gerekçe gövdeye eklenir ve belgeyle birlikte saklanır.
    // (Canlıda SAT-2026-000005 0 TL kesilip 3 adet stok çıkmış, nedeni hiçbir
    // yerde yazmıyordu.)
    let zeroTotalReason: string | undefined;
    // Modal yalnız SALES/PURCHASE üretir (perakende yolu `POSSalesView`'dir ve
    // kendi sorusunu sorar). ALIŞ kapsam dışı — sunucu kapısı da almaz.
    if (grandTotal <= 0 && invoiceType === 'SALES') {
      const sifirSatirlar = items
        .filter(it => (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0) <= 0)
        .map(it => `${it.productCode} ${it.productName} (${it.quantity} × ${Number(it.unitPrice) || 0} ${currency})`)
        .join(', ');
      const cevap = window.prompt(
        `Bu faturanın toplamı ${grandTotal.toFixed(2)} TL.\n\n` +
        `Sıfır tutarlı satış stok çıkışı doğurur ama alacak doğurmaz.\n` +
        `Kalemler: ${sifirSatirlar || `${items.length} satır`}\n\n` +
        `Bu bilinçli bir işlemse GEREKÇESİNİ yazın (en az 10 karakter).\n` +
        `Vazgeçerseniz fatura kaydedilmez; fiyatları düzeltebilirsiniz.`,
        ''
      );
      if (cevap === null) {
        showToast('Sıfır tutarlı fatura kaydedilmedi. Fiyatları kontrol edin.', 'warning');
        return;
      }
      if (cevap.trim().length < 10) {
        showToast('Gerekçe en az 10 karakter olmalı. Fatura kaydedilmedi.', 'warning');
        return;
      }
      zeroTotalReason = cevap.trim();
    }

    let retryingNegativeStock = false;
    draft.clear();
    setSaving(true);
    try {
      const res = await api.createInvoice({
        type: invoiceType,
        customerId: selectedCustomer.id,
        // 2026-10-17: Hedef depo SUNUCU kapısından geçecek şekilde gönderilir.
        warehouseId,
        ...(invoiceOptions ? invoiceSelection : {}),
        date,
        maturityDate,
        paymentType,
        paidAmount: paymentType === 'CASH' || paymentType === 'CREDIT_CARD' ? grandTotal : 0,
        notes,
        currency,
        exchangeRate,
        invoiceProfile,
        ...(invoiceProfile === 'IHRACAT' ? { customsDeclarationNo: customsDeclarationNo.trim() || undefined, buyerCountryCode: buyerCountryCode.trim().toUpperCase() || undefined } : {}),        invoiceCategory,
        ...(invoiceSubType && invoiceSubType !== 'NORMAL' ? { invoiceSubType } : {}),
        recipientTaxNumber: selectedCustomer.taxNumber,
        recipientAliasGB: taxpayerInfo?.aliases?.find((a: any) => a.type === 'GB')?.alias,
        zeroTotalReason,
        ...(acceptNegativeStock ? { acceptNegativeStock: true } : {}),
        items: calculatedItems.map(({ priceLocked: _locked, trackSerial: _ts, trackLot: _tl, ...item }) => item),
      });

      if (res.success && res.invoice) {
        setRecovery(undefined);
        showToast(res.message, 'success');
        triggerRefresh();
        onClose();
        openPrintModal('A4_INVOICE', `${res.invoice.invoiceNo} Faturası`, res.invoice);
      }
    } catch (err: any) {
      // 2026-12-30: EKSİDEN SATIŞ — sunucu yetersiz stokta kodlu 409 döner.
      // Kullanıcıya uyarı gösterilir; kabul ederse AYNI belge tek seferlik
      // acceptNegativeStock ile yeniden gönderilir. Seri/lot hataları buraya GİRMEZ.
      if (err instanceof ApiError && err.code === 'INSUFFICIENT_STOCK' && !acceptNegativeStock && invoiceType === 'SALES') {
        const kabul = window.confirm(
          `${err.message}\n\nStok yetersiz olduğu hâlde bu satış yine de kaydedilsin mi?\n\nKabul ederseniz stok eksiye düşer. Vazgeçerseniz fatura kaydedilmez; miktarı düzeltebilir veya ürün kartında "Eksiden satışa izin ver" tikini işaretleyebilirsiniz.`
        );
        if (kabul) {
          retryingNegativeStock = true;
          void submitInvoice(true);
          return;
        }
      }
      draft.keepIfRejected(err);
      setRecovery(err instanceof FinancialStatusUncertainError ? err : undefined);
      const m = err?.message || 'Fatura kaydedilemedi.';
      setFormError(m);
      showToast(m, 'error');
    } finally {
      if (!retryingNegativeStock) setSaving(false);
      retryingNegativeStock = false;
    }
  };

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={() => { if (!saving) onClose(); }}
        title={invoiceType === 'PURCHASE' ? 'Yeni Alış Faturası Girişi' : 'Yeni Satış & E-Fatura Oluştur'}
        size="full"
        footer={
          <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
            <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>
              Kısayollar: <strong>F2</strong> Cari Seç | <strong>F3</strong> Ürün Seç | <strong>F4</strong> Hızlı Ürün | <strong>F5</strong> Hızlı Cari | <strong>CTRL+ENTER</strong> Kaydet
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              {recovery && <FinancialRecoveryButton pending={recovery} confirmed={row => {
                if (!('invoiceNo' in row)) return;
                setRecovery(undefined);
                triggerRefresh();
                onClose();
                openPrintModal('A4_INVOICE', row.invoiceNo + ' Faturası', row);
              }} />}
              <button type="button" className="btn btn-secondary" onClick={onClose} disabled={saving}>
                {hasDraft && draft.canKeep ? 'Taslağı sakla ve kapat' : 'İptal (ESC)'}
              </button>
              {hasDraft && draft.canKeep && <button type="button" className="btn btn-secondary" disabled={saving} onClick={() => {
                if (window.confirm('Bu fatura taslağı silinsin mi?')) { draft.clear(); onClose(); }
              }}>Taslağı sil</button>}
              <button type="button" className="btn btn-primary" disabled={saving || pricingProducts || !!profileError || (invoiceType === 'SALES' && !!(selectedCustomer?.taxNumber || '').replace(/\D/g, '') && (isTaxpayerChecking || !taxpayerInfo || !!taxpayerError))} onClick={handleSaveInvoice}>
                Faturayı Kaydet ve Muhasebeleştir (CTRL+ENTER)
              </button>
            </div>
          </div>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {draft.restored && <p role="status">Fatura taslağı geri yüklendi.</p>}
          {profileError && <div role="alert" style={{ color: 'var(--danger-text)' }}>
            {profileError} <button type="button" className="btn btn-secondary" onClick={() => setTaxTab('EDEVLET')}>Senaryoyu seç</button>
          </div>}
          {formError && (
            <div role="alert" className="alert alert-danger" style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
              <AlertTriangle size={16} style={{ marginTop: '2px', flexShrink: 0 }} />
              <div style={{ flex: 1 }}>{formError}</div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFormError('')}>Kapat</button>
            </div>
          )}
          {taxpayerError && <div role="alert" style={{ color: 'var(--danger-text)' }}>{taxpayerError} <button type="button" className="btn btn-secondary" onClick={() => setTaxpayerRetry(n => n + 1)}>Tekrar sorgula</button></div>}
          
          {/* 1. CARİ VE E-DÖNÜŞÜM / SENARYO PANELİ */}
          <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '14px' }}>
            {/* Sol: Merkezi Cari Kart Seçimi ve GİB Mükellef Bilgisi */}
            <div style={{ background: 'var(--bg-surface-secondary)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Building size={16} />
                  {invoiceType === 'PURCHASE' ? 'Tedarikçi / Satıcı Cari Kartı' : 'Müşteri / Alıcı Cari Kartı'}
                </span>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => setIsCustomerSelectorOpen(true)}
                    style={{ fontSize: '11px', padding: '3px 8px' }}
                  >
                    <Search size={13} /> Cari Seç (F2)
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setIsQuickCustomerOpen(true)}
                    style={{ fontSize: '11px', padding: '3px 8px' }}
                  >
                    <Plus size={13} /> Yeni Cari (F5)
                  </button>
                </div>
              </div>

              {selectedCustomer ? (
                <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border-color)', borderRadius: '6px', padding: '10px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '14px', fontWeight: 700, color: 'var(--text-main)' }}>
                          {selectedCustomer.title}
                        </span>
                        {isTaxpayerChecking && (
                          <span style={{ fontSize: '10px', color: 'var(--info-text)' }}>GİB Sorgulanıyor...</span>
                        )}
                        {taxpayerInfo && (
                          <span
                            style={{
                              fontSize: '10px',
                              fontWeight: 700,
                              padding: '2px 6px',
                              borderRadius: '4px',
                              backgroundColor:
                                taxpayerInfo.isEInvoiceUser === true ? 'var(--success-solid)'
                                : taxpayerInfo.isEInvoiceUser === false ? 'var(--bg-muted-solid)'
                                : 'var(--warning-solid)',
                              color: 'var(--text-on-primary)',
                            }}
                            title={taxpayerInfo.isEInvoiceUser == null ? 'Mükellefiyet durumu GİB\'den doğrulanamadı' : undefined}
                          >
                            {taxpayerInfo.isEInvoiceUser === true
                              ? '✓ e-Fatura Mükellefi'
                              : taxpayerInfo.isEInvoiceUser === false
                                ? 'e-Arşiv'
                                : '? Mükellefiyet Doğrulanamadı'}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                        Kod: <strong>{selectedCustomer.code}</strong> | VKN/TCKN: {selectedCustomer.taxNumber || '-'} | {selectedCustomer.city || 'Şehir Yok'}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)' }}>Güncel Bakiye:</div>
                      <div style={{ fontSize: '13px', fontWeight: 800, color: selectedCustomer.balance > 0 ? 'var(--danger-text)' : 'var(--success-text)' }}>
                        {selectedCustomer.balancesByCurrency?.length ? selectedCustomer.balancesByCurrency.map(row=><span key={row.currency} style={{marginRight:8}}>{formatFinanceAmount(row.balance,row.currency)}</span>) : formatFinanceAmount(selectedCustomer.balance,selectedCustomer.currency)}
                      </div>
                    </div>
                  </div>

                  {/* Risk Limit Warning */}
                  {selectedCustomer.riskLimit > 0 && selectedCustomer.balance > selectedCustomer.riskLimit && (
                    <div style={{ marginTop: '8px', background: 'var(--danger-bg)', border: '1px solid var(--danger-border)', borderRadius: '4px', padding: '4px 8px', fontSize: '11px', color: 'var(--danger-text)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <ShieldAlert size={14} />
                      <strong>UYARI:</strong> Cari risk limiti aşılmış! (Limit: {selectedCustomer.riskLimit.toLocaleString('tr-TR')} ₺)
                    </div>
                  )}
                </div>
              ) : (
                <div
                  onClick={() => setIsCustomerSelectorOpen(true)}
                  style={{
                    border: '2px dashed var(--border-color)',
                    borderRadius: '6px',
                    padding: '16px',
                    textAlign: 'center',
                    cursor: 'pointer',
                    background: 'var(--bg-surface)',
                    color: 'var(--text-muted)',
                  }}
                >
                  <Search size={22} style={{ margin: '0 auto 6px auto', opacity: 0.6 }} />
                  <div style={{ fontSize: '12px', fontWeight: 600 }}>Cari Kart Seçmek İçin Tıklayın (F2)</div>
                  <div style={{ fontSize: '11px', opacity: 0.8 }}>Ünvan veya VKN/TCKN ile anında bulun</div>
                </div>
              )}
            </div>

            {/* Sağ: Tarih, Vade, Senaryo ve Fatura Tipi */}
            <div style={{ background: 'var(--bg-surface-secondary)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '12px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div className="form-group">
                <label className="form-label required">Fatura Tarihi</label>
                <input
                  type="date"
                  className="form-input"
                  value={date}
                  onChange={e => setDate(e.target.value)}
                />
              </div>

              <div className="form-group">
                <label className="form-label">Vade Tarihi</label>
                <input
                  type="date"
                  className="form-input"
                  value={maturityDate}
                  onChange={e => setMaturityDate(e.target.value)}
                />
              </div>

              {invoiceOptions && (
                <>
                  <InvoicePreferenceSelects options={invoiceOptions} selection={invoiceSelection} onChange={setInvoiceSelection}
                    seriesPlaceholder="Otomatik (varsayılan sayaç)" />
                  <div style={{ gridColumn: 'span 2', display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {(invoiceOptions.invoiceSeries.length > 0 || invoiceOptions.invoiceDesigns.length > 0) && (
                      <button type="button" className="btn btn-secondary btn-sm" disabled={savingPreferences} onClick={savePersonalPreferences}>
                        Varsayılan Tercihlerim Olarak Kaydet
                      </button>
                    )}
                    {canAccessModule('ayarlar') && <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setActiveView('ayarlar');
                        onClose();
                        showToast('Ayarlar > Fatura Tasarımı bölümünden tasarımı düzenleyebilirsiniz.', 'info');
                      }}
                    >
                      Şablonları Düzenle
                    </button>}
                  </div>
                </>
              )}

              {/* 2026-10-12: SEKMELİ VERGİ SEÇİMİ (Genel / e-Devlet / Diğer).
                  e-Devlet sekmesinde senaryo + GİB fatura tipi seçilir. */}
              <div className="form-group" style={{ gridColumn: 'span 2' }}>
                <div style={{ display: 'flex', gap: '16px', borderBottom: '1px solid var(--border-color)', marginBottom: '10px' }}>
                  {(['GENEL', 'EDEVLET', 'DIGER'] as const).map(tab => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setTaxTab(tab)}
                      style={{
                        background: 'transparent',
                        border: 'none',
                        cursor: 'pointer',
                        padding: '6px 2px',
                        fontSize: '12px',
                        fontWeight: taxTab === tab ? 700 : 400,
                        color: taxTab === tab ? 'var(--primary)' : 'var(--text-muted)',
                        borderBottom: taxTab === tab ? '2px solid var(--primary)' : '2px solid transparent',
                        marginBottom: '-1px',
                      }}
                    >
                      {tab === 'GENEL' ? 'Genel' : tab === 'EDEVLET' ? 'e-Devlet' : 'Diğer'}
                    </button>
                  ))}
                </div>

                {taxTab === 'GENEL' && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                    <div>
                      <label className="form-label">Fatura Tipi / Türü</label>
                      <select
                        className="form-select"
                        value={['SATIS', 'IADE'].includes(invoiceCategory) ? invoiceCategory : 'SATIS'}
                        onChange={e => handleCategoryChange(e.target.value as any)}
                      >
                        <option value="SATIS">Satış Faturası</option>
                        <option value="IADE">İade Faturası</option>
                      </select>
                    </div>
                    <div>
                      <label className="form-label">Para Birimi</label>
                      <select
                        className="form-select"
                        aria-label="Fatura para birimi" value={currency}
                        disabled={items.length > 0 || pricingProducts} title={items.length ? 'Para birimini kalem eklemeden önce seçin.' : undefined} onChange={chooseCurrency}
                      >
                        <option value="TRY">TRY (Türk Lirası)</option>
                        <option value="USD">USD (Amerikan Doları)</option>
                        <option value="EUR">EUR (Euro)</option>
                        <option value="GBP">GBP (İngiliz Sterlini)</option>
                      </select>
                    </div>
                    {/* 2026-12-17: NİŞ BELGE TÜRÜ (Logo Cloud: ihraç kayıtlı, teşvikli
                        ithalat/ihracat, fason, konsinye, numune, proforma, kur farkı…).
                        YALNIZ SINIFLANDIRMA — GİB tipini ve KDV/tutar hesabını DEĞİŞTİRMEZ. */}
                    <div style={{ gridColumn: 'span 2' }}>
                      <label className="form-label" htmlFor="invoice-sub-type">Belge Alt Türü (bilgi)</label>
                      <select id="invoice-sub-type" className="form-select" aria-label="Belge alt türü"
                        value={invoiceSubType} onChange={e => setInvoiceSubType(e.target.value as InvoiceSubType)}>
                        {invoiceSubTypes.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                      </select>
                      <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)' }}>
                        Yalnız sınıflandırma içindir; GİB fatura tipini ve hesaplamayı değiştirmez.
                      </span>
                    </div>
                  </div>
                )}

                {taxTab === 'EDEVLET' && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                    <div>
                      <label className="form-label">Senaryo</label>
                      <input
                        type="text"
                        className="form-input"
                        value="Ticari Fatura"
                        disabled
                        title="Senaryo alıcının mükellefiyetine göre otomatik belirlenir"
                      />
                      <span style={{ fontSize: 'var(--fs-2xs)', color: 'var(--text-muted)' }}>
                        Senaryo: {invoiceProfile === 'TICARIFATURA' ? 'Ticari Fatura' : invoiceProfile === 'TEMELFATURA' ? 'Temel Fatura' : invoiceProfile === 'ILAC_TIBBICIHAZ' ? 'İlaç / Tıbbi Cihaz' : invoiceProfile === 'YATIRIMTESVIK' ? 'Yatırım Teşvik' : invoiceProfile === 'IDIS' ? 'İDİS' : invoiceProfile === 'HKS' ? 'Hal Kayıt Sistemi (HKS)' : invoiceProfile === 'EARSIVFATURA' ? 'e-Arşiv' : invoiceProfile}
                      </span>
                    </div>
                    <div>
                      <label className="form-label">GİB Fatura Tipi</label>
                      <select
                        aria-label="GİB Fatura Tipi"
                        className="form-select"
                        value={invoiceCategory}
                        onChange={e => handleCategoryChange(e.target.value as any)}
                      >
                        <option value="SATIS">Satış</option>
                        <option value="IADE">İade</option>
                        <option value="TEVKIFAT">Tevkifat</option>
                        <option value="TEVKIFATIADE">Tevkifat İade</option>
                        <option value="ISTISNA">İstisna</option>
                        <option value="OZELMATRAH">Özel Matrah</option>
                        <option value="IHRACKAYITLI">İhraç Kayıtlı</option>
                        <option value="KONAKLAMA">Konaklama Vergisi</option>
                        <option value="SGK">SGK</option>
                      </select>
                    </div>
                    <div style={{ gridColumn: 'span 2' }}>
                      <label className="form-label">Fatura Senaryosu (detay)</label>
                      <select
                        className="form-select"
                        aria-label="Fatura Senaryosu"
                        value={invoiceProfile}
                        onChange={e => setInvoiceProfile(e.target.value as any)}
                      >
                        <option value="TICARIFATURA" disabled={invoiceType === 'SALES' && taxpayerInfo?.isEInvoiceUser === false}>Ticari Fatura (Kabul/Red)</option>
                        <option value="TEMELFATURA" disabled={invoiceType === 'SALES' && taxpayerInfo?.isEInvoiceUser === false}>Temel Fatura (Doğrudan Kabul)</option>
                        <option value="EARSIVFATURA" disabled={invoiceType === 'SALES' && taxpayerInfo?.isEInvoiceUser === true}>e-Arşiv Fatura (Bireysel/GİB)</option>
                        <option value="IHRACAT" disabled={invoiceType === 'SALES' && taxpayerInfo?.isEInvoiceUser === false}>İhracat Faturası (GÇB)</option>
                        <option value="KAMU" disabled={invoiceType === 'SALES' && taxpayerInfo?.isEInvoiceUser === false}>Kamu Faturası</option>
                        <option value="HAL" disabled={invoiceType === 'SALES' && taxpayerInfo?.isEInvoiceUser === false}>Hal Faturası</option>
                        <option value="ILAC_TIBBICIHAZ" disabled={invoiceType === 'SALES' && taxpayerInfo?.isEInvoiceUser === false}>İlaç / Tıbbi Cihaz</option>
                        <option value="YATIRIMTESVIK" disabled={invoiceType === 'SALES' && taxpayerInfo?.isEInvoiceUser === false}>Yatırım Teşvik</option>
                        <option value="IDIS" disabled={invoiceType === 'SALES' && taxpayerInfo?.isEInvoiceUser === false}>İDİS (İnşaat Demiri İzleme)</option>
                        <option value="HKS" disabled={invoiceType === 'SALES' && taxpayerInfo?.isEInvoiceUser === false}>Hal Kayıt Sistemi (HKS)</option>
                      </select>
                    </div>
                  </div>
                )}

                                {invoiceProfile === 'IHRACAT' && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                    <div>
                      <label className="form-label">Gümrük Beyannamesi No</label>
                      <input type="text" className="form-input" aria-label="Gümrük Beyannamesi No" value={customsDeclarationNo} onChange={event => setCustomsDeclarationNo(event.target.value)} placeholder="Örn: 34GB2026000001" />
                    </div>
                    <div>
                      <label className="form-label">Alıcı Ülke Kodu (ISO)</label>
                      <input type="text" className="form-input" aria-label="Alıcı Ülke Kodu" maxLength={2} value={buyerCountryCode} onChange={event => setBuyerCountryCode(event.target.value.toUpperCase())} placeholder="DE" />
                    </div>
                  </div>
                )}

                {taxTab === 'DIGER' && (
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                    <div>
                      <label className="form-label">İrsaliye Yerine Geçer</label>
                      <select
                        className="form-select"
                        value={replacesDespatch ? 'EVET' : 'HAYIR'}
                        onChange={e => setReplacesDespatch(e.target.value === 'EVET')}
                      >
                        <option value="HAYIR">Hayır</option>
                        <option value="EVET">Evet</option>
                      </select>
                    </div>
                    <div>
                      <label className="form-label">ETTN No</label>
                      <input
                        type="text"
                        className="form-input"
                        value={ettnNo}
                        onChange={e => setEttnNo(e.target.value)}
                        placeholder="Otomatik (kaydederken üretilir)"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 2. TEVKİFAT, İSTİSNA, ÖZEL MATRAH, KONAKLAMA, SGK & DÖVİZ EK AYAR PANELİ (Şarta Bağlı) */}
          {(allowsWithholding(invoiceCategory) || allowsExemption(invoiceCategory) || invoiceCategory === 'OZELMATRAH' || invoiceCategory === 'KONAKLAMA' || invoiceCategory === 'SGK' || invoiceCategory === 'IHRACKAYITLI' || currency !== 'TRY') && (
            <div style={{ background: 'var(--success-bg)', border: '1px solid var(--success-border)', borderRadius: '8px', padding: '10px 14px', display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '12px' }}>
              {(allowsWithholding(invoiceCategory) || allowsExemption(invoiceCategory)) && (
                <div>Her ürün veya varyant için vergi kodunu ilgili fatura satırından seçin.</div>
              )}

              {/* 2026-10-12: Yeni GİB tipleri bilgi paneli (hesap mantığı değişmez;
                  tip `InvoiceTypeCode` alanına yazılır, KDV/matrah hesabı aynı kalır). */}
              {(invoiceCategory === 'OZELMATRAH' || invoiceCategory === 'KONAKLAMA' || invoiceCategory === 'SGK' || invoiceCategory === 'IHRACKAYITLI') && (
                <div className="form-group" style={{ margin: 0 }}>
                  <label className="form-label" style={{ color: 'var(--success-text)', fontWeight: 700 }}>
                    {invoiceCategory === 'OZELMATRAH' ? 'Özel Matrah' : invoiceCategory === 'KONAKLAMA' ? 'Konaklama Vergisi' : invoiceCategory === 'SGK' ? 'SGK' : 'İhraç Kayıtlı Teslim'}
                  </label>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', background: 'var(--bg-surface)', border: '1px solid var(--border-light)', borderRadius: '6px', padding: '8px 10px' }}>
                    {invoiceCategory === 'OZELMATRAH' && 'Bu ekran seçilen belge tipini kaydeder. Özel matrah için ayrı hesaplama alanı bulunmuyor.'}
                    {invoiceCategory === 'KONAKLAMA' && 'Bu ekran seçilen belge tipini kaydeder. Konaklama vergisi ayrıca hesaplanmaz.'}
                    {invoiceCategory === 'SGK' && 'GİB tipi "SGK" olarak işlenir. SGK kesintisi ayrıca hesaplanmaz, brüt tutar korunur.'}
                    {invoiceCategory === 'IHRACKAYITLI' && 'GİB tipi "İhraç Kayıtlı" olarak işlenir. İhracat istisnası ayrıca belge gerektirir.'}
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', gap: '8px' }}>
                <div className="form-group" style={{ flex: 1, margin: 0 }}>
                  <label className="form-label">Para Birimi</label>
                  <select
                    className="form-select"
                    value={currency}
                    disabled={items.length > 0 || pricingProducts} title={items.length ? 'Para birimini kalem eklemeden önce seçin.' : undefined} onChange={chooseCurrency}
                  >
                    <option value="TRY">TRY (Türk Lirası)</option>
                    <option value="USD">USD (Amerikan Doları)</option>
                    <option value="EUR">EUR (Euro)</option>
                    <option value="GBP">GBP (İngiliz Sterlini)</option>
                  </select>
                </div>
                {currency !== 'TRY' && (
                  <div className="form-group" style={{ width: '190px', margin: 0 }}>
                    <label className="form-label" htmlFor="invoice-exchange-rate">Kur (1 {currency} = TL){rateLoading ? ' — getiriliyor…' : ''}</label>
                    <div style={{ display: 'flex', gap: '4px' }}>
                      <input
                        id="invoice-exchange-rate"
                        type="number"
                        step="0.0001"
                        className="form-input"
                        value={exchangeRate}
                        aria-label="Döviz kuru" min="0.000001" onChange={e => {
                          invalidateRate();
                          currencyChosen.current = true;
                          setRateError('');
                          setRateInfo(null);
                          setExchangeRate(Number(e.target.value) || 0);
                        }}
                      />
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={retryDailyRate}
                        disabled={rateLoading}
                        title={`TCMB günlük ${invoiceType === 'PURCHASE' ? 'alış' : 'satış'} kurunu otomatik getir`}
                      >
                        {rateLoading ? '…' : 'Kuru Getir'}
                      </button>
                    </div>
                    {rateInfo && !rateError && rateLoading === false && (
                      <div role="status" style={{ fontSize: '10px', color: 'var(--success-text)', marginTop: '2px' }}>
                        Otomatik: TCMB {rateInfo.rateType === 'AlisKur' ? 'alış' : 'satış'} kuru{rateInfo.rateDate ? ` (${rateInfo.rateDate})` : ''}
                      </div>
                    )}
                  </div>
                )}
              </div>
              {currency !== 'TRY' && rateError && (
                <div role="alert" style={{
                  gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap',
                  padding: '8px 10px', borderRadius: '6px', fontSize: '12px',
                  background: 'var(--danger-bg, rgba(220,38,38,0.08))', border: '1px solid var(--danger)', color: 'var(--danger)',
                }}>
                  <AlertTriangle size={14} />
                  <span><b>Döviz kuru otomatik alınamadı:</b> {rateError} Kur elle girilebilir; kur olmadan dövizli fatura kaydedilemez.</span>
                  <button type="button" className="btn btn-secondary btn-sm" onClick={retryDailyRate} disabled={rateLoading}>
                    {rateLoading ? 'Deneniyor…' : 'Tekrar dene'}
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="form-group"><label className="form-label" htmlFor="invoice-price-basis">Yeni eklenecek ürünlerin fiyat kaynağı</label><select id="invoice-price-basis" className="form-select" value={priceBasis} disabled={pricingProducts} onChange={e=>setPriceBasis(e.target.value as PriceBasis)}>{priceBases.map(([id,label])=><option key={id} value={id}>{label}</option>)}</select><small>Dönemsel ortalama belge tarihinin ay başından itibaren hesaplanır. Fiziksel maliyet ürün kartında elle tanımlanır. Mevcut kalemler otomatik değiştirilmez. Ortalama ve maliyetler seçili depo, belge tarihi ve miktara göre kayıtlı hareketlerden hesaplanır.</small></div>
          {currency !== 'TRY' && <p role="status">Ürün fiyatı ve cari kayıt {currency} kalır. {invoiceType === 'SALES' ? <>Resmi satış faturası 1 {currency} = {exchangeRate || '—'} TL kuruyla TL hazırlanır.</> : 'Alış kaydının para birimi korunur.'}</p>}
          {officialTotal !== undefined && <p>Resmi fatura toplamı (TL): <strong>{formatFinanceAmount(officialTotal,'TRY')}</strong></p>}
          {/* 3. HIZLI BARKOD OKUYUCU VE ÜRÜN SEÇİM ÇUBUĞU */}
          <div style={{ background: 'var(--bg-surface-secondary)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '10px 14px', display: 'flex', gap: '10px', alignItems: 'center' }}>
            <form onSubmit={handleBarcodeScan} style={{ display: 'flex', gap: '8px', flex: 1 }}>
              <div style={{ position: 'relative', flex: 1 }}>
                <Barcode size={18} color="var(--text-muted)" style={{ position: 'absolute', left: '10px', top: '9px' }} />
                <input
                  ref={barcodeInputRef}
                  type="text"
                  className="form-input"
                  style={{ paddingLeft: '34px' }}
                  placeholder="Barkod okutun veya stok kodu yazıp Enter'a basın..."
                  value={quickBarcode}
                  onChange={e => setQuickBarcode(e.target.value)}
                />
              </div>
              <button type="submit" className="btn btn-secondary btn-sm">
                Barkodla Ekle
              </button>
            </form>

            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setIsProductSelectorOpen(true)}
              style={{ display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap' }}
            >
              <Package size={15} />
              <span>Ürünler Penceresi (F3)</span>
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setIsQuickProductOpen(true)}
              style={{ display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap' }}
            >
              <Plus size={15} />
              <span>+ Yeni Ürün (F4)</span>
            </button>
          </div>

          {/* 4. FATURA KALEMLERİ TABLOSU */}
          <div style={{ border: '1px solid var(--border-color)', borderRadius: '8px', overflowX: 'auto' }}>
            <table className="datagrid-table" style={{ width: '100%', minWidth: showTaxCodes ? '960px' : undefined, fontSize: '12px' }}>
              <thead>
                <tr>
                  <th style={{ width: '35px', textAlign: 'center' }}>#</th>
                  <th style={{ width: '100px' }}>Stok Kodu</th>
                  <th>Ürün / Hizmet Açıklaması</th>
                  <th style={{ width: '85px', textAlign: 'center' }}>Miktar</th>
                  <th style={{ width: '70px', textAlign: 'center' }}>Birim</th>
                  <th style={{ width: '135px', textAlign: 'right' }}>Birim Fiyat</th>
                  <th style={{ width: '70px', textAlign: 'center' }}>İsk %</th>
                  <th style={{ width: '70px', textAlign: 'center' }}>KDV %</th>
                  {showTaxCodes && <th style={{ width: '200px' }}>Vergi Kodu</th>}
                  <th style={{ width: '110px', textAlign: 'right' }}>Net Tutar</th>
                  <th style={{ width: '110px', textAlign: 'right' }}>{allowsWithholding(invoiceCategory) ? 'Ödenecek' : 'KDV Dahil'}</th>
                  <th style={{ width: '40px' }}></th>
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td colSpan={showTaxCodes ? 12 : 11} style={{ textAlign: 'center', padding: '36px', color: 'var(--text-muted)' }}>
                      <Package size={30} style={{ margin: '0 auto 8px auto', opacity: 0.5 }} />
                      <div style={{ fontWeight: 600 }}>Henüz fatura kalemi eklenmedi.</div>
                      <div style={{ fontSize: '11px', marginTop: '4px' }}>
                        Faturaya ürün eklemek için <strong>"Ürünler Penceresi (F3)"</strong> butonunu kullanın veya barkod okutun.
                      </div>
                    </td>
                  </tr>
                ) : (
                  calculatedItems.map((item, idx) => (
                    <tr key={idx}>
                      <td style={{ textAlign: 'center', color: 'var(--text-muted)' }}>{idx + 1}</td>
                      <td style={{ fontWeight: 600, color: 'var(--primary)', fontFamily: 'var(--font-mono)' }}>
                        {item.productCode}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{item.productName}</div>
                        {item.barcode && <div style={{ fontSize: '10px', color: 'var(--text-muted)' }}>Barkod: {item.barcode}</div>}
                        {item.trackLot && (
                          <input type="text" className="form-input" aria-label={`${item.productName} lot numarası`} placeholder="Lot No (zorunlu)"
                            style={{ marginTop: '4px', width: '100%', padding: '3px 6px', fontSize: '11px' }}
                            value={item.lotNo || ''} onChange={e => updateItem(idx, 'lotNo', e.target.value)} />
                        )}
                        {item.trackSerial && (
                          <textarea className="form-input" aria-label={`${item.productName} seri numaraları`} placeholder={`Seri No (${Number(item.quantity) || 1} adet, virgülle ayırın)`}
                            rows={1} style={{ marginTop: '4px', width: '100%', padding: '3px 6px', fontSize: '11px', resize: 'vertical' }}
                            value={(item.serialNumbers || []).join(', ')}
                            onChange={e => updateItem(idx, 'serialNumbers', e.target.value.split(/[,\n;]+/).map(v => v.trim()).filter(Boolean))} />
                        )}
                        {/* 2026-12-17: SERİ / LOT — son kullanma ve üretim tarihi
                            (Logo Cloud "Son Kullanma / Üretim Tarihi"; rapor SKT'sini bunlardan alır). */}
                        {(item.trackLot || item.trackSerial) && (
                          <div style={{ display: 'flex', gap: '4px', marginTop: '4px' }}>
                            <input type="date" className="form-input" aria-label={`${item.productName} son kullanma tarihi`} title="Son kullanma tarihi"
                              style={{ flex: 1, padding: '2px 4px', fontSize: '10px' }}
                              value={item.expiryDate || ''} onChange={e => updateItem(idx, 'expiryDate', e.target.value || undefined)} />
                            <input type="date" className="form-input" aria-label={`${item.productName} üretim tarihi`} title="Üretim tarihi"
                              style={{ flex: 1, padding: '2px 4px', fontSize: '10px' }}
                              value={item.productionDate || ''} onChange={e => updateItem(idx, 'productionDate', e.target.value || undefined)} />
                          </div>
                        )}
                      </td>
                      <td>
                        <QuantityInput
                          key={`${item.productId}:${item.variantId || ''}`}
                          unit={item.unit}
                          label={`${item.productName} miktarı`}
                          value={item.quantity}
                          onChange={value => updateItem(idx, 'quantity', value)}
                        />
                      </td>
                      <td style={{ textAlign: 'center' }}>{formatUnitLabel(item.unit, '')}</td>
                      <td>
                        <UnitPricePicker item={item} customerId={customerId} currency={currency} exchangeRate={exchangeRate} disabled={saving}
                          onSelect={price => setItems(rows => rows.map((row, i) => i === idx ? { ...row, ...price, priceOrigin: undefined } : row))}>
                          <input type="number" step="any" min="0" className="form-input"
                            aria-label={`${item.productName} fiyatı (${currency === 'TRY' ? 'TL' : currency} / ${formatUnitLabel(item.unit)})`}
                            style={{ width: '100%', padding: '4px', textAlign: 'right', fontSize: '12px' }}
                            value={item.unitPrice} onChange={e => updateItem(idx, 'unitPrice', e.target.value)} />
                        </UnitPricePicker>
                        {item.priceOrigin && <button type="button" className="btn btn-secondary" style={{fontSize:10}} onClick={()=>refreshItemPrice(idx)}>Fiyatı güncelle</button>}
                      </td>
                      <td>
                        {/* 2026-12-23 (D3): 5 kademe iskonto — kademeler kalan tutara sırayla.
                            İlk kademe her zaman görünür (eski görünüm korunur); 2-5 kademeler
                            `details` içinde (kapalıysa hiçbir şey değişmez). */}
                        <input
                          type="number"
                          min="0"
                          max="100"
                          className="form-input"
                          aria-label={`${item.productName} 1. iskonto %`}
                          style={{ width: '100%', padding: '4px', textAlign: 'center', fontSize: '12px' }}
                          value={item.discount1}
                          onChange={e => updateItem(idx, 'discount1', e.target.value)}
                        />
                        <details>
                          <summary style={{ fontSize: '9px', color: 'var(--text-muted)', cursor: 'pointer', listStyle: 'none' }}>
                            {[item.discount2, item.discount3, item.discount4, item.discount5].some(v => Number(v) > 0) ? '2-5. kademe ▾' : '+ kademe'}
                          </summary>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2px', marginTop: '2px' }}>
                            {([2, 3, 4, 5] as const).map((k) => {
                              const field = `discount${k}` as 'discount2' | 'discount3' | 'discount4' | 'discount5';
                              return (
                                <input key={k} type="number" min="0" max="100" className="form-input"
                                  aria-label={`${item.productName} ${k}. iskonto %`}
                                  title={`${k}. kademe iskonto %`}
                                  style={{ width: '100%', padding: '2px', textAlign: 'center', fontSize: '10px' }}
                                  value={(item as any)[field] ?? ''}
                                  placeholder={`${k}. %`}
                                  onChange={e => updateItem(idx, field, e.target.value)} />
                              );
                            })}
                          </div>
                        </details>
                      </td>
                      <td>
                        <select
                          className="form-select"
                          style={{ width: '100%', padding: '4px', textAlign: 'center', fontSize: '12px' }}
                          aria-label={`${idx + 1}. satır KDV oranı`}
                          value={item.vatRate}
                          onChange={e => updateItem(idx, 'vatRate', e.target.value)}
                        >
                          {!VAT_RATES.some(rate => rate === item.vatRate) && <option value={item.vatRate}>%{item.vatRate}</option>}
                          {VAT_RATES.map(rate => <option key={rate} value={rate}>%{rate}</option>)}
                        </select>
                      </td>
                      {showTaxCodes && <td>
                        <InvoiceLineTaxSelect category={invoiceCategory} line={item} row={idx + 1}
                          onChange={selection => setItems(previous => previous.map((current, index) =>
                            index === idx ? { ...current, ...selection } : current
                          ))} />
                      </td>}
                      <td style={{ textAlign: 'right', fontWeight: 600 }}>
                        {formatFinanceAmount(item.lineTotal, currency)}
                      </td>
                      <td style={{ textAlign: 'right', fontWeight: 700, color: 'var(--primary)' }}>
                        {formatFinanceAmount(item.lineGrandTotal, currency)}
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <button
                          type="button"
                          onClick={() => removeItem(idx)}
                          style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--danger-text)' }}
                          title="Satırı Sil"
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

          {/* 5. ÖDEME ŞEKLİ & DİP TOPLAMLAR ÖZETİ */}
          <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '14px', alignItems: 'flex-start' }}>
            <div style={{ background: 'var(--bg-surface-secondary)', border: '1px solid var(--border-color)', borderRadius: '8px', padding: '12px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div className="form-group">
                  <label className="form-label">Ödeme Şekli</label>
                  <select
                    className="form-select"
                    value={paymentType}
                    onChange={e => setPaymentType(e.target.value as any)}
                  >
                    <option value="OPEN_ACCOUNT">Açık Hesap (Vadeli Cari)</option>
                    <option value="CASH">Peşin Nakit (Kasa)</option>
                    <option value="CREDIT_CARD">Kredi Kartı (POS)</option>
                    <option value="BANK_TRANSFER">Banka Havalesi / EFT</option>
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Fatura Notu</label>
                  <input
                    type="text"
                    className="form-input"
                    placeholder="Faturada görünecek açıklama..."
                    value={notes}
                    onChange={e => setNotes(e.target.value)}
                  />
                </div>
                {/* 2026-10-17: Stok hareketinin yazılacağı depo. Seçilmezse
                    kaydetme engellenir (sunucu varsayılan seçmez). */}
                <div className="form-group" style={{ gridColumn: 'span 2' }}>
                  <label className="form-label required">Depo (Stok Hareketi)</label>
                  <select
                    className="form-select"
                    aria-label="Fatura deposu" value={warehouseId}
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
                  {warehouses.length === 0 && (
                    <div style={{ fontSize: '11px', color: 'var(--danger, #ef4444)', marginTop: '4px' }}>
                      Bu firma için tanımlı depo yok; fatura stok hareketi oluşturamaz.
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div style={{ border: '1px solid var(--border-color)', borderRadius: '8px', background: 'var(--bg-surface-secondary)', padding: '12px 16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', fontSize: '13px' }}>
                <span style={{ color: 'var(--text-muted)' }}>Ara Toplam (Net):</span>
                <strong>{formatFinanceAmount(subTotal, currency)}</strong>
              </div>
              {totalDiscount > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', fontSize: '13px', color: 'var(--danger-text)' }}>
                  <span>Toplam İskonto:</span>
                  <strong>-{formatFinanceAmount(totalDiscount, currency)}</strong>
                </div>
              )}
              {totalOtv > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', fontSize: '13px' }}>
                  <span>Toplam ÖTV</span>
                  <strong>{formatFinanceAmount(totalOtv, currency)}</strong>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', fontSize: '13px' }}>
                <span style={{ color: 'var(--text-muted)' }}>Hesaplanan KDV:</span>
                <strong>{formatFinanceAmount(totalVat, currency)}</strong>
              </div>
              {totalWithholding > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', fontSize: '13px', color: 'var(--warning-text)' }}>
                  <span>Tevkifat Tutarı</span>
                  <strong>-{formatFinanceAmount(totalWithholding, currency)}</strong>
                </div>
              )}
              {totalWithholding > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontSize: '13px' }}>
                  <span style={{ color: 'var(--text-muted)' }}>Ödenecek KDV:</span>
                  <strong>{formatFinanceAmount(payableVat, currency)}</strong>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '18px', fontWeight: 800, borderTop: '2px solid var(--border-color)', paddingTop: '8px' }}>
                <span>GENEL TOPLAM:</span>
                <span style={{ color: 'var(--primary)' }}>{formatFinanceAmount(grandTotal, currency)}</span>
              </div>
            </div>
          </div>
        </div>
      </Modal>

      {/* MERKEZİ CARİ SEÇİM MODALI */}
      <CustomerSelectorModal
        isOpen={isCustomerSelectorOpen}
        onClose={() => setIsCustomerSelectorOpen(false)}
        onSelect={handleSelectCustomer}
        filterType={invoiceType === 'PURCHASE' ? 'SUPPLIER' : 'CUSTOMER'}
      />

      {/* MERKEZİ ÜRÜN SEÇİM MODALI */}
      <ProductSelectorModal
        isOpen={isProductSelectorOpen}
        onClose={() => setIsProductSelectorOpen(false)}
        onSelect={handleAddProductToItems}
        onSelectMany={handleAddProductsToItems}
        priceType={invoiceType === 'PURCHASE' ? 'PURCHASE' : 'SALE'}
        priceCurrency={currency}
        pricingDate={date}
      />

      {/* HIZLI YENİ CARİ EKLEME MODALI */}
      <QuickCustomerCreateModal
        isOpen={isQuickCustomerOpen}
        onClose={() => setIsQuickCustomerOpen(false)}
        onCustomerCreated={handleSelectCustomer}
      />

      {/* HIZLI YENİ ÜRÜN EKLEME MODALI */}
      <QuickProductCreateModal
        isOpen={isQuickProductOpen}
        onClose={() => setIsQuickProductOpen(false)}
        onProductCreated={handleAddProductToItems}
      />
    </>
  );
};
