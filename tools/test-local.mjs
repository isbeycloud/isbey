import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
fs.mkdirSync('.verify-tmp', { recursive: true });
const directory = fs.mkdtempSync(path.resolve('.verify-tmp/local-'));
const suites = [
  'whatsappTest.ts',
  'loginIpVerificationTest.ts',
  'customerCommunicationTest.ts',
  'packageNavigationTest.ts',
  'salesReadinessTest.ts',
  'expenseReportsTest.ts',
  'expenseTenantIsolationTest.ts',
  'managementReportsTest.ts',
  'companyAdminPasswordTest.ts',
  'userAccountsTest.ts',
  'legacyAccountBoundaryTest.ts',
  'debtTrackingTest.ts',
  'dueAlertsTest.ts',
  'noticesSupportTest.ts',
  'transferQueueTest.ts',
  'despatchTransferTest.ts',
  'financialReliabilityTest.ts',
  'operationLedgerRegressionTest.ts',
  'companyCardsTest.ts',
  'navigationUsabilityTest.ts',
  'fiscalDevicesTest.ts',
  'posSalePaymentContractTest.ts',
  'garantiPreparationTest.ts',
  'garantiBankingUnavailableTest.ts',
  'publicSurfaceSecurityTest.ts',
  'twoFactorAuthTest.ts',
  'twoFactorIpTrustTest.ts',
  'companyPackageManagementTest.ts',
  'documentVisualTest.ts',
  'hizliDocumentFileContractTest.ts',
  'hizliCodeListTest.ts',
  'invoiceRecipientContractTest.ts',
  'productPricingCurrencyTest.ts',
  'customerSearchTest.ts',
  'customerTaxIdLookupTest.ts',
  // 2026-12-04: CARİ VKN SORGUSU — VERİ KAPSAMI + İKİ TENANT SINIRI.
  // "DB'ye yazmıyor" tenant izolasyonu kanıtı DEĞİLDİR. Platform kimliğiyle
  // giden sorgunun portföy (MusteriGetir) ucunu kullanması, başka firmaya ait
  // telefon/e-posta/yetkili/alias bilgisini yanıta taşıyordu. Bu dosya sorgu
  // hattının YALNIZ mükellef profilini (MukellefBilgisiSorgulama) kullandığını,
  // iki tenant'ın aynı yanıtı aldığını ve ucun oturum/yetki kapılarını ölçer.
  // Ağa ÇIKMAZ (axios adaptörü yerel taklit).
  'customerTaxLookupScopeTest.ts',
  // 2026-12-04: KİLİT MEŞGUL KAPISI. Kilit senaryosu ürünün KENDİ ilkeliyle
  // (kilidiAlSenkron) kurulur; EEXIST/EPERM yutulmaz. Karşılıklı dışlama,
  // bırakma, ölü sahip devralma ve yabancı token koruması ayrı ayrı ölçülür.
  'kilitMesgulKapisiTest.ts',
  // 2026-12-23: kilit linkSync başarısız olunca O_EXCL yedeği (Windows 503 kök nedeni).
  'kilitLinkYedekTest.ts',
  // 2026-12-23 (D1): plan kataloğu eşitleme — subscriptionPlans kanonik.
  'planCatalogSyncTest.ts',
  // 2026-12-23 (D4): üretim emri — reçeteden hammadde çıkışı + fire + mamul girişi.
  'productionOrderTest.ts',
  // 2026-12-23 (D3): fatura satır hesabı — 5 kademe iskonto + ÖTV + tevkifat/muafiyet.
  'invoiceLineMathTest.ts',
  // 2026-12-23 (D5): kalıcı yevmiye / dönem kapanışı snapshot'ı.
  'journalSnapshotTest.ts',
  // 2026-12-04: KONTÖR BAKİYE VE HAREKET TAKİBİ. Üç bakiye (uygulama içi /
  // bayi tahsisi / sağlayıcı) AYRI tutulur; sağlayıcı bakiyesi yalnız yetkili
  // role döner. Sağlayıcı yanıtı `kalanKontor: "2088,00"` (Türkçe ondalık,
  // STRING) olduğu için sayı çözümlemesi ayrıca ölçülür. Servis hatasında son
  // bakiye korunur, gerçek 0 ile "bilinmiyor" ayrılır, gecikmiş yanıt yeniyi
  // ezmez, mükerrer tüketim engellenir, eşzamanlı yazma kayıpsızdır.
  // Ağa ÇIKMAZ; sağlayıcı yerel taklit (belge gönderimi/kontör harcaması YOK).
  'kontorBakiyeHareketTest.ts',
  // 2026-12-05: MÜKELLEF SORGUSU ÜCRETLİ. Sağlayıcının kendi hareket kaydı
  // "Her Türmob mükellef sorgusu için 1 adet kontör düşümü yapılmıştır" diyor.
  // Bu dosya önbelleğin sağlayıcıya çıkmayı GERÇEKTEN engellediğini (çağrı
  // sayacıyla), boş/hatalı sonucun önbelleğe YAZILMADIĞINI ve `forceRefresh`
  // ile bilinçli ücretli sorgunun çalıştığını ölçer. Ağa ÇIKMAZ.
  'customerTaxIdBillingTest.ts',
  // 2026-12-05: SUNUCU TARAFI ÜCRET ONAYI + KALICI ÖNBELLEK. Onaysız doğrudan
  // API çağrısı ücretli sorgu YAPAMAZ (402); `forceRefresh` tek başına onay
  // sayılmaz. Belirteç tek kullanımlık, VKN+kullanıcı+firma bağlı, 5 dk.
  // Önbellek DİSKE yazılır (yeniden başlatmada gereksiz ücret yok) ve
  // eşzamanlı istekler TEK sağlayıcı çağrısında birleşir. Ağa ÇIKMAZ.
  'taxLookupConsentTest.ts',
  // 2026-12-05: VERİ GEÇİŞİ — normalizasyon, yön, cari eşleme, mahsup.
  // Tarih/Türkçe sayı/VKN/IBAN DETERMİNİSTİK kodla; cari tipinden yön
  // çıkarılmaz; ünvan benzerliği KESİN kimlik sayılmaz; ortak IBAN'a otomatik
  // seçim yok; aşırı mahsup engellenir; para birimleri toplanmaz. Ağa ÇIKMAZ.
  'transferMatchingTest.ts',
  // 2026-12-05: BANKA EKSTRESİ + AI SINIRLARI. Ekstre ayrıştırma, işlem türü
  // KANITLA sınıflandırma (kanıtsız tür "belirsiz"), açılış+giriş−çıkış=kapanış
  // mutabakatı, ters bakiye sırası. AI çıktısı ŞEMAYA göre doğrulanır; uydurma
  // alan/kolon düşürülür; PII maskelenir; AI hatası akışı durdurmaz.
  'transferStatementAiTest.ts',
  // 2026-12-05: AKTARIM İŞİ + DEVİR POLİTİKASI. Aynı dosya iki kez aktarılmaz;
  // önizleme→uygulama arası veri değişirse onay geçersiz; açılış+belge birlikte
  // ÇİFT SAYIM riski taşır (yöntem zorunlu); yarım iş güvenle sürdürülür.
  'transferImportJobTest.ts',
  // 2026-12-06: FATURA AKTARIMI UÇTAN UCA. Gerçek router + gerçek mali yol
  // (`createInvoice`): fatura DİSKTE oluşur, stok ve cari hareketi yazılır.
  // Mükerrer dosya/UUID, bayat revizyon, kullanıcı düzeltmesi, tenant izolasyonu,
  // kısmi başarı ölçülür. Ağa ÇIKMAZ; e-belge GÖNDERİLMEZ.
  'transferInvoiceImportTest.ts',
  // 2026-12-07: EŞZAMANLI GÖNDERİM TEK KAYIT. Kullanıcı canlı notu "aynı belge
  // eşzamanlı gönderilse bile yalnız bir kez kaydedilir" diyor; bu iddia
  // SIRALI testle kanıtlanmaz. Bu dosya iki isteği AYNI ANDA gönderip fatura +
  // stok + cari hareketinin TEK kez oluştuğunu ve kaybeden isteğin AÇIK hata
  // aldığını ölçer. Ayrıca satır bazında eşzamanlı markRow.
  'transferInvoiceConcurrencyTest.ts',
  // 2026-12-07: KAPSAM SINIRLARI. "Yalnız açık hesap TL alış/satış" iddiasının
  // GERÇEKTEN uygulandığını ölçer: USD/iade/ödenmiş/belirsiz durum HAZIR DEĞİL.
  // Ödeme durumu boşsa VARSAYIM YAPILMAZ (ölçülen ve düzeltilen kusur).
  'transferInvoiceScopeTest.ts',
  // 2026-12-07: BANKA EKSTRESİ AKTARIMI UÇTAN UCA. Gerçek router; yazma mevcut
  // defterlere gider (`bankTransactions` + `currentTransactions`). Bakiye
  // mutabakatı, kanıtsız türün YAZILMAMASI, mükerrer satır/dosya, bayat
  // revizyon, hesap kapsamı ve tenant izolasyonu (IDOR), açılış bakiyesi
  // çift sayım kapısı ve BAKİYE FARKININ aktarımı engellememesi ölçülür.
  'transferStatementImportTest.ts',
  'optionalFieldsContractTest.ts',
  // 2026-10-06: CANLI SESSİZ VERİ KAYBI. `DocumentConversionService` metotları
  // transaction DIŞINDAN çağrıldığında `getNextSequence` bayatlatmasına
  // yakalanıyordu: fatura/irsaliye/stok hareketi diske yazılmıyor ama API
  // "başarılı" diyordu. Bu dosya beş metodu da kalıcılık açısından ölçer.
  'documentConversionPersistenceTest.ts',
  // 2026-10-07 (`docs/85`): Belge sorgulama filtreleri. Karşı-taraf VKN'si belge
  // YÖNÜNE göre çözülür: gelen faturada `recipientTaxNumber` BİZİM VKN'mizdir,
  // tedarikçi değil. Yanlış alan okunursa arama sessizce yanlış/boş sonuç verir.
  'documentQueryFilterTest.ts',
  'hizliSendContractTest.ts',
  // 2026-12-29: Seçilen KDV'nin gönderimde %20'ye dönmesi düzeltmesi (eksik 0015 reddi + projeksiyonda kayıtlı yüzde).
  'hizliKdvKorumaTest.ts',
  'hizliReconcileContractTest.ts',
  'hizliSendingLockTest.ts',
  'hizliInvoiceNumberContractTest.ts',
  'hizliRegistryContractTest.ts',
  'xsltSecurityTest.ts',
  'eInvoiceLivePreparationTest.ts',
  'eServicesTest.ts',
  'autoTransferPanelTest.ts',
  // 2026-12-31: E9 API anahtarı zorlaması + E7 müşteri ekranı + E8 dürüstlük/Trendyol + K1 ihracat.
  'developerApiCustomerScreenMarketplaceTest.ts',
  'accountingGuidanceTest.ts',
  // 2027-01-02: tüm-sistem tarama düzeltmeleri (izin kapıları, dönem kilidi kapsamı, form/bayi/sync, log temizliği).
  'systemScanSecurityIntegrityTest.ts',
  // 2027-01-02: sıra numarası atomikliği (çoğaltma/iade) + form-designer matrisi.
  'sequenceIntegrityTest.ts',
  // 2027-01-01: Derin sistem E2E (Garanti beklentisi düzeltildi: yapılandırılmamış bağlantı sağlıklı görünmez).
  'deepE2ESystemTest.ts',
  // 2026-12-31: Tekrarlayan gider/maaş + vade hatırlatma + PWA + e-SMM/müstahsil uçları.
  'recurrenceDuePwaHizliDocumentsTest.ts',
  'serviceEntitlementsTest.ts',
  'hizliDealerPortalTest.ts',
  'productionProvisioningTest.ts', 'productionTenantTest.ts', 'membershipIsolationTest.ts',
  // 2026-12-30: Dış mali müşavir — tek hesapla bağlı firmalar, salt-okunur kapı, evrak talebi.
  'externalAccountantScopeTest.ts', 'credentialVaultRegressionTest.ts', 'credentialMaskRegressionTest.ts',
  'faz252bPermissionRegistryTest.mjs', 'faz252dFrontendMatrixAlignmentTest.mjs',
  'faz27EnvironmentConfigTest.ts', 'phase19GuidFindUnitTest.ts',
  'faz29UatScenarioSuite.ts', 'phase32CreditLifecycleTest.ts', 'productionReadinessTest.ts', 'storageWriteFailureTest.ts',
  'xsltStudioScenarioTest.ts',
  'ublParserTest.ts',
  'incomingDocumentIngestionTest.ts',
  // 2026-09-29: Operasyon durumu (YENİ/EŞLEŞTİRME BEKLİYOR/HAZIR/İÇERİ ALINDI/HATA)
  // türetme kuralları. Durum yanlış türetilirse operatörün iş listesi bozulur.
  'incomingDocumentStatusTest.ts',
  // 2026-09-28: Gelen belge YETKİ + SAYFALAMA sözleşmesi. Gerçek router'ı mount
  // edip HTTP isteği atar — `einvoice.view` katalogda olmadığı için COMPANY_ADMIN
  // dahil herkesin 403 aldığı hata, statik/registry testleri YEŞİLKEN ortaya
  // çıkmıştı; yalnız gerçek istek bunu yakalayabilir.
  'incomingDocumentAuthzTest.ts',
  // 2026-09-29: A–O ZORUNLU MATRİS. Tek satır / 10 satır / 100 satır, aynı
  // belgede %1+%10+%20 KDV, iskontolu satır (çift indirim yok), TRY dışı para
  // birimi (kur UYDURULMADAN engellenir), transaction ortasında hata → TAM geri
  // alma, XXE yükü (diske yazılmaz). G/H/I/J/L/M/N maddeleri kendi dosyalarında
  // koşar; bu dosya onların yerinde durduğunu programatik olarak da doğrular.
  'incomingDocumentMatrixTest.ts',
  // 2026-09-29: ENTEGRATÖRDEN ÇEK senkron sözleşmesi (16 senaryo). Bu dosya
  // sağlayıcıyı YEREL taklit ile değiştirir; Hızlı Bilişim'e ÇIKMAZ. Ölçtüğü
  // şey yalnız "çalışıyor mu" değil: 401/500/timeout'ta sessizce "0 belge"
  // denmemesi, mükerrerin SAYILMASI (0 gösterilmesi operatörü yanıltıyordu),
  // tarih aralığının sunucuda 90 güne sınırlanması ve her senkron sonrası
  // stok/cari/fatura/stok hareketinin DEĞİŞMEMESİ.
  'incomingProviderSyncTest.ts',
  // 2026-09-30: SAĞLAYICI YANIT SÖZLEŞMESİ. Canlıda "1 yeni / 15 mükerrer"
  // üreten ve havuzda içeriği okunamayan TEK kayıt bırakan sessiz bozulmanın
  // regresyonu. Ölçülen gerçek şekil: liste PascalCase (`UUID`, `DocumentId`,
  // `TargetIdentifier`, …), içerik ise `{ DocumentFile: "<base64>" }`.
  // 28 yerel suite + 33 Playwright spec YEŞİLKEN bu hata canlıdaydı; bu dosya
  // yalnız o boşluğu kapatır. Ağa ÇIKMAZ.
  'providerResponseContractTest.ts',
  // 2026-10-01: HIZLI BİLİŞİM MÜKELLEF SORGU / PORTFÖY YÖNETİMİ. Panel sıfır
  // kayıtla açıldığında "HB'den Güncelle" çıkmazda kalıyordu ve kullanıcıya
  // teknik sağlayıcı metni ("...listele uç noktası bulunmuyor") gösteriyordu.
  // Bu dosya yeni akışı ölçer: VKN/TCKN biçim kapısı, BULUNDU/BULUNAMADI/401/
  // 429/500/timeout sınıfları, idempotent ekleme, 20 kayıtlık toplu güncelleme
  // (17/2/1), tenant izolasyonu, audit'te secret yokluğu ve MUHASEBE yetkisizliği.
  // Ağa ÇIKMAZ (sağlayıcı yerel taklit edilir).
  'hizliMusteriSorguTest.ts',
  // 2026-10-02: CANLI HATA (liste bos, KPI dolu). `params ? ...URLSearchParams(params): ''`
  // kalibi `undefined`'i "undefined" string'ine ceviriyordu; backend bunu gercek
  // arama terimi sanip TUM kayitlari eliyordu. buildQuery yalniz dolu degerleri gecirir.
  // Aga CIKMAZ (saf fonksiyon + router filtresinin kopyasi).
  'hizliQueryParamSanitizeTest.mjs',
  // 2026-10-12: İSİMLİ SATIŞ FİYAT LİSTELERİ (Perakende/Toptan/Bayi…).
  // Ürün başına tek `salePrice` alanına ek olarak liste bazlı fiyatlar,
  // carinin listeye bağlanması ve belge satırının o listeye göre fiyatlanması.
  // Bu dosya şunları ölçer: liste CRUD + tek varsayılan kuralı, liste SİLİNMEZ
  // (pasife alınır — bağlı cariler korunur), tenant izolasyonu (IDOR),
  // geçersiz fiyat girdilerinin diske yazılmaması (NaN tutar koruması),
  // kısmi güncellemede fiyatların korunması, "ne taban ne liste fiyatı yoksa
  // ürün açılmaz" kapısı, salePrice=0'ın geçerli olması ve GERİYE DÖNÜK UYUM
  // (listesiz üründe salePrice AYNEN kalır). Ağa ÇIKMAZ.
  'priceListContractTest.ts',
  // 2026-10-12: ÜRÜN VARYANTLARI + SUNUCU GÖRSEL YÜKLEME. Özellik tanımları
  // (Renk/Ebat…), ürün varyantları (kendi stoğu/barkodu/fiyatı), belge satırında
  // varyant zorunluluğu ve `data/uploads/products/` altına görsel kaydetme.
  // Bu dosya şunları ölçer: özellik CRUD + pasife alma, değer kimliği koruması,
  // tenant izolasyonu (IDOR), geçersiz varyant atılması, varyantsız üründe
  // davranışın korunması, varyant stok düşüşü ve toplam formülünün değişmemesi,
  // görsel mime/boyut kapıları ve tenant klasörü dışına erişilememesi. Ağa ÇIKMAZ.
  'variantContractTest.ts',
  // 2026-10-12: KULLANICI GÖRÜNÜRLÜK KAPSAMI (muhasebeci yetkilendirme).
  // Menü anahtarları + kasa/banka/personel/vergi kapsamı ve bu kapsamın VERİ
  // uçlarında (kasa/banka listeleme) gerçekten uygulanması. Kapsam yoksa tam
  // görünüm, boş liste kısıtlama değil, IDOR koruması ve audit kaydı ölçülür.
  // Ağa ÇIKMAZ.
  'userScopeContractTest.ts',
  // 2026-10-12: FATURA SERİLERİ (A/B Serisi…). Seri seçimi, sayaç ilerlemesi,
  // yabancı/pasif seri reddi, sayaç geri alınamaz, tenant izolasyonu ve
  // serisiz faturada eski sayaca düşüş (geriye dönük uyum). Ağa ÇIKMAZ.
  'invoiceSeriesContractTest.ts',
  'invoicePreferencesContractTest.ts',
  // 2026-10-12: TASLAK FATURA PDF (gelen + giden). Sunucu yazdırılabilir HTML
  // üretir (TASLAK damgalı), istemci PDF'e çevirir. Gönderilmiş/işlenmiş belge
  // buradan alınamaz, TASLAK bandı zorunlu, tutarlar ERP kaydıyla birebir.
  // Ağa ÇIKMAZ (sunucuda PDF motoru yoktur).
  'draftPdfContractTest.ts',
  // 2026-10-12: GİB FATURA TİPLERİ (sekmeli vergi seçimi). 8 geçerli tip
  // (KONAKLAMA + SGK dahil) aynen saklanır, geçersiz tip 400, hesap formülü
  // değişmez. Ağa ÇIKMAZ.
  'invoiceTaxTypeContractTest.ts',
  // 2026-10-15: RAPOR TENANT İZOLASYONU. Legacy `/api/reports/*` (7 uç)
  // tenant filtresizdi — HER firma TÜM firmaların verisini görüyordu.
  // İki tenant'lı veride A kendi verisini görür, B sıfır görür. Ağa ÇIKMAZ.
  'reportsTenantIsolationTest.ts',
  // 2026-10-17: KASA/BANKA TENANT İZOLASYONU. `/api/cash`, `/api/banks`,
  // `/api/dashboard/summary` ve `/api/products` (depo) sahipliği kayıt
  // KİMLİĞİ dizesinden çıkarıyordu (`id.includes(tenantId)`, `isDefault`,
  // `!id.startsWith('cash-tnt-')`). B firmasının token'ı A'nın kasa/banka
  // kayıtlarını ve HAREKETLERİNİ okuyabiliyor; `POST /api/cash/transaction`
  // yabancı kasanın BAKİYESİNİ değiştirebiliyordu. Bu dosya sahipliğin TEK
  // KAYNAKTAN (tenantId/companyId alanı) okunduğunu, yazma yolunun IDOR
  // kapısını, geçiş verisinin varsayılan firmada kaldığını ve yeni kayıtların
  // AÇIK damgayla yazıldığını ölçer. Ağa ÇIKMAZ.
  'cashBankTenantIsolationTest.ts',
  'negativeBalanceSettingsTest.ts',
  // 2026-10-17: DEPO SAHİPLİĞİ + STOK HAREKETİ KAPISI (P0).
  // Eski hâlde `POST /api/products` ve `POST /api/products/adjust` depo
  // seçimini `|| draft.warehouses[0]` ile DOLDURUYORDU: B firması A'nın
  // deposuna stok yazabiliyor, hiç depo yoksa ürün `warehouseId`'siz
  // kalıyordu. Bu dosya boş/geçersiz/yabancı deponun REDDEDİLDİĞİNİ,
  // `StockMovement`'ın tenantId'siz yazılamadığını, geri alınan işlemin
  // stoğu DEĞİŞTİRMEDİĞİNİ ve sahipsiz deponun HİÇBİR firmaya açılmadığını
  // ölçer. N1–N8 negatif senaryoları tek tek kanıtlanır. Ağa ÇIKMAZ.
  'warehouseTenantIsolationTest.ts',
  // 2026-10-19: ÇAPRAZ-TENANT IDOR TARAMASI (P0 devamı).
  // Depo kapısı kapandıktan sonra geriye "başka firmanın KAYDINI kimliğiyle
  // okuyup/yazabilme" sınıfı kaldı. Bu dosya B firmasının gerçek kayıtlarını
  // kurar, A kimliğiyle 12 router'ın `/:id` uçlarını dener: yabancı kayıt
  // 403/404 almalı, kendi kaydı 2xx almalı (aşırı kilit de hata sayılır).
  // Liste uçlarında gövde sızıntısı da taranır. Ağa ÇIKMAZ.
  'crossTenantIdorTest.ts',
  // 2026-10-17: KAPSAMLI RAPOR FİLTRELERİ + DETAY RAPORLARI.
  // `/api/v1/reports/detail/*` uçları geçersiz filtreyi SESSİZCE boş liste
  // yapmıyor, açık 400 dönüyor (bozuk tarih/tutar/ters aralık); cari ekstre
  // defteri, varyant stok kırılımı ve kasa/banka hareket dökümü tutarlılığı
  // ölçülüyor; B firması A'nın kimliğini filtre olarak verse bile kayıt
  // göremiyor (parametre yetki kanıtı değildir). Ağa ÇIKMAZ.
  'reportFilterDetailTest.ts',
  // 2026-10-17: v1 DOĞRUDAN KAYIT KALICILIĞI (orders/quotes/waybills/cash).
  // HTTP 201 dönmek kayıt anlamına GELMEZ: bayat `db` referansı yüzünden uç
  // "kaydedildi" derken satır diske yazılmıyordu. Test her uç için kaydı DİSKTEN
  // yeniden okuyarak doğrular; irsaliyede stok hareketi + ürün stoğu düşümü de
  // ölçülür. Yalnız localhost'a bağlanır.
  'directCreatePersistTest.ts',
  // 2026-10-17: RAPOR OLUŞTURUCU MANTIĞI (saf fonksiyonlar). Boş filtre
  // "seçili değil" demektir ve satır ELENMEZ; dolu ürün/varyant/durum/tutar
  // filtreleri KATI süzer (alanı taşımayan satır da elenir, tarih hariç);
  // tutar MUTLAK değerle ölçülür (çıkış satırı da eşiğe takılır); gruplama
  // toplamı satır toplamına EŞİTTİR. Ağa ÇIKMAZ.
  'reportBuilderLogicTest.ts',
  // 2026-10-15: VKN İLE KAYIT + 14 GÜN DENEME + E-DÖNÜŞÜM KARAR KAPISI.
  // Kayıtta e-Fatura/e-Belge seçimi sorulmaz (ön muhasebe doğrudan açılır),
  // deneme bitince karar zorunludur (kilitli veri uçları 403). Hızlı Bilişim
  // YEREL taklit edilir; dışarı tek istek (SMTP dahil) çıkmaz. SMTP
  // bilerek boştur: mail QUEUED kalır, SENT asla uydurulmaz. Ağa ÇIKMAZ.
  'registrationTrialGateTest.ts',
  'memberPackageOpeningTest.ts',
  // 2026-10-20: SIFIR TUTAR KAPISI. Canlıda SAT-2026-000005 (RETAIL_POS, 3×0 TL)
  // stok çıkışı doğurdu, alacak doğurmadı, nedeni hiçbir yerde yazmıyordu.
  // Bu dosya kapının İKİ yazma yolunda da (legacy `/api/invoices` ve
  // `/api/v1/invoices`) çalıştığını, gerekçesiz sıfır satışın HİÇBİR ŞEY
  // yazmadan reddedildiğini, gerekçelinin belgeye + denetim kaydına geçtiğini
  // ve ALIŞ/PROFORMA ile toplamı > 0 olan işlemlerin ENGELLENMEDİĞİNİ ölçer.
  // Ağa ÇIKMAZ.
  'zeroPriceGateContractTest.ts',
  // 2026-12-01: ÜYELİK E-POSTA DOĞRULAMASI. Kayıt artık JWT vermiyor; kod
  // doğrulanmadan oturum açılmıyor. Bu dosya 19 değişmezi ölçer: kod düz metin
  // saklanmıyor, tek kullanımlık, süreli, deneme sınırlı; yeniden gönderim
  // eskisini öldürüyor; şifre hiçbir e-postada/logda yok; eski hesaplar
  // kilitlenmiyor. Ağa ÇIKMAZ (SMTP + Hızlı Bilişim yerel taklit).
  'registrationEmailVerificationTest.ts',
  // 2026-12-01: ÜRETİM MIDDLEWARE ZİNCİRİ. `serviceEntitlementsTest` gibi
  // testler route'u doğrudan bağlar; bu, PUBLIC erişim sınırını kanıtlamaz.
  // Bu paket zinciri üretimdeki sırayla kurar (defaultDeny → requireAuth →
  // e-posta doğrulama → üyelik → paket) ve kapalı eski kayıt yolunun anonimde
  // 401 verdiğini, doğrulanmamış hesabın başka yoldan üretilmiş token'la bile
  // korumalı uca giremediğini ölçer. Ağa ÇIKMAZ.
  'uretimZinciriEntegrasyonTest.ts',
  // 2026-12-16: MUHASEBE ÇEKİRDEĞİ (Logo Cloud uyarlaması). Operasyonel
  // kayıtlardan (fatura/gider/kasa/banka/çek/cari fiş) türetilen yevmiye
  // fişleri: borç=alacak, mizan/bilanço denkliği, gelir tablosu, kebir,
  // yansıtma şablonu değişikliği, gerçekleşmiş kur farkı (602/656), tenant
  // izolasyonu ve HTTP yetki kapıları (401/403). Ağa ÇIKMAZ.
  'accountingLedgerTest.ts',
  // 2026-12-16: MALİYET KATMANI (Logo Cloud uyarlaması). FIFO/LIFO/hareketli
  // ortalama/son alış: katman tüketimi, transfer nötrlüğü, negatif stok fallback,
  // stok değerleme, SMM/kârlılık (irsaliyeden dönüşen fatura dahil), tenant izolasyonu,
  // HTTP yetki ve eski profit-loss değişmezliği. Ağa ÇIKMAZ.
  'costingServiceTest.ts',
  // 2026-12-16: SERİ / LOT TAKİBİ (Logo Cloud uyarlaması). Ürün politikası
  // doğrulaması (lot zorunlu, adet kadar benzersiz seri; girişte mükerrer red,
  // çıkışta stokta olmayan seri red), lot bakiyesi, seri/lot raporu (expired/
  // expiringSoon/arama), tenant izolasyonu, HTTP yetki ve fatura entegrasyonu.
  'serialLotServiceTest.ts',
  // 2026-12-17: SERİ / LOT GENİŞLETME (Logo Cloud ek özellikleri). Manuel
  // stok düzeltme ve depo transferinde seri/lot zorunluluğu; irsaliyede
  // seri/lot doğrulaması ve faturalaşmaya taşınması; fatura iptalinde serinin
  // stoğa dönmesi; hareket dökümü / miktar özeti / SKT dökümü uçları; seri
  // üretimi + SKT önerisi; tanımlı ve "bu müşteri" son fiyat kapsamı. Ağa ÇIKMAZ.
  'serialLotExtendedTest.ts',
  // 2026-12-17: NİŞ BELGE TÜRLERİ (Logo Cloud: ihraç kayıtlı, fason, konsinye,
  // numune, proforma, kur farkı…). Bilgi amaçlı sınıflandırma: GİB tipi ve hesap
  // DEĞİŞMEZ; bilinmeyen değer 400; verilmezse alan yok. Ağa ÇIKMAZ.
  'invoiceSubTypeTest.ts',
  // 2026-12-17: DÖNEM KİLİDİ (eklemeli). Kilitli aya fatura (legacy + v1 motor)
  // ve gider yazımı 409 PERIOD_LOCKED; başka ay açık; tenant izole; RAPOR 403.
  // Kilit POST/DELETE /api/v1/accounting/period-locks. Ağa ÇIKMAZ.
  'periodLockTest.ts',
  // 2026-12-17: REÇETE / ÜRÜN AĞACI (BOM) — Logo Cloud "Hızlı Üretim" uyarlaması.
  // Doğrulama, çok seviyeli patlatma (fire + toplama), döngü koruması,
  // HTTP CRUD + tenant izolasyonu; YALNIZ HESAPLAYICI (stok/fatura değişmez). Ağa ÇIKMAZ.
  'recipeTest.ts',
  // 2026-12-17: CARİ MUTABAKAT BEYANI / e-MUTABAKAT (Logo Cloud "Online Mutabakat").
  // Snapshot (para birimi ayrı), DRAFT→SENT→CONFIRMED|DISPUTED→CANCELLED geçişleri,
  // public token (yalnız SENT görünür), tenant izolasyonu, authz. Bakiye DEĞİŞMEZ. Ağa ÇIKMAZ.
  'reconciliationTest.ts',
  // 2026-12-17: ONAY AKIŞI (Logo Cloud "Bildirim ve Onay Yönetimi"). Kural CRUD
  // (belge türü + tutar aralığı → onaycı rolü + sıra), tutar eşleşmesi, fatura
  // (legacy + v1) ve giderde 409 APPROVAL_REQUIRED kapısı; APPROVED talep
  // geçirir, PENDING/yabancı firma talebi geçmez; kural yokken eski davranış. Ağa ÇIKMAZ.
  'approvalFlowTest.ts',
  // 2026-12-17: GÖNDERİCİ KİMLİĞİ. Tüm giden mailler sabit
  // "İŞBEY CLOUD" <noreply@isbey.com.tr> ile gider; MAIL_FROM/MAIL_FROM_NAME
  // sabiti ezemez; eksik SMTP davranışı değişmez. Ağa ÇIKMAZ.
  'mailSenderIdentityTest.ts',
  // 2026-12-18: KALAN İŞLER TURU. e-Mutabakat bildirim e-postası (kuyruk +
  // GERÇEK durum; SMTP yoksa QUEUED, sahte SENT yok) + public onay sayfası
  // bağlantısı; onay kapısı PURCHASE_ORDER / kasa / banka COLLECTION-PAYMENT
  // (409 APPROVAL_REQUIRED, hiçbir şey yazılmaz); faz8 mesaj geçmişi IDOR
  // (başka firma konuşması 404) ve görev/mesajda gövde kimliği yerine oturum
  // kimliği. Ağa ÇIKMAZ (test SMTP kancası).
  'kalanIslerTest.ts',
  // 2026-12-16: ÜRÜN SINIFLANDIRMA (Logo Cloud uyarlaması). Kategori/grup CRUD,
  // hiyerarşi döngü koruması, ürün sayısı, groupName eşitleme, marka/model/SKU +
  // seri/lot bayrakları, tenant izolasyonu ve HTTP yetki. Ağa ÇIKMAZ.
  'productTaxonomyTest.ts',
  // 2026-12-16: OTOMATİK TEDARİK ÖNERİSİ (Logo Cloud uyarlaması). Kritik stok →
  // önerilen miktar/fiyat, son alış tedarikçisi (yoksa atama YOK), tedarikçi
  // başına ayrı taslak PURCHASE_ORDER, tedarikçisiz kalem guard, tenant izolasyonu.
  'autoReplenishmentTest.ts',
  // 2026-12-16: TEMİNAT MEKTUPLARI (Logo Cloud uyarlaması). Alınan/verilen
  // takip kaydı: doğrulama, durum geçişleri (geri dönüşsüz), silme kapısı,
  // ACTIVE toplamları, süre dolma işareti, tenant izolasyonu, bakiye değişmezliği.
  'lettersOfGuaranteeTest.ts',
  // 2026-12-16: TAKSİT PLANI + ÇEK KISMİ TAHSİL (Logo Cloud uyarlaması).
  // Plan takvimi, ödeme guardları (bakiyeyi aşamama, iptal yasağı), upcoming
  // listesi, çek kısmî tahsili ve tam kapanışta yalnız kalan bakiye (çift yok).
  'installmentsTest.ts',
  // 2026-12-17: CARİ BAKİYE KAPAMA (Logo Cloud uyarlaması). Açık borç/alacak
  // kalemleri, FIFO otomatik + elle eşleştirme, kısmi kapama, iptalle kalan
  // tutarın geri gelmesi, kalan aşımı/yanlış yön reddi, tenant izolasyonu,
  // yetki ve cari hareket/bakiyenin DEĞİŞMEZLİĞİ. Ağa ÇIKMAZ.
  'balanceClosingTest.ts',
  // 2026-12-17: EK RAPORLAR (Logo Cloud uyarlaması). Stok Envanteri (hareket
  // kaynaklı net, varyant, dönem/depo/kritik/arama), Tahsilat Analizi (kasa +
  // banka + çek; kısmi çift sayım yok), Çek-Senet Durum Listesi (vade/gecikme/
  // kısmi kalan/tür/yön). Tenant izolasyonu, authz, salt okunurluk. Ağa ÇIKMAZ.
  'extraReportsTest.ts',
  // 2026-12-17: ÖDEME EMRİ FİŞİ / ÖDEME PLANI (Logo Cloud uyarlaması). Fiş
  // oluşturma bakiye değiştirmez; uygulama tek kasa/banka + cari hareketi
  // üretir; çift uygulama/uygulanmış iptal 409; cari tipi guard; yetersiz
  // bakiye; iptal; plana bağlama; tenant izolasyonu + yetki. Ağa ÇIKMAZ.
  'paymentOrderSlipTest.ts',
  // 2026-12-17: SAYIM FARKI FİŞİ (Logo Cloud uyarlaması). Tamamlanmış sayımdan
  // fazla→GİRİŞ / eksik→ÇIKIŞ düzeltme hareketi; sıfır fark atlanır; sayım
  // başına tek fiş (409); hemen veya sonradan uygulama (çift uygulama 409);
  // tenant izolasyonu + yetki + sayım kaydı değişmezliği. Ağa ÇIKMAZ.
  'stockCountVarianceSlipTest.ts',
  // 2026-12-17: REZERVE STOK HESABI (Logo Cloud uyarlaması). Açık satış
  // siparişlerinin sevk edilmemiş kalanı rezervedir; kullanılabilir = mevcut
  // − rezerve. İptal/teslim/satın alma/kısmi sevk dışlamaları; ürün listesi
  // ek alanları; tenant izolasyonu + yetki + salt okunurluk. Ağa ÇIKMAZ.
  'reservedStockTest.ts',
  // 2026-12-17: LOGO CLOUD EKRANLARI KOMUT PALETİ. Yeni ekranlar (Sayım Farkı,
  // Seri/Lot, Kategori/Grup, Teminat, Taksit, Ödeme Emri, Bakiye Kapama,
  // Envanter/Tahsilat, Maliyet) aramayla bulunur; tercih adları doğru; yetki
  // kapısı çalışır; kimlikler tekil. Ağa ÇIKMAZ.
  'logoCloudNavigationTest.ts',
  // 2026-12-17: CARİ ÇALIŞMA KOŞULLARI (Logo Cloud "Çalışma Koşulları" uyarlaması).
  // Eklemeli alanlar (tevkifat oranı, cari iskonto 1-5, KDV uygulanmaz); verilmezse
  // kayıtta yok; PUT allowlist mass-assignment kapısı; bakiye dokunulmaz; tenant izolasyonu. Ağa ÇIKMAZ.
  'customerWorkTermsTest.ts',
  // 2026-12-30: Malzeme fişleri (AMBAR/Üretimden Giriş/Sayım) + eksiden satış kapısı
  // (ürün tiki / tek seferlik kabul, kodlu 409; seri kuralı bypass edilmez).
  'stockSlipNegativeSaleTest.ts',
  // 2026-12-30: Pano durum bilgileri (tahsilat/ödeme açık kalemleri, bu ay KDV,
  // bankaya bağlı hesaplar, 60 günlük vade çizelgesi; tenant izolasyonu).
  'dashboardStatusInfoTest.ts',
  // 2026-12-19: CARİ FİYAT TİPİ + PARA BİRİMİ + GÜNLÜK KUR ÇEVİRİMİ. Cari kartı
  // defaultPriceBasis/currency (legacy+v1 POST/PUT, 400 geçersiz, tenant);
  // GET /api/exchange-rates/daily (401/400/önbellek/sahte kur yok);
  // price-quote dövizli tanımlı fiyatı günlük TCMB kuruyla TRY'ye / çapraz
  // dövize çevirir (USD 100×40=4000 TL; EUR→USD 45/40=112.5); kur yoksa
  // 422 RATE_UNAVAILABLE. Ağa ÇIKMAZ (TCMB sağlayıcı taklit).
  'customerPriceCurrencyTest.ts',
  'incomingLotSerialTest.ts',
  'customerDeleteAndCategorySeedTest.ts',
  // 2026-12-21: TEKLİF ŞABLONU — cari kartına özel şablon + teklifte miras/ezme.
  'quoteTemplateTest.ts',
  // 2026-12-20: MARKA LİSTESİ + TC/VKN ZORUNLULUĞU KALKTI. Ürünlerin brand
  // alanından türetilen marka listesi (tenant izole) + toplu yeniden adlandırma
  // (yalnız brand değişir); VKN'siz cariyle satış faturası legacy+v1 kaydedilir
  // (mükellefiyet sorgusu atlanır), VKN varsa sorgu sürer; firma ayarları
  // VKN'siz kaydedilir. Ağa ÇIKMAZ.
  'productBrandsNoTaxRequirementTest.ts',
  // 2026-12-20: SAHA TAHSİLATI ONAY KAPISI (docs/132 §3 İş B). Kural yokken
  // eski davranış (<100k otomatik); COLLECTION kuralı eşleşince sabit eşik
  // devre dışı → PENDING_APPROVAL, kasa/cari yazılmaz; /approve sonrası yazılır.
  'fieldCollectionApprovalGateTest.ts',
  // 2026-12-17: ÜRÜN ORANLARI (Logo Cloud "Oranlar" sekmesi uyarlaması). Eklemeli
  // alanlar (tevkifat, iskonto 1-5, KDV uygulanmaz); verilmezse kayıtta yok;
  // GET/PUT round-trip; vatRate değişmez; tenant izolasyonu. Ağa ÇIKMAZ.
  'productRatesTest.ts',
  // 2026-12-17: AÇIK İRSALİYE RAPORU (Logo Cloud "Açık İrsaliye Raporu"). Yalnız
  // PENDING; lineGrandTotal öncelikli / yoksa lineTotal+KDV; tür/cari/arama/tarih
  // filtreleri; cari özet; tenant izolasyonu; yetki; geçersiz → 400. Ağa ÇIKMAZ.
  'openWaybillsReportTest.ts',
  // 2026-12-17: İRSALİYE TAŞIYICI/DORSE/ŞOFÖR ALANLARI (Logo Cloud "Taşıyıcı VKN /
  // Dorse Bilgileri" uyarlaması). carrierTaxNumber, trailerPlate, driverPhone;
  // eklemeli/opsiyonel; trim + uzunluk sınırı; GET listesinde; tenant izolasyonu. Ağa ÇIKMAZ.
  'waybillCarrierFieldsTest.ts',
  // 2026-12-17: SABİT KIYMET / AMORTİSMAN (Logo Cloud "Sabit Kıymet" uyarlaması).
  // Doğrusal takvim (son ay kalanı kapatır, kalıntı tabanı), asOf özet, elden
  // çıkışta kesme, doğrulama 400, API CRUD, RAPOR 403, tenant izolasyonu. Ağa ÇIKMAZ.
  'fixedAssetTest.ts',
  // 2026-12-17: ONAY MERKEZİ YETKİSİ (güvenlik). Yazma uçları (talep + karar)
  // artık cash.create izni ister; RAPOR yazamaz (403) ama okuyabilir; token yok
  // 401; tenant izolasyonu. Ağa ÇIKMAZ.
  'approvalsAuthTest.ts',
];
// 2026-12-17: isteğe bağlı süit filtresi — `--filter=anahtar` (virgülle çoklu).
// Örn: `node tools/test-local.mjs --filter=balance,payment` yalnız eşleşenleri koşar.
// Filtre yoksa davranış AYNEN eskisi gibi tüm süitleri koşar.
const filterArg = process.argv.find(a => a.startsWith('--filter='));
const filters = filterArg ? filterArg.slice('--filter='.length).split(',').map(x => x.trim().toLowerCase()).filter(Boolean) : [];
const selected = filters.length ? suites.filter(s => filters.some(f => s.toLowerCase().includes(f))) : suites;
if (filterArg && (!filters.length || filters.some(f => !suites.some(s => s.toLowerCase().includes(f))))) {
  console.error('Test filtresindeki her değer en az bir test grubuyla eşleşmelidir.');
  process.exit(1);
}
let failures = 0;
for (const suite of selected) {
  const result = spawnSync(process.execPath, ['--import', 'tsx', `server/tests/${suite}`], {
    stdio: 'inherit', timeout: 120000,
    env: { ...process.env, NODE_ENV: 'test',
      DATABASE_PATH: path.join(directory, suite === 'phase32CreditLifecycleTest.ts' ? 'phase32-credit-lifecycle.test.json' : `${suite}.json`),
      JWT_SECRET: crypto.randomBytes(48).toString('hex'),
      HIZLI_BILISIM_ALLOW_PROD: 'false', HIZLI_BILISIM_IS_TEST_MODE: 'true',
    },
  });
  if (result.status !== 0) { failures++; console.error(`FAIL: ${suite}`, result.error?.message || ''); }
}
console.log(`Local suites: ${selected.length - failures} PASS / ${failures} FAIL${filters.length ? ` (filtre: ${filters.join(',')})` : ''}`);
process.exitCode = failures ? 1 : 0;
