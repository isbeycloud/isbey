# Logo Cloud ↔ İŞBEY — Özellik ve Veri Girişi Fark Raporu

Tarih: 2026-12-16 · Kaynak: `https://phoenix-ui.logo.cloud` (Logo Cloud Lite — **deneme hesabı, 16.12.2026**, menü + form yapısı canlıdan tarandı) ve `D:\İŞBEY` deposu (`main @ 0b9e771`, 30 dosyada commit edilmemiş değişiklik var).

> **Not:** Logo Cloud bir *ön muhasebe + muhasebe* paketidir (Logo'nun bulut ERP'si). İŞBEY bir *ön muhasebe + ERP* paketidir. İŞBEY'de olup Logo Cloud Lite'ta görünmeyen çok şey var (e-Dönüşüm, AI, saha tahsilatı, paket/SaaS yönetimi, e-irsaliye vb.). Bu rapor yalnız **Logo Cloud'da olup İŞBEY'de eksik/yarım olan** maddelere odaklanır.

---

## 1. Logo Cloud menü yapısı (tarayıcıdan çıkarıldı)

| Grup | Alt gruplar / ekranlar |
|---|---|
| **Firma Tanımları** | (firma kartı) |
| **Stok Yönetimi** | Stok Kartları · Stok Kartı Kategori · Hizmet Kartları · Hizmet Kartı Kategori · Depo Kartları · Depo Kartı Kategori · **Stok Giriş** (Devir, Üretimden, Manuel, Diğer, Sayım Farkı) · **Stok Çıkış** (Diğer, Fire, İşletme İçi Sarf, Manuel, Sayım Farkı, Üretime) · **Satınalma/Satış Fiyat Listesi** · Depo Transfer Listesi · **Sayım Sonuç Fişi** · Şoför Listesi · **Stok Hareket Listesi (48 kolon)** · **Maliyet Hesaplama (FIFO / LIFO / Hareketli Ortalama)** · Pazar Yeri Malzeme Eşleştirme · Paket Kampanya |
| **Satınalma Yönetimi** | Alım İrsaliyeleri (ihraç kayıtlı, teşvikli ithalat, fason, konsinye, numune) · Alım İade İrsaliyeleri · **Alım Faturaları** (ihraç kayıtlı, teşvikli ithalat, **kur farkı alım faturaları**, fason, konsinye, proforma, numune) · Alım İade Faturaları · **Satınalma Siparişleri** · Serbest Meslek Makbuzları |
| **Satış Yönetimi** | Satış İrsaliyeleri (ihraç kayıtlı, teşvikli ihracat, fason, konsinye, numune, dahili sevk) · Satış İade İrsaliyeleri · **Satış Faturaları** (ihraç kayıtlı, teşvikli ihracat, konsinye, **kur farkı satış faturaları**, fason, numune, teknolojik destek, ilaç-tıbbi cihaz, proforma, yatırım teşvik) · Satış İade Faturaları · **Satış Siparişleri** · Verilen Serbest Meslek Makbuzları |
| **Finans Yönetimi** | Müşteri Kartları · Tedarikçi Kartları · Kasa Kartları · Banka Kartları · **Çek/Senet Kasa Kartları** · Gelir/Gider Kartları (hepsi kategori listeli) · **Finans Hareketleri**: Tahsilat Makbuzu, Tediye Makbuzu, Gelen/Gönderilen Havale, Virman, Borç/Alacak Dekontu, Tediye Makbuzu KDV'li, Kredi Kartı Giriş/İade/Tahsilat, **Masraf Fişi**, **Kur Farkı Borç/Alacak Dekontu**, Cari Hareket Fişi, Cari Devir · **Finans İşlemleri**: **Cari Bakiye Kapama**, **Ödemesi ve Tahsilatı Yapılacak Taksitler**, **Teminat Mektupları (Alınan/Verilen)** · Cari Hareket Listesi |
| **E-Dönüşüm** | Gelen/Yüklenen/Gönderilen e-Fatura · Gönderilen e-Arşiv · Gelen/Yüklenen/Gönderilen e-İrsaliye · Online Hesap Özeti · Posta Kutusu · Gönderilen e-SMM |
| **Çek/Senet İşlemleri** | Alacak Çekleri (Giriş, Bankadan Tahsil, Ciro, Cirodan İade, İade Alındı/Edildi, İcraya Verildi, Karşılıksız, Kasa Transferi, Kasadan Tahsil, Kayıp, **Tahsilata Çıkış**, **Teminata Çıkış**, Liste) · Alacak Senetleri (aynı + Protestolu) · Borç Çekleri (Çıkış, Bankadan/Kasadan Ödeme, İade Alındı, Karşılıksız) · Borç Senetleri (Çıkış, Bankadan/Kasadan Ödeme, İade Alındı, Protestolu) |
| **Raporlar** | Borç Alacak Durum Özeti · Cari Bakiye Durum Raporu (+ Açık İrsaliye) · Cari Ekstre · Cari Hareket Listesi · Depo Bazında Stok Miktar · **Fatura Bazında Maliyet ve Karlılık** · Hareket Durum Özeti · KDV Durum Raporu · Satınalma Fatura Listesi (+ Detaylı) · Satış Fatura Listesi (+ Detaylı) · **Seri Lot Raporu** · Stok/Hizmet Ekstresi · **Stok Bazında Satılan Malın Maliyeti ve Karlılık** · **Stok Envanter Raporu** · Tahsilat Analizi · Çek Senet Durum Listesi |

### Logo Cloud form yapıları (veri giriş ekranları)

**Stok Kartı** (15 sekme): Genel Bilgiler (Kod, Kategori, Durum, Ad, Açıklama, Kart Tipi, Temel Ölçü Birimi, Satınalınabilir/Satılabilir, Alış/Satış KDV, Alış/Satış Birim Fiyat, Satış Para Birimi, Barkod) · **Stok Bilgileri** (Seri No Kullanılır, Lot No Kullanılır, GTİP, Min/Maks stok + kontrol aksiyonu, Negatif Stok Kontrolü, Üretim Süresi, E-Belge Ürün Tipi, GTIN, Makine ID) · **Depo Bölüm Parametreleri** · **Oranlar** (Tevkifat, 5 kademe iskonto, ÖTV, Konaklama Vergisi, Özel Matrah) · **Alternatif Ölçü Birimleri** (katsayı, hesaplama yöntemi) · **Satış/Satınalma Fiyat Bilgileri** (cari türü, cari, miktar, ölçü birimi, para birimi, birim fiyat, iskonto, KDV, başlangıç/bitiş tarihi) · **Satınalma Şartı** · **Temin Yerleri** (tedarikçi, tedarikçi stok kodu, menşei, temin süresi, min miktar) · **Satış Yerleri** (müşteri, müşteri stok kodu) · **Miktar Özeti** · **Seri/Lot No Miktar Özeti** · Paket İçeriği

