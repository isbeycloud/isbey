import type { AppView, RibbonTab } from '../context/AppContext';

export type NavigationCommand = { id: string; title: string; description: string; view: AppView; tab: RibbonTab; keywords: string;
  action?: 'customer' | 'product' | 'salesInvoice' | 'purchaseInvoice' | 'collection' | 'payment' | 'expense'; permissionModule?: string;
  /** Hedef ekranın alt sekmesi (useWorkspacePreference adı + değeri). Navigasyondan önce yazılır. */
  preference?: { name: string; value: string } };

export const navigationCommands: NavigationCommand[] = [
  { id: 'user-accounts', title: 'Kullanıcı Hesapları', description: 'İletişim, şifre işlemleri ve kullanıcı yetkileri', view: 'kullanici-hesaplari', tab: 'AYARLAR', keywords: 'kullanici hesap sifre parola eposta e-posta email mail telefon profil roller yetkiler' },
  { id: 'debt-tracking', title: 'Alacak / Borç Takibi', description: 'Cari net bakiyeler, takip tarihleri, ödeme sözleri ve uyarılar', view: 'borc-takibi', tab: 'CARI', keywords: 'alacak borc vade takip hatirlatma uyari geciken odeme sozu tahsilat' },
  { id: 'new-sales', title: 'Yeni Satış Faturası', description: 'Müşteriye satış faturası hazırlayın', view: 'satis', tab: 'SATIS', keywords: 'fatura kes satıs yeni belge', action: 'salesInvoice', permissionModule: 'SALES' },
  { id: 'new-customer', title: 'Yeni Cari', description: 'Müşteri veya tedarikçi kartı açın', view: 'cari', tab: 'CARI', keywords: 'musteri ekle tedarikci kart cari hesap', action: 'customer', permissionModule: 'CUSTOMERS' },
  { id: 'new-product', title: 'Yeni Ürün', description: 'Stok kartı ve barkod tanımlayın', view: 'stok', tab: 'STOK', keywords: 'stok malzeme ekle barkod', action: 'product', permissionModule: 'STOCK' },
  { id: 'collection', title: 'Tahsilat Ekle', description: 'Müşteriden alınan ödemeyi kaydedin', view: 'kasa', tab: 'KASA_BANKA', keywords: 'tahsilat alacak para al nakit', action: 'collection', permissionModule: 'COLLECTIONS' },
  { id: 'payment', title: 'Ödeme Ekle', description: 'Yapılan ödemeyi kaydedin', view: 'kasa', tab: 'KASA_BANKA', keywords: 'odeme borc para ver gider', action: 'payment', permissionModule: 'COLLECTIONS' },
  { id: 'new-purchase', title: 'Yeni Alış Faturası', description: 'Tedarikçi alış faturasını hazırlayın', view: 'alis', tab: 'ALIS', keywords: 'alis fatura tedarikci giris', action: 'purchaseInvoice', permissionModule: 'PURCHASES' },
  { id: 'new-expense', title: 'Yeni Gider', description: 'Masraf veya gider fişi ekleyin', view: 'gider', tab: 'GIDER', keywords: 'masraf fis harcama', action: 'expense', permissionModule: 'GIDER' },
  { id: 'home', title: 'Ana Sayfa', description: 'Günlük özet ve bekleyen işler', view: 'dashboard', tab: 'ANASAYFA', keywords: 'dashboard ozet yonetim baslangic' },
  { id: 'customers', title: 'Cari Hesaplar', description: 'Müşteri, tedarikçi, bakiye ve ekstre', view: 'cari', tab: 'CARI', keywords: 'musteri tedarikci hesap borc alacak ekstre' },
  { id: 'stock', title: 'Stok ve Ürünler', description: 'Ürünler, barkod ve depo durumu', view: 'stok', tab: 'STOK', keywords: 'stok urun depo malzeme envanter' },
  { id: 'sales', title: 'Satış Faturaları', description: 'Satış faturalarını inceleyin', view: 'satis', tab: 'SATIS', keywords: 'satis fatura belgeler' },
  { id: 'purchases', title: 'Alış Faturaları', description: 'Alış faturalarını inceleyin', view: 'alis', tab: 'ALIS', keywords: 'alis fatura tedarikci' },
  { id: 'pos', title: 'Hızlı Satış (POS)', description: 'Barkodlu satış ve yazar kasa bağlantı ayarları', view: 'pos', tab: 'SATIS', keywords: 'pos perakende beko yazar kasa cihaz baglanti' },
  { id: 'incoming', title: 'Gelen e-Belgeler', description: 'Gelen faturaları ve irsaliyeleri inceleyin', view: 'gelen-belgeler', tab: 'ALIS', keywords: 'gelen belge efatura earsiv e-fatura e-arsiv' },
  { id: 'quotes', title: 'Teklif ve Sipariş', description: 'Teklifleri ve siparişleri takip edin', view: 'teklif', tab: 'TEKLIF', keywords: 'teklif siparis satis fiyat' },
  { id: 'waybills', title: 'İrsaliyeler', description: 'Sevk ve alış irsaliyeleri', view: 'irsaliye', tab: 'IRSALIYE', keywords: 'irsaliye sevkiyat e-irsaliye' },
  { id: 'expenses', title: 'Giderler', description: 'Masrafları ve şirket harcamalarını takip edin', view: 'gider', tab: 'GIDER', keywords: 'gider masraf harcama' },
  { id: 'cash', title: 'Nakit / POS', description: 'Kasa hareketleri, POS hesapları ve para üstü', view: 'kasa', tab: 'KASA_BANKA', keywords: 'kasa nakit pos tahsilat odeme para ustu hesaplama' },
  { id: 'banks', title: 'Banka ve Kredi Kartları', description: 'Banka hesapları, şirket kredi kartları ve harcama takibi', view: 'banka', tab: 'KASA_BANKA', keywords: 'banka hesap hareket havale eft kredi kart karttan harcama ekstre' },
  { id: 'reports', title: 'Raporlar', description: 'Mevcut raporları açın', view: 'raporlar', tab: 'RAPORLAR', keywords: 'rapor ozet analiz' },
  { id: 'companies', title: 'Müşteri & Firmalar', description: 'Firma bilgileri, kullanıcılar ve paket yönetimi', view: 'companies', tab: 'AYARLAR', keywords: 'musteri firma sirket paket ucret ucretsiz kullanici' },
  { id: 'portfolio', title: 'Hızlı Bilişim', description: 'Müşteri havuzu, aktarım ve hizmet başvuruları', view: 'hizlibilisim', tab: 'AYARLAR', keywords: 'musteri portfoy hizli bilisim aktarim basvuru' },
  { id: 'platform', title: 'Platform Ayarları', description: 'Paket tarifeleri ve sanal POS hazırlığı', view: 'platform-admin', tab: 'AYARLAR', keywords: 'platform garanti sanal pos paket tarife' },
  { id: 'subscription', title: 'Abonelik ve Paketler', description: 'Abonelik durumu ve paket önizlemesi', view: 'customer-billing', tab: 'AYARLAR', keywords: 'abonelik paket faturalama satin alma kontor' },
  { id: 'settings', title: 'Ayarlar', description: 'Firma ayarları ve belge tasarımları', view: 'ayarlar', tab: 'AYARLAR', keywords: 'ayar belge tasarim sablon numarator' },
  { id: 'documents', title: 'Dijital Arşiv', description: 'Belge yükleme ve arşiv', view: 'documents', tab: 'AYARLAR', keywords: 'belge yukle arsiv dosya' },
  { id: 'ai', title: 'AI Asistan', description: 'Muhasebe asistanını açın', view: 'ai-merkezi', tab: 'AI_ASISTAN', keywords: 'yapay zeka asistan muhasebe' },
  { id: 'approvals', title: 'Onay Bekleyen İşlemler', description: 'İşlem onaylarını inceleyin', view: 'approvals', tab: 'AYARLAR', keywords: 'onay finansal islem bekleyen' },
  { id: 'tasks', title: 'Görev Yönetimi', description: 'Görevleri ve ortak çalışmaları açın', view: 'tasks', tab: 'AYARLAR', keywords: 'gorev calisma workspace' },
  { id: 'forecast', title: 'Nakit Akış Tahmini', description: 'Nakit tahmin ekranını açın', view: 'nakit-tahmin', tab: 'AI_ASISTAN', keywords: 'nakit akis tahmin finans' },
  { id: 'portal', title: 'Firma Sahibi Portalı', description: 'Firma sahibi görünümünü açın', view: 'client-portal', tab: 'AYARLAR', keywords: 'firma sahibi musteri portal' },
  { id: 'support', title: 'Destek Masası', description: 'Teknik ekiple yazışın ve ekran görüntüsü paylaşın', view: 'support', tab: 'AYARLAR', keywords: 'yardim teknik destek mesaj talep ekran resmi' },
  { id: 'knowledge', title: 'Bilgi Bankası', description: 'Kullanım kılavuzları ve yardım', view: 'support-center', tab: 'AYARLAR', keywords: 'yardim nasil kullanirim' },
  { id: 'activity-logs', title: 'Kullanıcı İzleme', description: 'İşlem geçmişi ve denetim kayıtları', view: 'activity-logs', tab: 'AYARLAR', keywords: 'kullanici izleme denetim audit log kuyruk' },
  // 2026-12-17: Logo Cloud uyarlaması ekranları — komut paletinden erişim.
  { id: 'stock-count-variance', title: 'Sayım Farkı Fişleri', description: 'Tamamlanmış sayımdan fark fişi üretin', view: 'stok', tab: 'STOK', keywords: 'sayim fark fis stok envanter duzeltme giris cikis', preference: { name: 'stock-tab', value: 'COUNT_VARIANCE' } },
  { id: 'stock-serial-lot', title: 'Seri / Lot Raporu', description: 'Lot bakiyeleri ve stoktaki seri numaraları', view: 'stok', tab: 'STOK', keywords: 'seri lot numara bakiye son kullanma', preference: { name: 'stock-tab', value: 'SERIAL_LOT' } },
  { id: 'stock-taxonomy', title: 'Kategoriler', description: 'Ürün kategorileri ve grupları', view: 'stok', tab: 'STOK', keywords: 'kategori grup siniflandirma', preference: { name: 'stock-tab', value: 'TAXONOMY' } },
  { id: 'stock-brands', title: 'Markalar', description: 'Ürün markaları ve toplu yeniden adlandırma', view: 'stok', tab: 'STOK', keywords: 'marka markalar brend', preference: { name: 'stock-tab', value: 'BRANDS' } },
  { id: 'stock-recipes', title: 'Reçete (BOM)', description: 'Ürün ağacı: bileşenler ve üretim ihtiyacı', view: 'stok', tab: 'STOK', keywords: 'recete bom uretim mamul bilesen hammadde patlatma', preference: { name: 'stock-tab', value: 'RECIPES' } },
  { id: 'finance-letters', title: 'Teminat Mektupları', description: 'Alınan ve verilen teminat mektupları', view: 'kasa', tab: 'KASA_BANKA', keywords: 'teminat mektup mektubu banka garanti', preference: { name: 'finance-overview', value: 'letters' } },
  { id: 'finance-installments', title: 'Taksit Planları', description: 'Ödeme ve tahsilat taksit planları', view: 'kasa', tab: 'KASA_BANKA', keywords: 'taksit plan odeme tahsilat vade', preference: { name: 'finance-overview', value: 'installments' } },
  { id: 'finance-payment-orders', title: 'Ödeme Emri Fişleri', description: 'Ödeme emri fişi ve ödeme planı', view: 'kasa', tab: 'KASA_BANKA', keywords: 'odeme emri fis plan odeme talimati', preference: { name: 'finance-overview', value: 'payment-orders' } },
  { id: 'finance-reconciliation', title: 'Mutabakat Beyanları', description: 'Cari mutabakat beyanı (e-Mutabakat) oluştur ve gönder', view: 'kasa', tab: 'KASA_BANKA', keywords: 'mutabakat e-mutabakat beyan cari onay itiraz', preference: { name: 'finance-overview', value: 'reconciliation' } },
  { id: 'customer-balance-closing', title: 'Cari Bakiye Kapama', description: 'Borç ve alacak hareketlerini eşleştirin', view: 'cari', tab: 'CARI', keywords: 'bakiye kapama mahsup eslestirme borc alacak' },
  { id: 'report-extra', title: 'Stok Envanteri ve Tahsilat Analizi', description: 'Envanter, tahsilat analizi ve çek-senet durum listesi', view: 'raporlar', tab: 'RAPORLAR', keywords: 'envanter tahsilat analiz cek senet durum raporu', preference: { name: 'report-section', value: 'extra' } },
  { id: 'report-costing', title: 'Maliyet ve Kârlılık Raporu', description: 'FIFO, LIFO, ortalama maliyet, SMM ve kârlılık', view: 'raporlar', tab: 'RAPORLAR', keywords: 'maliyet karli smm fifo lifo ortalama rapor', preference: { name: 'report-section', value: 'costing' } },
];

export const normalizeNavigationSearch = (value: string) => value.toLocaleLowerCase('tr-TR').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').trim();
const createCodes: Record<string, string> = { CUSTOMERS: 'customers.create', STOCK: 'products.create', SALES: 'invoices.create', PURCHASES: 'invoices.create', COLLECTIONS: 'collections.create', GIDER: 'expenses.create' };

export function canCreateNavigationAction(module: string, canAdd: boolean, codes?: readonly string[]) {
  const code = createCodes[module];
  return !!code && canAdd && (!codes || codes.some(value => value === '*' || value === code || value === code.split('.')[0] + '.*'));
}

export function findNavigationCommands(query: string, canAccess: (view: string) => boolean, canCreate: (module: string) => boolean) {
  const words = normalizeNavigationSearch(query).split(/\s+/).filter(Boolean);
  return navigationCommands.filter(item => canAccess(item.view) && (!item.action || canCreate(item.permissionModule!)))
    .filter(item => { const text = normalizeNavigationSearch(`${item.title} ${item.description} ${item.keywords}`); return words.every(word => text.includes(word)); });
}
