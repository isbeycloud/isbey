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