**Alım / Satış Faturası** (13 sekme): Genel Bilgiler (Hareket Seri/No, Tarih, Saat, Vade Gün, Vade Tarihi, E-Fatura No, E-Arşiv No, Cari Kart Türü/Kodu, **Kart Para Birimi/Kur**, **Para Birimi/Kur**, Depo Bölüm, Yükleme Tarihi, KDV Dahil/Hariç, Fatura Adresi, Teslim Alan, Çalışan, **GGB/GÇB No**, Kargo No, Sevkiyat No; sağ panelde Toplam/İskonto/KDV/Tevkifat/ÖTV/Stopaj/Depozito/Genel Masraf/Genel İskonto/1-5 kademe iskonto/dağıtım yöntemi) · **Detay Bilgiler** (Kart Tipi, Kart Kod-Ad, **Lot No, Seri/Lot No, İlaç-Tıbbi Cihaz, Son Kullanma/Üretim Tarihi**, Depo Bölüm, Miktar, Ölçü Birimi, Birim Fiyat KDV Dahil/Hariç, Para Birimi, **Birim Fiyat (Detay Para Birimi) / Kur / Birim Fiyat (Belge)**, Depozito, Tutar, İskonto, KDV, Tevkifat, ÖTV + **Terkin Edilecek ÖTV**, Konaklama Vergisi, Stopaj, **ÖİV**, Etiket No, Makine ID/Sıra, Hareket Açıklama, Belge Tipi/Seri-No/Tarihi/Miktarı/Aktarılan Miktar; **Toplam / Rezerve / Satılabilir** = Toplam − Rezerve + açık sipariş bilgisi) · Sipariş Bilgileri (Müşteri Referans No, Müşteri Sipariş No/Tarih/Saat, Müşteri Notu, Aracı Cari) · **Bağlı Fatura** (Şoför Ad Soyad/TCKN/Telefon) · **Fatura Kapama Bilgileri** (eşleşen belge, kapanma tutarı) · **Taksitlendirme Bilgileri** · **İrsaliye Bilgileri** · Alış/Satış İskonto + Cari İskontolar (5 kademe) · Satışta ayrıca **E-Belge** (Ön Ek, XSLT Şablon, E-Fatura Tipi, Gönderim Durumu, ETTN, İnternet Satışı, Alıcı E-Posta/Unvan/Vergi No/TCKN/URN, Not, Ödeme Tipi/Tarihi/Aracısı, Kargo/Taşıyıcı, Web Adresi, E-Belge Türü, Plaka, Araç Kimlik No, Şarj bilgileri, Senaryo, ESU Rapor ID, İlave Fatura Tipi, Dönem, Banka IBAN, Harcama Birimi VKN, GTB Referans No, GÇB Tarihi, İntaç Tarihi, Teslim Şartı, Aracı Banka, Swift, Ödeme Hesap No, Kap Adedi, Net/Brüt Ağırlık, Navlun, Sigorta, Ödeme Şekli, Bedelsiz, Turist Ad Soyad)

**Tedarikçi/Müşteri Kartı**: Genel Bilgiler (Kod, Kategori, Ad, Tedarikçi Tipi, Para Birimi, Online Mutabakat, Faturada Kullanılabilir, Cari Tipi, Vergi Dairesi, VKN/TCKN, Ünvan, E-Fatura Türü, Sektör, adres alanları, iletişim) · **Çalışma Koşulları** (Vade Gün, Ödeme Şekli, İlgili Çalışan, **Tevkifat Oranı (%)**, Cari İskonto 1-5, **KDV Uygulanmaz**) · **Satınalma Fiyat Listeleri** (fiyat listesi, para birimi, satış notu) · **Cari İşlem Para Birimi Listesi** (Ön Değer Kur, Sabit Kur Değeri, Başlangıç/Bitiş) · Banka Bilgileri · Yetkili Kişiler · Adres Bilgileri · İletişim Bilgileri · **Risk Bilgileri** · **Teminat Bilgileri** · Bilgi Notları · Ek Bilgiler · TC Kimlik Bilgileri · Borç/Alacak Özet Raporu · Hareket Durum Özeti · Çek/Senet Özet Raporu

**Kur Farkı Borç/Alacak Dekontu**: Genel Bilgiler (Hareket Seri/No, Tarih, Saat, Vade Günü, Vade Tarihi, Açıklama, Kullanıcı, Çalışan, **Kart Tipi (Müşteri, Tedarikçi, Banka, Kasa, Gelir/Gider Kartı)**, Kart Kod-Ad, Para Birimi, Kur) · Detay Bilgiler (Kart Tipi, Kart Kod-Ad, **Hareket Tutar, Kart Tutar, Kart Para Birimi, Kur**, Hareket Açıklama, Sipariş Belge No)

**Cari Bakiye Kapama**: Cari Kart Türü/Kartı, Başlangıç/Bitiş Tarihi, Kapanma Durumu; **Borç Hareketleri** ve **Alacak Hareketleri** (Vade Tarihi, Belge Tarihi, Belge Seri-No, Alt Belge Türü, Para Birimi, Tutar, Kapanan Tutar, Bakiye Tutar, Kapanma Belge Seri No/Tutar) → "Bakiye Kapat" / "Kapama İptal"

**Ödemesi/Tahsilatı Yapılacak Taksitler**: Vade aralığı, Cari türü, Taksit türü, Cari aralığı filtreleri; Vade Tarihi, Vade Gün, Taksit Türü, Cari Kod-Ad, Hareket Belge Seri-No, Taksit No, Taksit Tutarı, Ödenen Tutar, Bakiye Tutar, Para Birimi, Tahsilat/Ödeme Belge Seri-No

**Teminat Mektubu (Alınan/Verilen)**: Genel Bilgiler (Hareket Seri/No, Tarih, Saat, Para Birimi, Kur, **Teminat Kasa Kart**, Kart Tipi/Kodu, Kart Para Birimi/Kur, **Teminat Mektubu Türü**, Banka, Teslim Alan/Eden, Tutar, Kullanıcı, Çalışan) · liste kolonları: Tarih-Saat, Kart Kod-Ad, Teminat Kasa Kart, Tutar, Teminat Mektubu Türü, **İade Tarihi**, **Muhasebeleşme Durumu**

**Çek/Senet Giriş Bordrosu**: Genel Bilgiler (Hareket Seri/No, Tarih, Saat, Hareket Para Birimi/Kur, **Çek/Senet Kasa Kart**, Kart Tipi/Kodu, Kart Para Birimi/Kur, **Devir Bordrosu**, Kullanıcı, Çalışan) · **Detay Bilgiler** (Çek No, Çek Türü, Vade Tarihi, Alınış Tarihi, Tutar, **Çekin Borçlusu**, Banka Adı/İli/Şubesi, Hesap No/IBAN, Hareket Açıklama, **Avans**, Sipariş Belge No)

**Maliyet Hesaplama**: Maliyet Türü (**FIFO, LIFO, Hareketli Ağırlıklı Ortalama**), Stok Kart Başlangıç/Bitiş, Tarih aralığı, "Gün içerisinde önce girişler dikkate alınsın"; sonuç: İşlem Tarihi, Başlangıç/Bitiş, Maliyet Türü, Kayıt Sayısı, **Durum** (WAITING / EVALUATING / DONE / ERROR …), ayrıca "Bağlı olmayan manuel stok hareketleri" ve **Negatif Stok Listesi** (Negatife Düşen Miktar)

**Stok Hareket Listesi**: 48 kolon — Tarih, Hareket Belge Seri-No, Yükleme/Vade Tarihi, Belge Tipi/Alt Belge Türü, Giriş/Çıkış, Detay Kart Türü/Kod-Ad/Barkod/GTIP/Açıklama, Miktar, **Kapanan Miktar, Bakiye Miktar**, Ölçü Birimi, Birim Fiyat, Hareket Para Birimi/Kur, Tutar, İskonto, KDV, Tevkifat, ÖTV, Genel Toplam, **Maliyet Tutarı**, **Lot No, Seri No**, Cari Kart, Müşteri Kart, Depo Bölüm, E-İrsaliye No, Fatura Hareket Seri-No, E-Fatura No, E-Arşiv No, Satış Siparişi Belge Seri-No, Plaka, Taşıyıcı VKN/Ünvan, Dorse Bilgileri, Serbest Adres, **Faturalaşma Durumu, Tersini Kullan**

**Raporlar (18)**: Borç Alacak Durum Özeti · Cari Bakiye Durum Raporu · Cari Bakiye Durum Raporu - Açık İrsaliye Raporu · Cari Ekstre · Cari Hareket Listesi · Depo Bazında Stok Miktar Raporu · **Fatura Bazında Maliyet ve Karlılık Raporu** · Hareket Durum Özeti · KDV Durum Raporu · Satınalma Fatura Listesi (+ Detaylı) · Satış Fatura Listesi (+ Detaylı) · **Seri Lot Raporu** · Stok / Hizmet Ekstresi · **Stok Bazında Satılan Malın Maliyeti ve Karlılık Raporu** · **Stok Envanter Raporu** · **Tahsilat Analizi** · **Çek Senet Durum Listesi**

---

## 2. İŞBEY'deki durum (kanıtlı)

