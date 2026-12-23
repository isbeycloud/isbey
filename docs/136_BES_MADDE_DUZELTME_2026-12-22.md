# 136 — BEŞ MADDELİK DÜZELTME (2026-12-22)

Kullanıcının bildirdiği beş sorun koddan ölçülerek düzeltildi. Muhasebe/stok/KDV
mantığı ve DB şeması DEĞİŞMEDİ; yalnız eklemeli alanlar ve davranış düzeltmeleri.

## 1. Gelen faturada lot/seri bilgisini oku, kaydet, alış faturasına eşle
- `server/services/ubl/ublParser.ts`: `cac:Item/cac:ItemInstance` (LotNumberID,
  SerialID, BestBeforeDate, ManufactureDate) ve `AdditionalItemProperty` (Lot No,
  Seri No, SKT, Üretim Tarihi) okunur. Belgede olmayan alan YAZILMAZ.
- `server/db/schema.ts` + `src/types/index.ts`: `IncomingInvoiceItem`,
  `IncomingDespatchItem`, `ParsedUblLine` üzerine eklemeli lot/seri alanları.
- `server/services/incomingInvoiceService.ts` / `incomingDespatchService.ts`:
  senkronda kalemlere yazılır; onayda alış faturası satırına / stok hareketine
  taşınır. Onay ekranındaki kullanıcı düzeltmesi belgedekini EZER. Takipli
  üründe bilgi yoksa doğrulama motoru AÇIK hata verir (sessiz lot'suz giriş yok).
- `src/components/modules/edonusum/IncomingMatchModal.tsx`: belgedeki lot/seri
  görünür; satır bazında düzeltme alanları (lot, seri, SKT, üretim).
- `src/components/modules/edonusum/IncomingDocumentDetail.tsx`: Kalemler sekmesinde
  belgedeki lot/seri/SKT/üretim tarihi satır altında görünür.

## 2. Cari kart silme / pasife alma
- `server/services/customerDelete.ts` (yeni): kullanıcı kuralı —
  hareket yoksa direkt sil (`deletedAt`), hareket varsa devre dışı bırak
  (`active=false`, `status='PASSIVE'`, `deletedAt` yok).
- `server/routes/customers.ts`: eksik DELETE ucu eklendi; liste/detay
  `deletedAt` süzgeci eklendi (v1'de silinen kart ana listede kalıyordu).
- `server/routes/v1/customers.ts`: DELETE aynı servisi kullanır.
- `src/services/api.ts`: `deleteCustomer`.
- `src/components/modules/cari/CustomerListView.tsx`: silme/pasife alma butonu
  (onaylı), devre dışı rozeti, satır içi hata kutusu.

## 3. Döviz kuru otomatik
- `src/components/modules/satis/NewInvoiceModal.tsx`: taslak geri yüklemede kur
  yoksa otomatik çekilir; alış için `AlisKur`, satış için `SatisKur`; "Kuru
  Getir" ve hata durumunda görünür "Tekrar dene" düğmesi. Kur uydurulmaz.
- `src/components/modules/edonusum/HizliInvoiceCreateModal.tsx` zaten butonla
  TCMB kuru çekiyor (değişmedi).

## 4. Hata mesajları görünür
- `src/context/ToastContext.tsx`: hata toast'ları kendiliğinden kapanmaz,
  kapatılana kadar kalır; aynı mesaj yığılmaz; `role=alert`.
- `src/index.css`: toast konteyneri üst-orta, yüksek z-index.
- Kalıcı modal-içi hata kutuları: NewInvoiceModal, CustomerModal, ProductModal,
  WaybillModal, QuoteModal, QuickProductCreateModal.

## 5. Stok ilk kayıtta kategori
- `server/services/stockService.ts`: `seedStockMetadata` firma bazlı; ID'ler
  firma + benzersiz son ek (eski global ad çakışması ikinci firmada boş liste
  üretiyordu).
- `server/routes/v1/productTaxonomy.ts`: `GET /product-categories` firma için
  tohumlar; `assertOwnedCategoryId` ile kategori sahipliği doğrulanır.
- `server/routes/products.ts` + `server/routes/v1/products.ts`: ürün
  oluşturma/güncellemede kategori sahiplik doğrulaması.
- `src/components/common/QuickProductCreateModal.tsx`: kategori seçimi eklendi.
- `src/components/modules/stok/ProductModal.tsx`: ipucu metni güncellendi.

## Testler
- Yeni: `server/tests/incomingLotSerialTest.ts` — PASS.
- Yeni: `server/tests/customerDeleteAndCategorySeedTest.ts` — PASS.
- `server/tests/productTaxonomyTest.ts`: firma bazlı tohumlamaya göre izolasyon
  iddiası güncellendi ("B kendi kategorilerini görür, A'nınkini görmez") — PASS.
- Etkilenen diğer süitler: ublParserTest, incomingDocumentIngestionTest,
  incomingDocumentAuthzTest, incomingDocumentMatrixTest, incomingDocumentStatusTest,
  serialLotExtendedTest, serialLotServiceTest, customerPriceCurrencyTest,
  quoteTemplateTest, customerWorkTermsTest, packageNavigationTest,
  productBrandsNoTaxRequirementTest, approvalFlowTest, fieldCollectionApprovalGateTest — PASS.
- `tsc` (server + app) temiz; `oxlint` yeni dosyalarda temiz (mevcut 4 uyarı
  ilgisiz dosyalarda); `vite build` başarılı (mount dist silme EPERM nedeniyle
  çıktı `/tmp/isbey-build` dizinine yazıldı).

## 2026-12-23 — Windows tam koşumunda 17 süit 503 (kilit kök nedeni)
- Belirti: Windows'ta `npm run test` → 119 PASS / 17 FAIL. Düşenlerin tamamı
  kilit kullanan servisler (userAccounts, debtTracking, companyCards,
  whatsappStore, registrationEmailVerification, taxProfileCacheStore) ve
  `kilitMesgulKapisiTest` L0 ("kilit ürünün ilkeliyle KURULDU") FAIL.
- Kök neden: `server/services/kilit/fileLock.ts` → `atomikSahiplen` hard-link
  (`fs.linkSync`) ile sahipleniyor; `linkSync` EEXIST dışı bir kodla (Windows'ta
  EPERM/ENOTSUP) düşünce eski kod bunu yutup `false` dönüyordu → kilit ILK
  ALIMDA bile alınamıyor.
- Düzeltme: `linkSync` EEXIST dışı hata verirse `openSync(hedef, 'wx')`
  (O_CREAT|O_EXCL) atomik yedek yolu; başarısızlık ve yedek kullanımı
  `console.warn('[KILIT] ...')` ile görünür. `rename` yedeği yok (hedefi ezer).
- Test: yeni `server/tests/kilitLinkYedekTest.ts` (fs.linkSync EPERM taklidi;
  ilk alım başarılı, ikinci red, bırakma, var olan canlı kayıt ezilmez) — PASS.
- Bu ortamda 17 süitin tamamı tekrar PASS; kilit kodunda `linkSync` başka
  yerde kullanılmıyor.

## 23 Aralık 2026 — Canlı yayın doğrulaması

GitHub main dalı 64670cd sürümünden [c43efea](https://github.com/isbeycloud/isbey/commit/c43efea0b14e75c44ca8968d36bf7b7a4be92080) sürümüne ilerledi. Altı commit yayımlandı.

Yayın öncesinde ve Git gönderiminde 7/7 kontrol, 137/137 yerel süit geçti. Bağımlılık denetimi sıfır bulgu verdi. Windows üzerinde doğrudan bağlantı oluşturma işlemi başarılı oldu. EPERM hatasını taklit eden testte O_EXCL yöntemi çalıştı. Chromium ile gelen belgeler ve cari döviz için seçilen sekiz senaryo geçti. Tam Playwright paketi çalıştırılmadı.

Sunucudaki özel yedek dizininde database.prod.json.bak-20261223-025054Z oluşturuldu. JSON okundu. Python ve sha256sum kaynak ile yedekte aynı SHA256 değerini verdi.

a49d36ae6e87494ab0232fc2ac1eb41f1e92ca30c20d641962e8b1d044941bfc

Önceki index-DAfc86xx.js ve App-DlHbUoCf.js değişti. Yeni paketler yerel üretim derlemesiyle eşleşti.

| Paket | SHA256 |
|---|---|
| index-DUia9e1O.js | a90cc01c9f4575f14d4a12677721627186725c9b19987bc046c0b2e1105b12b6 |
| App-CO0vqExq.js | 5fff3648a5a345698d52b6743c72fdb9c5a09fd0f58158019e52d4317a2b4e90 |

bey360.com üzerinde değişen 12 sunucu dosyası Git ile eşleşti. /api/health 200 healthy (2.0.0) döndürdü. Oturumsuz /api/v1/product-categories, /api/v1/customers, /api/v1/quotes, /api/v1/stock-counts, /api/v1/stock-counts/variance-slips, /api/v1/product-brands ve /api/exchange-rates/daily?currency=USD istekleri 401 döndürdü. Canlıda ticari işlem yapılmadı.
