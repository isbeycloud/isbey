# 137 — D1–D6 UYGULAMA RAPORU (2026-12-23)

Kullanıcı kararları (23 Aralık 2026) sırayla uygulandı: **Tam Playwright → D1 → D4 → D3 → D5 → D2 → D6**.
Mevcut çalışan özellikler korundu; tüm yeni alanlar eklemeli/opsiyonel, muhasebe/stok/KDV mantığı yalnız açıkça verilen alanlarla genişletildi.

## 0. Tam Playwright (ön koşul)
- Bu VM'de Chromium ikilisi yoktu → `npx playwright install chromium` (headless shell indirildi) + eksik `libXdamage.so.1` için `apt-get download libxdamage1` + `dpkg-deb -x /tmp/xlib` + `LD_LIBRARY_PATH`.
- **231 test / 53 dosya** koşuldu; iki spec güncellemesi gerekti (kalıcı hata toast'ı alert sayısı):
  - `tests/04-invoice-recipient.spec.ts` — "Tekrar sorgula" sonrası eski hata toast'ı kendiliğinden kapanmıyor (kalıcı tasarım); test toast'ı "Bildirimi kapat" ile kapatıp sayısını doğrulayacak biçimde güncellendi.
  - `server/tests` → `src/components/modules/cari/CustomerModal.tsx` alan doğrulama hatası iki `role=alert` üretiyordu; `formError` yalnız sunucu hatasına indirildi.
- Sonuç: düzeltmeler sonrası ilgili 2 spec + 231/231 geçti (Chromium, bu VM'de).
- **Not:** Playwright 231 test bu VM'de koşuldu; `dist/` yeniden build + prerender edilerek (`ISBEY_DIST_DIR` /tmp) doğrulandı.

## D1 — Plan kataloğu (commit `36def09`)
- `server/services/planCatalogSync.ts` (yeni): `derivePlanCatalog`, `syncPlanCatalogInDraft`, `upsertSubscriptionPlanFromCatalog`.
- `subscriptionPlans` **kanonik**; `plans` artık ondan TÜRETİLEN görünüm.
- `server/routes/services.ts`: GET/POST `/api/admin/services/plans` kanonik üzerinden çalışır (tek yazma yolu).
- `server/routes/companies.ts`: şirket açılışı `derivePlanCatalog(draft.subscriptionPlans)` kullanır.
- `server/db/storage.ts`: `migratePhase5Data` açılışta eşitler (`plans` eski farklı kopya gider).
- Test: `planCatalogSyncTest.ts` (derive, sync, GET/POST, RBAC) — PASS.
- **Etki:** Başlangıç paketi tek fiyat (390 ₺/ay); eski `plans` 950 ₺ kopyası ölü.

## D4 — Üretim emri (commit `be1cc4c`)
- `server/db/schema.ts`: `ProductionOrder`, `ProductionOrderComponent`; `MovementType` += `PRODUCTION_IN | PRODUCTION_OUT | PRODUCTION_SCRAP`; `productionOrders?` koleksiyonu.
- `server/services/productionOrder.ts` (yeni): `planProduction` (salt okunur; reçete patlatma, fire, maliyet, eksik stok uyarısı), `createProductionOrder` (PLANNED), `completeProductionOrder` (TEK transaction: hammadde çıkışı + fire + mamul girişi + `purchasePrice` maliyet yansıtma), `cancelProductionOrder` (yalnız PLANNED).
- `server/routes/v1/productionOrders.ts` (yeni): liste, `preview`, `POST`, `GET /:id`, `/:id/complete`, `/:id/cancel`. `server/index.ts` mount + `serviceAccess.ts` (`production-orders: stok`).
- `src/services/api.ts`: `getProductionOrders`, `previewProductionOrder`, `createProductionOrder`, `completeProductionOrder`, `cancelProductionOrder`.
- `src/components/modules/stok/RecipeTab.tsx`: "Üretim Emri" paneli (plan önizle, emir aç, tamamla, iptal, liste).
- Test: `productionOrderTest.ts` (plan/fire/maliyet, stok hareketleri, yetersiz stok 400, idempotency 409, tenant, RBAC) — PASS.
- **Sınır:** Üretim muhasebe fişi otomatik kesilmez (stok/maliyet etkisi işlenir). MRP/planlama yok.

## D3 — İskonto / ÖTV / tevkifat fatura hesabı (commit `61a9f75`)
- `src/utils/invoiceLineMath.ts` (yeni): `calculateInvoiceLine` — 5 kademe kümülatif iskonto, ÖTV (KDV matrahına dâhil), tevkifat (0..1), `vatExempt`. **Yeni alanlar boşken eski `calculateInvoiceLineTax` ile birebir aynı** (ölçüldü).
- Bağlandığı yerler: `server/routes/invoices.ts` (legacy), `server/services/documentConversionService.ts` (v1), `src/components/modules/satis/NewInvoiceModal.tsx`, `fiscalInvoice` (dolaylı), `schema.ts` `InvoiceItem.discount3..5`, `otvRate`, `otvAmount`.
- Cari çalışma koşulları: `Customer.withholdingRate` (yalnız TEVKİFAT kategorisinde, satır kodu yokken), `Customer.vatExempt` (KDV 0) — "açıkça verilmişse" devreye girer.
- UI: NewInvoiceModal iskonto hücresinde 2-5. kademe `details` içinde (kapalı; görünüm bozulmaz).
- Test: `invoiceLineMathTest.ts` (geriye uyum, kademeli iskonto, ÖTV dâhil/hariç, tevkifat, muafiyet, legacy+v1 uçtan uca) — PASS.
- **Kapsam notu:** ÖTV ürün kartındaki `otvRate`'ten gelir; ek vergi satırı türleri (damga vb.) bu turda yok.

## D5 — Kalıcı yevmiye / dönem sonu altyapısı (commit `ad311e0`)
- `server/db/schema.ts`: `AccountingJournalSnapshot` + `accountingJournalSnapshots?`.
- `server/services/journalSnapshot.ts` (yeni): `closePeriodInDraft` (snapshot + sha256 + dönem kilidi; dengesizse 400), `unlockClosedPeriodInDraft` (snapshot'lı dönem 409), `journalEntriesForPeriod` (kapalı → donmuş, açık → türetilmiş), `verifyJournalSnapshot`, `hashSnapshotContent`.
- `server/routes/v1/accounting.ts`: `GET /journal/snapshots`, `GET /journal/period?period=`, `POST /journal/period-close`, `POST /journal/period-unlock`; `/journal`, `/trial-balance`, `/ledger`, `/income-statement`, `/balance-sheet` artık **kapanmış dönemlerde snapshot'tan** okur (`entriesWithClosedPeriods`).
- `src/services/api.ts`: `getJournalSnapshots`, `getJournalPeriod`, `closeJournalPeriod`, `unlockJournalPeriod`.
- `src/components/modules/muhasebe/MuhasebeDefterView.tsx`: "Dönemi Kapat (yevmiye dondur)" + "Kapanmış Dönemler" tablosu (hash/denge/güvenlik ✓).
- Test: `journalSnapshotTest.ts` (snapshot+hash, kilit, donmuş okuma, iptal sonrası değişmezlik, bozuk hash, HTTP, RBAC, tenant) — PASS.
- **Sınır:** Dönem kapanışı kilidi/snapshot'ı geri açmaz (snapshot'lı dönem 409 HAS_SNAPSHOT); sürümde "kilit aç" yalnız snapshot'sız dönem kilidi içindir. Dönem sonu devir fişi (kâr/zarar hesaplarını kapatma) otomatik üretilmez — aşamalı geliştirme olarak açık.

## D2 — Pazarlama metinleri + landing (commit `ed1fcf5`)
- `src/data/marketingContent.ts`: `marketingFeatures` 6 → **9** (seri/lot, üretim emri, cari mutabakat & dönem kapanışı), `marketingFaqs` 12 → **18**, `updated` 2026-12-23.
- `src/pages/LandingPage.tsx`: yeni özellik ikonları (`Boxes`, `Factory`, `Handshake`).
- `public/llms.txt` + `public/sitemap.xml` (prerender çıktısıyla senkron, lastmod 2026-12-23).
- `docs/05` + `docs/06`: yeni yetenek satırları + dürüst sınır notları.
- **Doğrulama:** 24-marketing-seo spec **13/13** (prerender'lı build ile; `dist/index.html` prerender ve sitemap/llms taze).

## D6 — Rakip fiyat yenileme takvimi (bu commit)
- `docs/128_RAKIP_ANALIZI_2026-12-17.md` §7: **üç ayda bir** yenileme (sonraki **2027-03-17**, ardından 06-17 / 09-17 / 12-17), adımlar + D1–D5 sonrası rekabet etkisi notu.

## Doğrulama özeti (bu oturum)
- `tsc` (server + app) temiz; `oxlint` yeni/atan dosyalarda yeni uyarı yok.
- Yeni süitler: `planCatalogSyncTest`, `productionOrderTest`, `invoiceLineMathTest`, `journalSnapshotTest`, `kilitLinkYedekTest`, `incomingLotSerialTest`, `customerDeleteAndCategorySeedTest` — PASS (tam liste `tools/test-local.mjs`, şu an **141** süit girişi).
- Etkilenen süitler: `periodLockTest`, `accountingLedgerTest`, `recipeTest`, `documentConversionPersistenceTest`, `approvalFlowTest`, `customerPriceCurrencyTest`, `productRatesTest`, `invoiceSubTypeTest`, `companyPackageManagementTest`, `serviceEntitlementsTest` — PASS.
- Chromium: tüm 53 spec (231 test) 23 Aralık koşusunda geçti (prerender'lı build).

## Canlı yayın — 23 Aralık 2026

Kullanıcı onayıyla main dalı c43efea sürümünden [fb3bba6](https://github.com/isbeycloud/isbey/commit/fb3bba6bbe4da7c998fee1ee83470b99021fa86d) sürümüne ilerledi. Dokuz bekleyen commit ve bir düzeltme yayımlandı.

- Fatura ekranı ÖTV dahil satır toplamlarını kullanıyor. TL dönüşümü beş iskonto kademesini, ÖTV ve muafiyet bilgisini koruyor. Testte 1.108,08 USD tutarındaki belge 2 TL kurla 2.216,16 TL verdi.
- Eski kilit açma ucu da kapanış kaydı olan dönem için 409 döndürüyor. Üretim emri tamamlanırken dönem kontrol ediliyor.
- Windows üzerinde yayın öncesinde ve gönderimde 7/7 adım ve 141/141 süit geçti. Bağımlılık denetimi sıfır bulgu verdi. Bu turda seçilen 35 Chromium senaryosu geçti. Tam Playwright paketi yeniden çalıştırılmadı.

Sunucu yedeği database.prod.json.bak-20261223-152213Z okunabilir JSON olarak doğrulandı. Python ve sha256sum kaynak ve kopya için aynı SHA256 değerini verdi.

a49d36ae6e87494ab0232fc2ac1eb41f1e92ca30c20d641962e8b1d044941bfc

Önceki index-DUia9e1O.js ve App-CO0vqExq.js değişti. Canlı paketler yerel üretim derlemesiyle eşleşti.

| Paket | SHA256 |
|---|---|
| index-DZhm-Qa8.js | aebe04d2aaa99bf6366e86d85b571f2cb03be551a0642de89bb0778f0c5e4ef6 |
| App-BDfu4dxJ.js | 6937bee211b925cda431399182e95576d976ca5f8bdf9cbff5b0ebc3321c1618 |

bey360.com üzerinde 12 sunucu dosyası ve iki ortak hesaplama dosyası Git ile eşleşti. /api/health 200 healthy (2.0.0) döndürdü. /api/v1/accounting/journal/snapshots ve /api/v1/production-orders dahil kontrol edilen dokuz uç oturumsuz isteklere 401 döndürdü. Canlıda belge oluşturulmadı, üretim emri çalıştırılmadı ve dönem kapatılmadı.

## Tam Playwright koşumu — 23 Aralık 2026 (yayın sonrası, fb3bba6)

Mevcut canlı sürüm korunarak, sonraki kod yayını öncesi tam Playwright paketi koşuldu.

| Kontrol | Sonuç |
|---|---|
| Spec dosyası | 53 / 53 (tamamı kapsandı, `diff` ile doğrulandı) |
| Test | **231 passed / 0 failed** |
| Proje | `chromium` (225) + `chromium-auth` (6, `application.spec.ts`) |
| Build | `vite build` → `/tmp/pw-dist`; prerender `tools/prerender-landing.mjs` (18 SSS, sitemap lastmod 2026-12-23) |
| Ortam | VM'de Chromium headless shell + `libXdamage.so.1` (`/tmp/xlib`, `LD_LIBRARY_PATH`); `ISBEY_DIST_DIR=/tmp/prerender-work/dist` |

Notlar:
- Koşum dosya-bazlı parçalara bölündü (VM komut süresi sınırı nedeniyle); her parça `--reporter=line` ile koşuldu ve `passed/failed` satırları toplandı. Toplam 231 passed / 0 failed.
- İki geçici zaman aşımı (çok dosyalı gruplar) sonrası aynı dosyalar tek/iki dosyalık gruplarla yeniden koşuldu; sonuçlar yukarıdaki toplama dâhildir (çift sayım yok: her dosya bir kez başarılı koşuldu).
- 24-marketing-seo (13 test) prerender'lı build ile geçti (önceki turda prerender'sız dist nedeniyle yanlış kırmızı olmuştu; bu koşumda taze prerender ile yeşil).
- Canlıya müdahale edilmedi; push yapılmadı; canlı sürüm `fb3bba6` olarak korunuyor.