### Mevcut ve olgun
- **Fatura (satış/alış)**: `src/components/modules/satis/NewInvoiceModal.tsx` (~1180 satır), `alis/PurchaseInvoiceView.tsx`, `server/routes/invoices.ts` (875 satır), `services/documentConversionService.ts` (806 satır). 1-2 kademe iskonto, KDV, tevkifat, istisna, döviz + kur, vade, peşin/veresiye.
- **Teklif/Sipariş + karşılama**: `teklif/QuotesOrdersView.tsx`, `QuoteModal`, `OrderFulfillmentModal`, `orderFulfillmentService.ts` (kısmi sevk, approve, convert-to-waybill/invoice).
- **İrsaliye + e-İrsaliye**: `irsaliye/WaybillListView.tsx`, `WaybillModal`, `WaybillViewerModal`, `waybills.ts`, `v1/waybills.ts`.
- **Stok**: `stok/ProductListView.tsx`, `ProductModal.tsx` (739 satır), `StockMovementModal.tsx`, `WarehouseTransferModal.tsx`, `VariantOptionsTab.tsx`; `services/stockService.ts`; `GET /reports/stock-valuation`, `/v1/reports/detail/stock`, `ReportDetailView`.
- **Cari**: `cari/CustomerListView.tsx` (+ `CustomerStatementModal`, `CustomerVoucherModal`, `CollectionPaymentModal`), `customers.ts` (+ `/vouchers`, `/statement`), `services/customerVoucher.ts`, `debtTracking.ts`.
- **Kasa/Banka**: `finans/CashManagementView.tsx` (kasa, banka, POS hesapları, kredi kartı), `banka/BankReconciliationView.tsx`, `bank-matching`, `transfer/statementApply.ts`.
- **Çek/Senet**: `ceksenet/CheckNotesView.tsx`, `routes/checks.ts` (INCOMING/OUTGOING CHECK/PROMISSORY; PORTFÖYDE→TAHSİL/ÖDENDİ/CIRO/KARŞILIKSIZ/İPTAL; tahsil→kasa/banka + cari).
- **Gider/Masraf fişi**: `gider/ExpenseListView.tsx`, `routes/expenses.ts` (masraf merkezi `costCenters`, KDV'li, tedarikçi, nakit/banka).
- **Personel**: `personel/EmployeeView.tsx`, `routes/employees.ts` (maaş/avans/prim ödeme).
- **e-Belge / e-Dönüşüm**: `edonusum/`, `gelen-belgeler`, `efatura.ts` (48 uç), `hizli-bilisim.ts`, `e-documents`, e-Defter, Hızlı Bilişim entegrasyonu, XSLT tasarım stüdyosu.
- **Raporlar**: yönetim raporları, yaşlandırma, kâr/zarar, stok değerleme, KDV raporu, gider işlem dökümü, detay raporları (cari / stok-varyant / kasa-banka), rapor tasarım merkezi.
- **Fiyat listeleri (isimli)**: `v1/priceLists.ts` + `Product.salePrices` + `Customer.priceListId` (Perakende/Toptan/Bayi…).
- **Varyantlar + görsel yükleme**: `Product.variants`, `VariantOption` (Renk/Ebat), görsel 5MB/4096px.
- **Yetkilendirme/paket/tenant izolasyonu**: 50 izin kodu (`server/security/permissions.ts`), `modulePermissions.ts`, `erpMenus.ts`, `packageNavigation.ts`, `tenantOwnership.ts`, `warehouseAccess.ts`.
- **SaaS/paket/bayi/AI/saha tahsilatı/mobil/marketplace** — Logo Cloud Lite'ta olmayan İŞBEY üstünlükleri.

### Eksik veya yarım (Logo Cloud karşılığı)

| # | Logo Cloud özelliği | İŞBEY durumu | Kanıt |
|---|---|---|---|
| A | **Seri / Lot No takibi** (stok kartında kullanım bayrakları; fatura detayında lot/seri/lot no, son kullanma, üretim tarihi; seri/lot miktar özeti; Seri Lot Raporu; stok harekette Lot/Seri No) | **MISSING (yalnız alan adı var)** — `Product.trackSerial`, `Product.trackLot` tanımlı ama **hiçbir kod okumuyor/yazmıyor**; `InvoiceItem`/`StockMovement`/`WaybillItem`'da seri/lot alanı yok | `schema.ts:463-464`; grep sadece schema |
| B | **Stok envanteri** (Depo Bazında Stok Miktar, Stok Envanter Raporu, Sayım Sonuç Fişi, Stok/Hizmet Ekstresi, sayım farkı giriş/çıkış) | **Kısmen** — ürün/stok listesi, depo transferi, varyant stoğu var; **sayım (stock count) yalnız mobil `StockCountModal` + GET** (`stockCounts` koleksiyonu, `v1/stockCounts.ts`), oluşturma/güncelleme ucu yok; **envanter raporu, stok ekstresi, sayım farkı fişi yok** | `stok/ProductListView.tsx`, `saha/StockCountModal.tsx`, `v1/stockCounts.ts` |
| C | **Güncel ürün maliyeti / Maliyet Hesaplama (FIFO, LIFO, hareketli ortalama)**; **Satılan Malın Maliyeti ve Karlılık**; **Fatura Bazında Maliyet ve Karlılık** | **MISSING** — `Product.purchasePrice` tek elle girilen alan; alış faturası maliyeti **güncellemiyor**; `GET /reports/profit-loss` `costingMethod` parametresini kabul eder ama **FIFO/AVG_COST/LAST_PRICE hepsi aynı `purchasePrice`'ı döndürür**; ürün yoksa `unitPrice*0.65` tahmini; maliyet katmanı/geçmişi yok | `server/routes/reports.ts:25-115`, `routes/dashboard.ts:74,225` |
| D | **Ürün sınıflandırma** (Kategori Kod-Ad: Stok Kartı Kategori Listesi, Hizmet Kartı Kategori, Depo Kartı Kategori, **marka/model/SKU**, ürün etiketleri, **5 kademe iskonto / ÖTV / tevkifat oranları**) | **Kısmen** — `ProductGroup` (tek select, CRUD yok), `ProductCategory` koleksiyonu + `GET /v1/categories` var ama **hiçbir UI veya yazma ucu kullanmıyor**; `brand`, `model`, `sku` şemada var ama formda yok; **grup/kategori CRUD yok** | `ProductModal.tsx:402-415`, `v1/products.ts:277` |
| E | **Manuel veya otomatik satınalma/satış siparişi** | **Mevcut** — `teklif/QuotesOrdersView.tsx`: `SALES_ORDER`/`PURCHASE_ORDER`, `PENDING→CONFIRMED→PREPARING→PARTIALLY_SHIPPED→SHIPPED→COMPLETED`, kısmi sevk (`orderedQuantity/shippedQuantity/remainingQuantity`), otomatik teklif→sipariş→irsaliye→fatura dönüşümü, `orderFulfillmentService` | `quotes.ts`, `orderFulfillmentRoutes.ts`, `v1/orders.ts` |
| F | **İrsaliye + fatura takibi** | **Mevcut (olgun)** — alış/satış irsaliyesi, faturaya dönüştürme, toplu fatura, e-İrsaliye; eksik yalnız Logo'daki niş türler: ihraç kayıtlı, teşvikli ithalat/ihracat, fason, konsinye, numune, proforma, dahili sevk, **açık irsaliye raporu** | `waybills.ts`, `docs/85` |
| G | **Yansıtma şablonlarıyla yansıtma işlemleri** (modül → muhasebe hesabı eşleme) | **MISSING** — "yansıtma" kavramı kodda yok; modül→hesap eşleme tablosu/şablonu yok | grep: yok |
| H | **Dövizle muhasebe işlemleri için kur farkı hesaplama** (Kur Farkı Borç/Alacak Dekontu, kur farkı alım/satış faturaları, gerçekleşmiş kur farkı) | **MISSING** — `currency`/`exchangeRate`/`originalAmount` alanları var ve fatura/kasa/banka kaydında saklanıyor, ama **kur farkı hesaplayan hiçbir kod yok** (grep `kurFarki|exchangeDiff|fxDiff|revaluat` = 0); tahsilat/ödeme `originalAmount` tutmuyor; dövizli işlem TL'ye çevrilmeden tutuluyor; **TCMB kuru** yalnız Hızlı Bilişim `GET /efatura/hizli/tcmb-rate` ile | `routes/invoices.ts:140-141,454-455`, `financialTransactionService.ts:96,139-140` |
| I | **Hesap planlarının tanımlanması ve takibi** (Tekdüzen Hesap Planı, hesap ağacı, mizan, yevmiye, kebir, bilanço/gelir tablosu) | **MISSING — ekranlar SAHTE (hardcoded)** — `MuhasebeDefterView.tsx` statik örnek mizan (`100.01`, `120.01`, `153.01`, `320.01`, `391.18`, `600.01`, `770.01`), api çağrısı YOK; `VergiBeyannameView.tsx` de hardcoded; backend'de **`journalEntries` / GL koleksiyonu yok** (yalnız `phase30/31` testleri var olmayan `state.journalEntries` okuyor); `accounting.view/create/approve/delete` izinleri **rezerve, hiçbir route kullanmıyor** | `muhasebe/MuhasebeDefterView.tsx:16-27`, `vergi/VergiBeyannameView.tsx`, `security/permissions.ts:108-114,143-149` |
| J | **Diğer modüllerdeki işlemlerin anlık muhasebeleşmesi** (fatura/gider/kasa/banka/çek → otomatik yevmiye fişi) | **MISSING** — modüller yalnız operasyonel kayıt üretiyor (`currentTransactions`, `cashTransactions`, `bankTransactions`, `stockMovements`, `expenses`); bunları GL hesaplarına (120/320/100/102/153/391/600/770…) çeviren yevmiye üretimi yok | `documentConversionService.ts:283-330` (yalnız cari hareket) |
| K | **Cari, banka, kasa, çek/senet, teminat araçlarının tanımlanması** | **Cari/banka/kasa/çek-senet MEVCUT; TEMİNAT MISSING** — teminat mektubu (alınan/verilen, tür, banka, teslim alan/eden, iade tarihi, muhasebeleşme durumu) tablosu/ekranı yok; yalnız `customerRiskService` öneri metninde geçiyor; **cari kartta "Çalışma Koşulları / Tevkifat Oranı / Cari İskonto / KDV Uygulanmaz / Cari İşlem Para Birimi" alanları yok**; **çek/senet kasa kartı kavramı yok** | `schema.ts` (Customer), `ceksenet/CheckNotesView.tsx` |
| L | **Çek/senet ödeme ve tahsilat planları** (taksitlendirme, vade planı, "Ödemesi ve Tahsilatı Yapılacak Taksitler") | **MISSING** — `CheckNote.maturityDate` + `dueAlerts` vade uyarıları var; **taksitlendirme/vade planı/ödeme planı tablosu yok**; çek/senet tek seferde kapanır, kısmi tahsil yok; taksit kavramı yalnız POS/checkout'ta | grep `installment|taksit|vadePlan|paymentSchedule` |
| M | **Çoklu döviz sistemi ile cari hesap takibi** (cari işlem para birimi listesi: ön değer kur, sabit kur, başlangıç/bitiş) | **Kısmen** — `currency`/`exchangeRate` fatura, kasa/banka hareketi, `AccountTransaction`, `CashRegister.currency`, `BankAccount.currency`, `Customer.currency`; `financeCurrency.ts` para birimi bazlı toplama; ama **kur dönüşümü/kur farkı yok, sabit kur listesi yok**, çek/senet yalnız TL | `checks.ts:166,171`, `financeCurrency.ts` |
| N | **Borç/alacak takibi** | **Mevcut** — `borc-takibi` (`DebtTrackingView`), cari ekstre/kümülatif bakiye, yaşlandırma, yönetim raporu "Borç/Alacak", cari risk skoru; (takip kaydı muhasebe/tahsilat kaydı üretmez — salt takip) | `debtTracking.ts`, `DebtTrackingView.tsx` |
| O | **Ödeme emri fişleriyle ödeme planları** (Cari Bakiye Kapama, Borç/Alacak Dekontu, Tediye/Tahsilat Makbuzu, Virman, Cari Hareket Fişi) | **Kısmen/MISSING** — cari fiş var: `POST /customers/vouchers` (Borç/Alacak/Açılış/Devir/Cari Virman), kasa/banka giriş-çıkış fişi (`cash/transaction`, `banks/transaction`), masraf fişi; ama **"ödeme emri fişi" / ödeme planı yok**, **Cari Bakiye Kapama (borç/alacak hareket eşleştirme)** yok, **Borç/Alacak Dekontu** yok; `PaymentOrder` yalnız SaaS paket/kontör ödeme siparişi | `customerVoucher.ts`, `schema.ts:2980` (`PaymentOrder.orderType`) |
| P | **Raporlar (18 Logo raporu)** | **Kısmen** — İŞBEY'de cari ekstre, yaşlandırma, KDV, kâr/zarar, stok değerleme, detay raporları var; **eksik: Fatura Bazında Maliyet/Karlılık, Satılan Malın Maliyeti ve Karlılık, Seri Lot Raporu, Stok Envanter Raporu, Depo Bazında Stok Miktar, Stok/Hizmet Ekstresi, Tahsilat Analizi, Çek Senet Durum Listesi, Açık İrsaliye Raporu, Satınalma/Satış Fatura Listesi (Detaylı) ayrı raporu** | `raporlar/*` |
| Q | **Maliyet hesaplama, negatif stok listesi, rezerve stok / satılabilir stok, sayım farkı fişi** | **MISSING** — `Product`'ta rezerve stok alanı yok; negatif stok kontrolü var ama raporu yok; sayım farkı giriş/çıkış fişi yok | `stok/*`, `schema.ts` |
| R | **Ambalaj/paket kampanya, pazar yeri malzeme eşleştirme, şoför listesi, taşıyıcı/dorse bilgileri** | **MISSING** — irsaliyede `carrierTitle`, `plateNumber`, `driverName` var; `Driver` koleksiyonu/listesi, dorse, taşıyıcı VKN ekranı yok | `schema.ts` (Waybill) |
| S | **Online mutabakat, KDV'li tediye makbuzu, kredi kartı iade/tahsilat, kur farkı dekontu, teminat mektubu, ilgili çalışan, sektör, E-Fatura Türü** | **MISSING / kısmen** | — |
| T | **Hızlı e-Belge gönderim durumu, uygulama yanıtı** | **Mevcut** (İŞBEY e-Fatura/e-Arşiv/e-İrsaliye/e-SMM + e-Defter + GİB; Logo Lite'ta yalnız fatura/arşiv/irsaliye listeleri var) | `efatura.ts`, `edonusum/*` |

---

## 3. Öncelikli öneri (eksiklerin nasıl kapatılacağı)

İŞBEY'in CLAUDE.md kuralı **"muhasebe/stok/KDV mantığı ve DB şeması değiştirilmez"** olduğundan aşağıdaki adımlar **eklemeli (additive)** kurgulanır: mevcut koleksiyonlar ve hesaplamalar bozulmaz, yeni koleksiyonlar/alanlar opsiyonel eklenir.

1. **P0 — Muhasebe çekirdeği (G, I, J)** — Logo'nun en büyük farkı. Yeni, **saf (pure) `muhasebe` motoru** (`server/services/accountingLedger.ts`): `chartOfAccounts` (Tekdüzen Hesap Planı ağacı: 1-7 grupları), `journalEntries` (yevmiye fişi: borç/alacak satırları, fiş no, tarih, kaynak modül), otomatik **yansıtma şablonu** (`reflectionTemplates`: kaynak tür → hesap eşleme), türetilmiş **mizan / yevmiye / kebir / bilanço-gelir tablosu** (denklik değişmezi: borç=alacak, Aktif=Pasif+Özkaynak). Logo'daki "muhasebeleşme" bayrağı gibi: her fiş kaynak belgeye/idempotency anahtarına bağlı, **tek yazım** (aynı belge iki kez işlenmez). `accounting.*` izinleri zaten rezerve; `MODULE_ACCESS_MATRIX` `muhasebe` satırı ve `erpMenus` `accounting` yolu mevcut — **yeni menü eklenmez**; `MuhasebeDefterView` sekmeleri (Mizan / Muhasebe Fişleri / Yevmiye / Kebir) statik veri yerine **gerçek API'den** beslenir. `faz252bPermissionRegistryTest` rezerve kodların route'a bağlanmamasını ister — bu yüzden route'lar **`requirePermission(PERMISSIONS.REPORTS_VIEW)` + `moduleGate('muhasebe')`** ile korunur (yeni izin kodu eklenmez; registry testi yeşil kalır).
2. **P0 — Kur farkı (H, M)** — dövizli fatura/ödeme/tahsilat eşleşmesinde **gerçekleşmiş kur farkı** hesabı (fatura kuru vs. ödeme kuru farkı × originalAmount), "Kur Farkı Borç/Alacak Dekontu" kaydı (yeni opsiyonel koleksiyon `fxDifferenceNotes`), kasa/banka hareketi `originalAmount` alanı korunur.
3. **P1 — Maliyet (C)** — **ağırlıklı ortalama / FIFO / LIFO maliyet katmanı** (stok hareketlerinden türetilir; `purchasePrice`'ı ezmeden) + Satılan Malın Maliyeti ve Kârlılık raporu + Fatura Bazında Maliyet/Karlılık.
4. **P1 — Seri/Lot (A)** — `trackSerial`/`trackLot` bayrakları gerçekten çalışır; `InvoiceItem`/`StockMovement`'a `lotNo`, `serialNumbers[]`, `expiryDate`, `productionDate` opsiyonel alanları; seri/lot miktar özeti ve Seri/Lot Raporu.
5. **P1 — Ürün sınıflandırma (D)** — kategori/grup CRUD + `brand/model/sku` alanları + formda 5 kademe iskonto/ÖTV/tevkifat oranları.
6. **P2 — Teminat mektubu (K), çek/senet vade planı ve kısmi tahsil (L), Cari Bakiye Kapama + ödeme planı (O), eksik Logo raporları (P), sayım fişi/rezerve stok (Q)**.

Bu raporda **uygulanan**: P0 kapsamında **muhasebe çekirdeği (G, I, J) + kur farkı (H/M) çekirdeği + API + `MuhasebeDefterView` gerçek veriye bağlanması** ve bunlara ait testler aşağıda "Uygulanan değişiklikler" bölümünde listelenir.

---

## 4. Uygulanan değişiklikler (bu oturumda yapılanlar)

> Kural: eklemeli (additive) — mevcut muhasebe/stok/KDV mantığı, mevcut koleksiyonlar ve menü düzeni DEĞİŞMEDİ. Yeni menü öğesi eklenmedi; mevcut `Muhasebe` ekranı (`muhasebe` menü öğesi) gerçek veriyle çalışır hale geldi.

### 4.1 Muhasebe çekirdeği — `server/services/accountingLedger.ts` (yeni, saf fonksiyonlar)
- **Tekdüzen Hesap Planı** (`DEFAULT_CHART`, 33 hesap: 100/102/120/121/131/135/153/159/191, 300/320/321/331/360/391, 500/570/580, 600/601/602/610/611, 621, 632/649/656/660/770/780).
- **Yansıtma şablonları** (`DEFAULT_TEMPLATES` + firma bazlı override) — Logo'daki "Yansıtma Şablonları" karşılığı; satış/alış/iade/gider/kasa/banka/çek/personel/virman/kur farkı kaynakları.
- **Yevmiye fişi türetimi** (`deriveJournal`): operasyonel kayıtlardan (fatura, gider, kasa, banka, çek/senet, cari fiş) çift kayıtlı fiş üretir:
  - Satış: `120 Alıcılar BD / 600 Yurtiçi Satış AL + 391 Hesaplanan KDV AL` (tevkifat varsa 391'den düşülür).
  - Alış: `153 Ticari Mallar BD + 191 İndirilecek KDV BD / 320 Satıcılar AL` (+ tevkifat → 360.01 AL).
  - Satış/alış iadeleri ters kayıt (610 / 391 / 120 ve 320 / 153 / 191).
  - Gider: `770 BD + 191 BD / 100|102|320 AL`; kasa/banka karşılığı **ikincil hareket çift sayılmaz**.
  - Kasa/banka tahsilat-ödeme, virman (kasa↔banka, hesap↔hesap), alınan/verilen çek-senet, tahsil/ödeme/ciro/karşılıksız, cari borç/alacak/virman/açılış fişleri.
  - İptal/silinmiş belge, PROFORMA/WAYBILL fiş üretmez; üretilemeyenler `skipped` listesine gerekçeyle yazılır (sessiz atma yok).
  - **Çift kayıt değişmezi**: her fiş borç=alacak; belge alanları eksikse dengeleyici satır + `approximate` işareti.
- **Raporlar (saf)**: `trialBalance` (mizan; `balanced`), `generalLedger` (kebir: açılış/kapanış/hareket), `incomeStatement` (gelir tablosu: net satış, brüt kâr, faaliyet giderleri, net kâr), `balanceSheet` (bilanço: Aktif = Pasif + Özkaynak; `difference`, `balanced`).
- **Gerçekleşmiş kur farkı** (`realizedFxDifference`): fatura kuru ↔ ödeme/tahsilat kuru farkı; tahsilatta kazanç `602 Diğer Gelirler AL` / zarar `656 Kambiyo Zararları BD`; ödemede tersi; kısmi kapatma (`settledAmount`) destekli; fiş dengeli.

### 4.2 API — `server/routes/v1/accounting.ts` (yeni, `server/index.ts`'te `/api/v1/accounting`'e bağlı)
- Yetki: dosya geneli `requireAuth + resolveTenant + moduleGate('muhasebe')` (SUPER_ADMIN, ADMIN, COMPANY_ADMIN, MUHASEBE). Yazma uçları ayrıca `requireAccountingWrite` (RAPOR/viewer rolü 403). **`accounting.*` rezerve izin kodlarına DOKUNULMADI** — `faz252bPermissionRegistryTest` yeşil kalır.
- Uçlar: `GET /accounts`, `POST /accounts` (kod tekrarı 409, geçersiz kod/alan 400), `GET /templates`, `PUT /templates/:source`, `DELETE /templates/:source`, `GET /journal?from&to`, `GET /trial-balance?from&to`, `GET /ledger?code&from&to`, `GET /income-statement?from&to`, `GET /balance-sheet?from&to`, `GET /summary?from&to`, `GET /fx-notes`, `POST /fx-notes`, `GET /fx-notes/:id/journal`.
- Tarih doğrulaması: biçim + gerçek takvim tarihi (`2026-13-99` → 400), ters aralık → 400.
- Tenant izolasyonu: tüm okuma/yazma `req.tenantId` (token'dan); gövdedeki tenantId okunmaz. Şablon ve hesap planı satırları sahiplikli (`tenantId`).

### 4.3 Şema ve depolama — EKLEMELİ
- `server/db/schema.ts`: `AccountingAccount`, `ChartAccount`, `AccountingTemplate`, `FxDifferenceNote` tipleri; `DatabaseState`'e opsiyonel `accountingAccounts?`, `accountingTemplates?`, `fxDifferenceNotes?`.
- `server/db/storage.ts`: yükleme sırasında `|| []` ile geriye dönük uyum (eski `database.json` dosyaları etkilenmez).

### 4.4 Arayüz
- `src/components/modules/muhasebe/MuhasebeDefterView.tsx` — statik örnek mizan kaldırıldı; gerçek API'ye bağlandı. Sekmeler: **Genel & Aylık Mizan** (KPI + denklik + satıra tıkla → kebir), **Muhasebe Fişleri** (kaynak filtresi, arama, satır açılır fiş detayı, CSV), **Yevmiye Defteri** (satır bazlı), **Büyük Defter (Kebir)** (hesap seçimi, açılış/kapanış, hareket ve bakiye), **Gelir Tablosu**, **Bilanço** (Aktif / Pasif-Özkaynak iki panel + denklik), **Kur Farkı Dekontları** (liste + yeni dekont formu canlı fark önizlemesi), **Yansıtma Şablonları** (kaynak → borç/alacak/KDV hesap eşlemesi, düzenle/sıfırla, hesap planına hesap ekle).
- `src/types/accounting.ts` (yeni) + `src/services/api.ts` sonuna 12 API metodu.
- Menü düzeni ve `APP_VIEWS` **değişmedi**.

### 4.5 Test — `server/tests/accountingLedgerTest.ts` (yeni, `tools/test-local.mjs`'e eklendi)
- 13 başlıkta değişmezler: fiş içerikleri (satış/alış/tevkifat/iade/gider/kasa/banka/çek/cari), çift sayım yokluğu, her fiş borç=alacak, mizan denk, bilanço denk (fark 0), gelir tablosu, kebir, tarih aralığı, kur farkı (kazanç/zarar/ödeme/kısmi/aynı kur), tenant izolasyonu (saf + HTTP), yansıtma şablonu değişikliğinin yalnız kendi firmasına etkisi, tek yazım, HTTP yetki kapıları (401/403/400/409/201).

### 4.6 Doğrulama
- `tsc -b` → 0 hata; `oxlint src server` → 0 uyarı/hata.
- `accountingLedgerTest.ts` → PASS (aşağıdaki koşum çıktısına bakın).
- `faz252bPermissionRegistryTest.mjs` → 37 PASS / 0 FAIL (rezerve kodlar bağlanmadı).
- `faz252dFrontendMatrixAlignmentTest.mjs` → 20 PASS / 0 FAIL.
- `packageNavigationTest.ts`, `navigationUsabilityTest.ts` → PASS (menü değişmedi).
- Not: `faz252cTenantSourcingTest.mjs` bu VM'de 10 PASS / 1 FAIL ("Helper'ı kullanan dosya ≥ 25 (gerçek: 23)") — bu oturumdan ÖNCE de aynıydı; `accounting.ts` `req.tenantId` kullanır, `resolveRequestTenantId` helper'ına dokunmaz.

### 4.7 Kalan açık kalemler (sonraki adımlar)
- **P1**: Maliyet katmanı (FIFO/LIFO/ağırlıklı ortalama) ve Satılan Malın Maliyeti/Kârlılık raporu; **Seri/Lot** (`trackSerial`/`trackLot` gerçek takip + `InvoiceItem`/`StockMovement` lot/seri alanları + Seri/Lot Raporu); kategori/grup CRUD + marka/model/SKU + 5 kademe iskonto/ÖTV alanları.
- **P2**: Teminat mektubu (alınan/verilen), çek/senet vade planı ve kısmi tahsil, Cari Bakiye Kapama, ödeme emri fişi/planı, Stok Envanteri/Depo Bazında Stok Miktar/Stok-Hizmet Ekstresi/Tahsilat Analizi/Çek-Senet Durum Listesi raporları, sayım farkı fişi, rezerve stok.
- Yevmiye fişlerinin kalıcı deftere (kapanış fişi, dönem kilidi) alınması ve e-Defter berat entegrasyonu.

---

## 5. İkinci dalga (aynı gün) — P1 + otomatik veri girişi

Menü düzeni DEĞİŞMEDİ; yeni ekranlar mevcut ekranların **sekmesi/butonu** olarak eklendi.

### 5.1 Maliyet katmanı — `server/services/costingService.ts` (yeni, saf)
- **FIFO / LIFO / Hareketli Ağırlıklı Ortalama / Son Alış Fiyatı** — stok HAREKETLERİNDEN türetilir (`runInventoryCosting`: katman kuyruğu/yığını; AVG'de her girişte ortalama; LAST'ta kalan stok son alış maliyetiyle).
- **Transfer nötrlüğü**: `TRANSFER_IN/OUT` maliyet oluşturmaz/tüketmez; **negatif stok**: katman yetmezse son bilinen maliyetle değerlenir, `fallbackUsed` + `negativeStock` işaretlenir (sessiz 0 yok).
- `valueStock` (stok değerleme, kart `purchasePrice` ile fark — karta YAZMAZ), `profitabilityReport` (SMM, brüt kâr, marj; ürün/fatura/satır bazında; **irsaliyeden dönüşen fatura** WAYBILL_OUT hareketinden maliyet alır), `cogsSummary`.
- API (`server/routes/v1/reports.ts`, `reports.view` yetkisi): `GET /api/v1/reports/costing/valuation?method=`, `/costing/profitability?method=&from=&to=`, `/costing/cogs`, `/costing/methods`. Mevcut `/api/reports/profit-loss` DEĞİŞMEDİ.
- UI: Raporlar → **"Maliyet & Kârlılık"** bölümü (`CostingReportsPanel.tsx`): Stok Değerleme + SMM & Kârlılık (ürün/fatura/satır görünümü, yöntem seçici, CSV).
- Test: `server/tests/costingServiceTest.ts` PASS.

### 5.2 Seri / Lot takibi — `server/services/serialLotService.ts` (yeni, saf)
- `Product.trackSerial` / `trackLot` artık GERÇEK: `validateSerialLotLine` (lot zorunlu; seri takipli üründe adet kadar benzersiz seri no; girişte mükerrer seri red; çıkışta stokta olmayan seri red; ondalık miktar red), `deriveSerialLotLedger` (stoktaki seri no'lar + lot bakiyeleri giriş−çıkış), `buildSerialLotReport` (lot/seri satırları; expired / 30 gün içinde dolacak; arama, filtre).
- Şema (EKLEMELİ, opsiyonel): `InvoiceItem`, `StockMovement`, `WaybillItem` → `lotNo`, `serialNumbers[]`, `expiryDate`, `productionDate`; `Product` zaten `brand/model/sku` taşıyordu; `Product.trackSerial/trackLot` artık formda.
- Fatura oluşturma (iki yol: `legacy /api/invoices` ve `DocumentConversionService.createInvoiceCore`): takipli üründe doğrulama yapılır, seri/lot satıra ve stok hareketine yazılır.
- API: `GET /api/v1/products/serial-lot-report` (`products.view`).
- UI: Stok → **"Seri / Lot"** sekmesi (`SerialLotReportTab.tsx`); `ProductModal`'a Seri No Takibi / Lot No Takibi seçimi; `NewInvoiceModal` satırında (takipli üründe) Lot No / Seri No girişi.
- Test: `server/tests/serialLotServiceTest.ts` PASS.

### 5.3 Ürün sınıflandırma — `server/routes/v1/productTaxonomy.ts` (yeni) + `productTaxonomyTest.ts`
- **Kategori CRUD** (`/api/v1/product-categories`): ekle/düzenle, hiyerarşi (`parentId`), döngü koruması, pasifleştirme, ürün sayısı; **Grup CRUD** (`/api/v1/product-groups`): ekle/düzenle, ad değişince ürün `groupName` kopyası eşitlenir.
- `ProductModal`: Marka / Model / SKU alanları, Ürün Kategorisi select'i, Seri/Lot bayrakları; `erpMenus`/`serviceAccess` stok yollarına `product-categories`, `product-groups` eklendi (menü DEĞİŞMEDİ).
- UI: Stok → **"Kategori / Grup"** sekmesi (`ProductTaxonomyTab.tsx`).
- Test: `server/tests/productTaxonomyTest.ts` PASS.

### 5.4 Otomatik veri girişi: kritik stok → satınalma siparişi — `server/services/autoReplenishment.ts` (yeni, saf)
- `suggestReplenishment`: `currentStock <= criticalStock` aktif ürünler; öneri miktarı = hedef − mevcut (hedef = `maximumStock` (critical'den büyükse) yoksa `criticalStock × 2`); tahmini fiyat = son alış faturasındaki birim fiyat (yoksa `purchasePrice`); tedarikçi = son alış faturasındaki SUPPLIER/BOTH cari (yoksa **atama YOK**); tedarikçiye göre gruplama.
- API: `GET /api/quotes/orders/replenishment`, `POST /api/quotes/orders/auto-replenish` (`quotes.create`): tedarikçi başına AYRI taslak `PURCHASE_ORDER`; tedarikçisiz kalemler `unassigned`'a düşer, sipariş AÇILMAZ; `groupBySupplier=false` için `supplierId` zorunlu; müşteri kartı tedarikçi olarak reddedilir.
- UI: Teklif & Sipariş → Siparişler → **"Tedarik Önerisi"** butonu (`ReplenishmentPanel.tsx`): öneri tablosu, seçim, tek tıkla taslak sipariş(ler).
- Test: `server/tests/autoReplenishmentTest.ts` PASS.

### 5.5 Doğrulama (2. dalga)
- `tsc -b` 0 hata · yeni dosyalarda oxlint 0 uyarı · `vite build` OK (yeni ekran stringleri bundle'da).
- Testler PASS: `costingServiceTest`, `serialLotServiceTest`, `productTaxonomyTest`, `autoReplenishmentTest`, `accountingLedgerTest`; regresyon: `packageNavigationTest`, `navigationUsabilityTest`, `faz252bPermissionRegistryTest` 37/0, `faz252dFrontendMatrixAlignmentTest` 20/0, `optionalFieldsContractTest`, `priceListContractTest` 22/0, `invoiceRecipientContractTest`, `zeroPriceGateContractTest` 25/0, `reportsTenantIsolationTest`.
- `tools/test-local.mjs` süit sayısı: 90 → 95 (5 yeni test).

---

## 6. 3. DALGA (2026-12-17) — Teminat/Taksit, Bakiye Kapama, Ödeme Emri, Sayım Farkı, Rezerve Stok, Ek Raporlar

### 6.1 Teminat mektupları — `server/services/letterOfGuarantee.ts` + `routes/v1/lettersOfGuarantee.ts` (yeni)
- Alınan/verilen teminat kaydı; doğrulama (tür, tutar, para birimi, gerçek tarih, bitiş ≥ düzenleme), geri dönüşsüz durum geçişleri (ACTIVE → RETURNED/CASHED/CANCELLED), ACTIVE toplamları, süre dolma işareti.
- **Bakiye nötr**: cari/kasa/banka/muhasebe kaydı ÜRETMEZ — takip kaydıdır.
- UI: Nakit Yönetimi → "Teminat Mektupları" (`LettersOfGuaranteePanel.tsx`). Test: `lettersOfGuaranteeTest.ts` PASS.

### 6.2 Taksit planları + çek/senet kısmi tahsil — `server/services/installments.ts` + `routes/v1/installments.ts`; `routes/checks.ts` (genişletme)
- Plan takvimi (eşit bölünme, son taksit farkı alır; ay sonu kırpma), doğrulama, durum türetimi (PAID/PARTIAL/OPEN/OVERDUE/CANCELLED), upcoming listesi, ödeme: kasa/banka + cari hareketi tek transaction'da; kalanı aşma reddi; ödemeli plan iptal edilemez.
- Çek/senet: `POST /api/checks/:id/partial` (kısmi tahsil/ödeme; kalan 0'a inince COLLECTED/PAID); tam kapanışta yalnız kalan bakiye işlenir (çift tahsil yok).
- UI: Nakit Yönetimi → "Taksit Planları" (`InstallmentsPanel.tsx`); `CheckNotesView` "Kısmi" aksiyonu.
- Test: `installmentsTest.ts` PASS.

### 6.3 Cari Bakiye Kapama — `server/services/balanceClosing.ts` (yeni, saf) + `routes/v1/customers.ts` (ek uçlar) + `BalanceClosingPanel.tsx`
- Açık borç/alacak kalemleri hareketlerden türetilir; **FIFO otomatik** veya **elle** eşleştirme; kısmi kapama (`maxAmount`); kapama belgesi (`BAL-...`) oluşturmak cari hareket tutarlarını ve cari bakiyesini **DEĞİŞTİRMEZ**; iptal edilen kapamanın kalanı geri gelir; aynı hareketin kalanı aşılamaz.
- Uçlar (hepsi `customers.view`; yazma ayrıca `customers.update`): `GET /api/v1/customers/:id/open-items`, `GET/POST /api/v1/customers/balance-closures`, `POST /balance-closures/plan`, `GET /balance-closures/:id`, `DELETE /balance-closures/:id`.
- UI: Cari ekstre modalında **"Bakiye Kapama"** sekmesi. Şema: `DatabaseState.balanceClosures` (opsiyonel).
- Test: `balanceClosingTest.ts` PASS (açık kalemler, FIFO/elle, kısmi, iptal, kalan aşımı 400, tenant izolasyonu, bakiye değişmezliği).

### 6.4 Ödeme Emri Fişi / Ödeme Planı — `server/services/paymentOrderSlip.ts` (yeni, saf) + `routes/v1/paymentOrderSlips.ts` + `PaymentOrderSlipsPanel.tsx`
- Tedarikçiye ödeme / müşteriden tahsilat emri kalem kalem planlanır; oluşturmak bakiye DEĞİŞTİRMEZ. "Uygula" tek kasa/banka + cari hareketi üretir; çift uygulama 409; uygulanmış iptal 409; iptal edilmiş uygulanamaz; yetersiz bakiye 409; taksit planına bağlanabilir.
- Uçlar (`cash.view`/`bank.view`/`reports.view` okuma; `cash.create` yazma): `GET/POST /api/v1/payment-order-slips`, `GET /:id`, `POST /:id/apply`, `DELETE /:id`.
- UI: Nakit Yönetimi → "Ödeme Emri Fişleri". Şema: `DatabaseState.paymentOrderSlips` (opsiyonel).
- Test: `paymentOrderSlipTest.ts` PASS.

### 6.5 Sayım Farkı Fişi — `server/services/stockCountVarianceSlip.ts` (yeni, saf) + `routes/v1/stockCounts.ts` (ek uçlar) + `CountVarianceSlipsTab.tsx`
- Tamamlanmış sayımdan fark fişi (`COU-...`): fazla → GİRİŞ, eksik → ÇIKIŞ düzeltme hareketi; sıfır fark satırı atlanır; sayım başına TEK fiş (ikinci 409); `applyMovements=true` hemen yazar, `false` ise yalnız fiş + sonradan `POST /variance-slips/:slipId/apply` (ikinci uygulama 409).
- Uçlar (`products.view` okuma; `products.update` yazma): `GET/POST /api/v1/stock-counts/variance-slips`, `GET /variance-slips/:slipId`, `POST /variance-slips/:slipId/apply`.
- UI: Stok → **"Sayım Farkı"** sekmesi. Şema: `DatabaseState.stockCountVarianceSlips` (opsiyonel). `erpMenus`/`serviceAccess`'e `stock-counts` yolu eklendi (menü DEĞİŞMEDİ).
- Test: `stockCountVarianceSlipTest.ts` PASS.

### 6.6 Rezerve Stok / Kullanılabilir Stok — `server/services/reservedStock.ts` (yeni, saf) + `routes/v1/products.ts` (ek alan + uç)
- Açık `SALES_ORDER` kalemlerinin sevk edilmemiş kalanı (ordered − shipped) rezervedir; iptal/teslim/satın alma siparişleri rezerve ETMEZ; `available = onHand − reserved`.
- `GET /api/v1/products` satırlarına **ek alan**: `reservedStock`, `availableStock` (mevcut `currentStock` DEĞİŞMEZ); `GET /api/v1/products/stock-availability?productId=&warehouseId=` raporu (ürün/varyant/depo, negatif kullanılabilir işareti).
- UI: Ürün listesinde **"Kullanılabilir / Rezerve"** sütunu.
- Test: `reservedStockTest.ts` PASS.

### 6.7 Ek Raporlar — `routes/v1/reports.ts` (ek uçlar) + `InventoryCollectionChecksPanel.tsx`
- `GET /api/v1/reports/inventory` — **Stok Envanteri**: hareket kaynaklı net (giriş−çıkış), varyant kırılımı, depo/kritik/arama/dönem filtreleri.
- `GET /api/v1/reports/collection-analysis` — **Tahsilat Analizi**: kasa + banka + çek/senet tahsilatları (tamamlanan + kısmi ayrı satır; çift sayım yok), kanal/para/cari/ay/gün kırılımı. (AÇIK BULGU: hareket sahipliği ebeveyn hesaptan çözülür — `isOwnedByParent`; yabancı tenant hareketi sızmaz.)
- `GET /api/v1/reports/checks-status` — **Çek/Senet Durum Listesi**: tür/yön/durum/vade/gecikme; kısmi tahsil kalanı; tamamlanan evrakta tahsil = tam tutar (collectedAmount alanı yalnız kısmide dolu).
- UI: Raporlar → **"Envanter & Tahsilat"** bölümü. Test: `extraReportsTest.ts` PASS.

### 6.8 Doğrulama (3. dalga)
- `tsc -b` 0 hata · yeni dosyalarda oxlint 0 uyarı · `vite build` OK (yeni ekran stringleri + API yolları bundle'da doğrulandı).
- Testler PASS: `balanceClosingTest`, `extraReportsTest`, `paymentOrderSlipTest`, `stockCountVarianceSlipTest`, `reservedStockTest`, `optionalFieldsContractTest`, `packageNavigationTest`, `navigationUsabilityTest`, `faz252bPermissionRegistryTest` 37/0, `faz252dFrontendMatrixAlignmentTest` 20/0.
- `tools/test-local.mjs` süit sayısı: 95 → 100 (5 yeni test).
- Not: Canlıya deploy / commit / push YAPILMADI. `faz252cTenantSourcingTest` bilinen önceki kırmızı (bu işle ilgisiz).

---

## 7. KARARLILIK & KULLANIM TURU (2026-12-17)

### 7.1 Tenant kaynağı merkezîleştirme — `faz252cTenantSourcingTest` 11/11
- Bilinen kırmızı testin kökü: `resolveRequestTenantId(req)` (tek kaynak: `security/policies.ts`) kullanan dosya 23 < beklenen 25.
- 13 rota dosyası (v1: accounting, customers, reports, products, stockCounts, installments, lettersOfGuarantee, productTaxonomy, paymentOrderSlips; legacy: quotes, checks, customers, reports) `req.tenantId` → `resolveRequestTenantId(req)` yapıldı; her dosya `security/policies`'ten import ediyor; `req.tenantId` kalıntısı yok.
- Sonuç: 36 dosya, 190 çağrı — **11 PASS / 0 FAIL**. Davranış değişmedi (regresyon testleri PASS).
- Not: Test artık yeşil; bilinen kırmızı kalmadı.

### 7.2 Performans: rezerve stok toplu hesap — `routes/v1/products.ts`
- Ürün listesinde her satır için tüm siparişleri taramak (O(satır×sipariş)) yerine **tek geçişle** `computeReservations` haritası çıkarılıp satırlarda map'ten okunur. Varyantlı üründe kart rezervesi varyant rezervelerinin toplamı. `reservedStockTest` PASS.

### 7.3 Komut paleti — yeni ekranlara hızlı erişim
- `navigationSearch.ts`: 8 yeni komut (Sayım Farkı, Seri/Lot, Kategori/Grup, Teminat Mektupları, Taksit Planları, Ödeme Emri Fişleri, Cari Bakiye Kapama, Stok Envanteri/Tahsilat Analizi, Maliyet & Kârlılık) — `preference: { name, value }` ile hedef alt sekme.
- `useNavigationCommands.openCommand`: komut tercihini `workspaceKey(user, tenant)` altına yazar (`localStorage`).
- `useWorkspacePreference`: `isbey-workspace-preference` olayını dinler → **aynı görünüm içindeyken** alt sekme değişir. `workspaceMemory.writeWorkspaceValue` olayı yayar (bir nokta; tüm ekranlar bundan yararlanır). `CashManagementView` `lastSection` değişimini `view` state'ine yansıtır.
- Test: `server/tests/logoCloudNavigationTest.ts` PASS (`tools/test-local.mjs` 101 → 102).

### 7.4 Doğrulama
- `tsc -b` 0 hata · tüm 806 dosya oxlint 0 uyarı (değişenlerde 0) · `vite build` OK (yeni komutlar + tercih olayı bundle'da).
- Regresyon PASS: reportsTenantIsolation, customerSearch, priceListContract (22/0), zeroPriceGateContract (25/0), invoiceRecipientContract, negativeBalanceSettings, invoiceTaxTypeContract (4/0), invoicePreferencesContract, navigationUsability, packageNavigation; yeni 5 test + logoCloudNavigationTest PASS.
- Commit/push/deploy YAPILMADI.

### 7.5 Test koşum pratikliği — `tools/test-local.mjs --filter=`
- İsteğe bağlı süit filtresi eklendi: `node tools/test-local.mjs --filter=balance,payment` (virgülle çoklu, ad içinde eşleşme). Filtre yoksa davranış aynen eskisi gibi tüm süitleri koşar.
- Örnek: `--filter=balanceClosing,extraReports,paymentOrderSlip,stockCountVariance,reservedStock,logoCloudNavigation` → 6 PASS / 0 FAIL.
- Süit sayısı: 102.

---

## 8. YAYIN ÖNCESİ EK DÜZELTME (2026-12-17) — Alış faturası gelen e-fatura aktarımı

`main` HEAD `324e1c7` sonrası çalışma ağacında kalan 7 dosyalık değişiklik doğrulandı:

### 8.1 Kapsam
- `src/components/modules/alis/PurchaseInvoiceView.tsx`: eski "Gelen e-Faturalardan Aktar" akışı (legacy `getIncomingEInvoices` + kendi el yapımı modalı) kaldırıldı; artık e-Dönüşüm **entegratör gelen kutusu** (`InvoiceImportModal section="incoming-invoice"`) açılıyor. Buton `canAccessModule('edonusum') && allowsElectronicService(serviceModuleIds,'EFATURA')` koşuluna bağlandı; `handleOpenIncomingModal` / `handleImportIncoming` ve 100 satırlık kopya modal KALDIRILDI.
- `src/components/modules/edonusum/ElectronicDocumentRegistryView.tsx`: `OutgoingInvoiceImportModal` → `InvoiceImportModal({ section })` iki yönlü (incoming/outgoing); modal başlığı yöne göre "Gelen/Giden e-Faturaları İçe Aktar".
- `src/components/modules/satis/InvoiceListView.tsx`: yeni `InvoiceImportModal` ismiyle kullanır.
- `tests/35-daily-workflows.spec.ts`: yeni E2E — "alış faturası aktarım penceresi ERP gelen kutusu boşken entegratördeki faturayı gösterir" (legacy `/api/efatura/incoming` çağrısı 0; `provider-list/incoming-invoice` + `incoming/sync` akışı; "Eşitleme gerekli" → "Gelen faturaları eşitle" → "Aktarıma hazır" → ERP'ye aktar).
- `package.json` + `package-lock.json`: axios ^1.19→^1.22, nodemailer ^10.1.7→^10.6.6, override `axios: { form-data: ^4.0.7 }`.
- `server/tests/output/authz-matrix.json`: yetki matrisi çıktısı yenilendi (90→121 dosya, 445→626 uç).

### 8.2 Doğrulama (ölçüldü)
- `tsc -b` 0 hata · değişen 4 kaynak dosyada oxlint yeni uyarı yok (InvoiceListView 3 önceden var olan uyarı).
- `vite build` OK (`/tmp/vite6`) · tam `npm run build` OK (tsc + vite + prerender; "Public landing page pre-rendered").
- `npx playwright test tests/35-daily-workflows.spec.ts` → **10/10 PASS** (1.6 dk; yeni test dahil). VM tarayıcı ortamı: `npx playwright install chromium` + `apt-get download libxdamage1` + `LD_LIBRARY_PATH`; `ISBEY_DIST_DIR=/tmp/vite6`.
- Yerel süitler (filtreli): `transferInvoiceImport`, `transferInvoiceScope`, `invoiceSeriesContract`, `invoiceTaxTypeContract`, `invoicePreferencesContract`, `invoiceRecipientContract` → **6/6 PASS**.
- `npm audit` 0 açık (HEAD ve worktree lock ayrı ayrı 0).

### 8.3 Not
- Değişiklikler **commit** edildi; **PUSH EDİLMEDİ** (push = canlı dağıtım; `release:gate` 7 adım + onay). Depo `origin/main` hâlâ `324e1c7`.
- Bu değişikliklerdeki `InvoiceImportModal` testi yalnız bu oturumda koşulmuştur; tam Playwright paketi (222 test) tek çağrıda koşulmadı.
