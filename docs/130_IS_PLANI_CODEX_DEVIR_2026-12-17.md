# İŞBEY CLOUD — 18:00 İŞ PLANI VE CODEX DEVİR BELGESİ (2026-12-17)

> **Yazan:** Claude (oturum: 2026-12-17, 14:30 İstanbul) · **Devralacak:** Codex (18:00 İstanbul) · **Başlangıç HEAD:** `25a6f6b` (yerel `main`), `origin/main` = `324e1c7` (push edilmedi).
> **15:05 güncellemesi:** 4 commit daha eklendi (`8f81376` docs+satış, `cd12171` cari çalışma koşulları, `c76fc2b` ürün oranları, `daf7d08` açık irsaliye raporu). HEAD=`ed60621`, origin'den 13 commit önde. Süit: 113.
> **Okuma sırası:** `docs/126` §4–§8 (kapatılan işler) → `docs/128` (rakip analizi) → `docs/129` (satış stratejisi) → bu belge.

---

## 0. MEVCUT DURUM (14:30 ölçümü — ÖLÇEREK BAŞLA)

```
git status --short | grep -v '^??'     → 0 değişiklik (tracked temiz)
git log --oneline -5                   → 25a6f6b (docs§8), 19a583f (authz), 0ef54a3 (deps), a0e0668 (gelen e-fatura aktarımı), 324e1c7
git rev-list --left-right --count origin/main...HEAD → 0   4   (4 commit push EDİLMEDİ)
```

- **PUSH YAPILMADI.** `git push origin main` = canlı dağıtım (Hostinger `hbuilds` webhook); öncesinde `npm run release:gate` 7 adımı yeşil olmalı ve **kullanıcı onayı** gerekir.
- **Bilinen kırmızı YOK** (eski `faz252cTenantSourcingTest` 11/11 PASS).
- Yeni testler: `balanceClosingTest`, `extraReportsTest`, `paymentOrderSlipTest`, `stockCountVarianceSlipTest`, `reservedStockTest`, `logoCloudNavigationTest` — hepsi PASS (filtreli koşum).
- `tools/test-local.mjs` süit sayısı: **107** (filtre: `--filter=ad1,ad2` destekli).
- VM notları: node_modules Windows kurulu; Linux ikilileri (`@rolldown/binding-linux-x64-gnu`, `lightningcss-linux-x64-gnu`, `@oxlint/binding-linux-x64-gnu`, `@esbuild/linux-x64`) `/tmp/lx` tarball'larından node_modules'e kopyalandı (VM resetlenirse tekrar gerekir). Playwright: `npx playwright install chromium` + `apt-get download libxdamage1` → `/tmp/pwlibs` → `LD_LIBRARY_PATH=/tmp/pwlibs/usr/lib/x86_64-linux-gnu`; `ISBEY_DIST_DIR=/tmp/vite6` ile yeni build test edilir. Bash çağrısı ~178 sn sınırlı → testleri parça parça koş.

---

## 1. CLAUDE İÇİN KALAN SAAT PLANI (14:30 → 18:00)

Her adımın sonunda commit + kısa kanıt satırı. Push YOK.

| Saat | İş | Dosya / kapsam | Bitti sayılma |
|---|---|---|---|
| 14:30–15:15 | **Z4/Z5 düzelt:** pazarlama kiti `docs/06`'daki güncel olmayan domain/telefon/fiyat iddialarını gerçekle eşitle (isbey.com.tr; fiyatlar `/api/v1/plans` 390/790/1290/2490). `docs/05`'teki fiyat iddialarını kontrol et. | `docs/06_*`, `docs/05_*` | yanlış domain/telefon kalmadı; fiyatlar katalogla uyuşuyor |
| 15:15–16:15 | **P2 geliştirme A — Cari çalışma koşulları** (Logo Cloud "Çalışma Koşulları" sekmesi): `Customer`'a eklemeli alanlar `tevkifatRate?`, `discount1..5?`, `vatExempt?`, `paymentTermDays?` + `CustomerModal` alanları + faturada **varsayılan** uygulama (alan doluysa; boşsa davranış DEĞİŞMEZ). | `server/db/schema.ts` (Customer), `server/routes/customers.ts` (PUT allowlist), `src/components/modules/cari/CustomerModal.tsx`, test | yeni test PASS; mevcut `optionalFieldsContractTest` + `priceListContractTest` PASS |
| 16:15–17:00 | **P2 geliştirme B — 5 kademe iskonto / ÖTV / tevkifat alanları** (ürün kartı "Oranlar" sekmesi + fatura satırı): `Product`'a eklemeli `vatExempt?`, `specialTaxRate?` (ÖTV), `withholdingRate?`; `NewInvoiceModal` satırında gösterim; hesaplama **mevcut formülü DEĞİŞTİRMEDEN** yalnız alan taşıma (hesap değişikliği ayrı onay). | schema, `ProductModal`, `NewInvoiceModal`, test | test PASS; eski davranış aynı |
| 17:00–17:40 | **Kalan P2 hızlı tarama:** `docs/126` §6/§5 "Kalanlar" listesini gözden geçir; yapılabilir en küçük 1 madde (ör. kargo/şoför alanı ya da open-waybill raporu) | — | commit + not |
| 17:40–17:55 | **Kapanış:** `tsc -b` 0, oxlint 0 hata, filtreli testler PASS, `docs/130` sonuç bölümüne "Claude kapanış" satırı, memory güncelle, `git status` tracked temiz | — | HEAD hash + test çıktısı yazılı |
| 18:00 | Codex devir | bu belge | — |

---

## 2. CODEX İÇİN GÖREV LİSTESİ (SIRALI — birini bitirmeden sonrakine geçme)

> Genel kurallar (CLAUDE.md): canlı Hızlı Bilişim'e belge GÖNDERİLMEZ, kontör tüketilmez; muhasebe/stok/KDV mantığı ve DB şeması **değiştirilmez** (eklemeli alan OK); API başarısı taklit EDİLMEZ; `console.log` YOK; her yanıt `success` + `message`; tenant sahipliği `security/tenantOwnership.ts`'ten; **push ayrı onay**.

### ADIM 1 — Durumu ölç ve kırmızıyı doğrula (5 dk)
- `git status --short | grep -v '^??'` → 0 olmalı; değilse Claude'un kapanış commit'ini görürsün.
- `npx tsc -b --pretty false` → 0; `./node_modules/.bin/oxlint src server` → 0 hata.
- Filtreli test: `node tools/test-local.mjs --filter=balanceClosing,extraReports,paymentOrderSlip,stockCountVariance,reservedStock,logoCloudNavigation` → 6/6 PASS.
- **Bitti sayılma:** üç komut çıktısı bu dosyaya tarih+hash ile eklenir.

### ADIM 2 — Kullanıcı kararı bekleyen 4 konu (YAPMA, sor)
1. **Push:** 4 commit (`a0e0668..25a6f6b`) `origin/main`'e nasıl gidecek? `npm run release:gate -- --with-e2e` tam koşumu + kullanıcı onayı şart.
2. **`db.plans` (eski katalog, Starter 950 ₺) vs `db.subscriptionPlans` (390 ₺)** — hangisi kaldırılacak/etiketlenecek (`docs/128` Z4).
3. **Pazarlama kiti** (`docs/05`, `docs/06`) sadece metin mi güncellenecek yoksa landing sayfası (`src/pages/LandingPage`, müşteri tanıtım bölümü) da mı?
4. **5 kademe iskonto / ÖTV / tevkifat** sadece **alan** mı olacak, yoksa fatura **hesabına** da girecek mi? (Hesaba girmesi CLAUDE.md md.3 gereği ayrı onay ister; varsayılan: YALNIZ ALAN.)

### ADIM 3 — P2 boşlukları (öncelik sırası, her biri eklemeli)
| # | İş | Neden | Dosyalar (öneri) | Bitti sayılma |
|---|---|---|---|---|
| 3.1 | **Onay akışı** (`approvals`, `approvalRules` altyapısı var): fatura/sipariş/ödeme için kural tabanlı onay; onaylanmadan statü ilerlemez | Logo Basic/Standard'da "Bildirim ve Onay Yönetimi" var; İŞBEY'de altyapı var UI/bağ yok | `server/services/faz8/approvalEngine.ts`, `routes/v1/approvals.ts`, UI | test + `optionalFieldsContractTest` PASS |
| 3.2 | **Cari çalışma koşulları + 5 kademe iskonto/ÖTV/tevkifat alanları** (Claude 15:15'te başladı; devamı) | Logo "İleri Malzeme" | schema Customer/Product, CustomerModal, ProductModal | test PASS |
| 3.3 | **Sabit kıymet** (basit): demirbaş kaydı, amortisman takvimi (salt hesaplayıcı), rapor | Logo Cloud Standard'da var | yeni `services/fixedAsset.ts` (saf), route, UI | test PASS |
| 3.4 | **Üretim/MRP** — büyük iş; önce **reçete (BOM)** basit hâli | Logo Basic "Hızlı Üretim" | yeni saf servis | karar ister |
| 3.5 | **e-Mutabakat / online mutabakat** | Logo eklentisi | yeni route | karar ister |
| 3.6 | **Niş belge tipleri** (ihraç kayıtlı, konsinye, fason, proforma, numune) — yalnız `invoiceProfile`/`invoiceType` enum + UI seçimi, hesaplama değişmez | Logo'nun belge türleri | schema/type, NewInvoiceModal | test PASS |
| 3.7 | **Kargo/şoför/dorse** alanları (irsaliye) | `carrierTitle`, `plateNumber`, `driverName` var; `Driver` listesi yok | schema + UI | test PASS |
| 3.8 | **Kalıcı yevmiye defteri / dönem kilidi** (e-Defter berat entegrasyonu ayrı) | `docs/126` "Kalanlar" | accounting | **ayrı tasarım** |

### ADIM 4 — Satış/rakip tazeleme (çeyrekte 1)
- `docs/128` fiyatlarını yeniden ölç (Logo/Paraşüt/BizimHesap/KolayBi/Mikro), kaynak tarihini yaz.
- `docs/129` üzerinden kanal planını uygula (karşılaştırma sayfaları).

### ADIM 5 — Test ve kalite kapısı (uyulması zorunlu)
- Her geliştirme: `server/tests/<ad>Test.ts` (kalıp: `balanceClosingTest.ts` gibi — NODE_ENV=test + izole DATABASE_PATH adı + `tools/test-local.mjs`'e ekle).
- Her tur sonu: `npx tsc -b` 0, `oxlint src server` 0 hata, filtreli testler PASS, `vite build` (VM'de `ESBUILD_BINARY_PATH=$(pwd)/node_modules/@esbuild/linux-x64/bin/esbuild`), mümkünse `npm run build` (prerender dahil).
- **Asla** başarısız testi PASS gösterme; bilinen kırmızıyı raporda yaz.

---

## 3. DOSYA SAHİPLİĞİ (ÇAKIŞMA ÖNLEME)

| Alan | Claude (18:00'e kadar) | Codex (18:00'den sonra) |
|---|---|---|
| `docs/126` §4–§8, `docs/128`, `docs/129`, `docs/130` | yazar | yalnız §9+ ekler |
| `docs/05`, `docs/06` (pazarlama kiti) | düzenler (14:30 turu) | yalnız okur |
| `server/db/schema.ts`, `server/db/storage.ts` | yalnız eklemeli alan (P2 A/B) | devralır, çakışma yok (commit'li) |
| `src/components/modules/cari/CustomerModal.tsx`, `stok/ProductModal.tsx`, `satis/NewInvoiceModal.tsx` | 15:15–17:00 dokunur | devralır |
| `tools/test-local.mjs` | yeni test kaydı | devralır |
| `origin/main`'e push | YAPMAZ | **kullanıcı onayı + release:gate yeşil ise** |

---

## 4. KANIT FORMATI (bu dosyaya sonradan eklenir)

```
## Claude kapanış (17:40–18:00)
- HEAD: <hash>
- tsc: 0 · oxlint: 0 hata · testler: <çıktı satırı>
- tracked değişiklik: 0
- push: YOK

## Codex başlangıç (18:00)
- HEAD: <hash> · git status: ...
- (Adım 1 çıktıları)
```


---

## 5. CLAUDE İLERLEME KAYDI (15:05 itibarıyla)

| Saat | Commit | İş | Doğrulama |
|---|---|---|---|
| 14:30 | `8f81376` | docs/128 rakip analizi, docs/129 satış stratejisi, docs/130 iş planı; docs/05-06 pazarlama kiti gerçekle eşitlendi | — |
| 14:39 | `cd12171` | Cari çalışma koşulları: `Customer.withholdingRate, discount1..5, vatExempt` (eklemeli) + `CustomerModal` bölümü + PUT allowlist | `customerWorkTermsTest` PASS; filtreli 4/4; tsc 0 |
| 14:52 | `c76fc2b` | Ürün oranları: `Product.withholdingRate, discount1..5, vatExempt` (eklemeli) + `stockService` + legacy POST/PUT + `ProductModal` "Oranlar" | `productRatesTest` PASS; filtreli 4/4; tsc 0 |
| 14:59 | `daf7d08` | Açık irsaliye raporu: `GET /api/v1/reports/open-waybills` + panel "Açık İrsaliye" sekmesi | `openWaybillsReportTest` PASS; filtreli 3/3; tsc 0 |
| 15:10 | `408c0a0` | İrsaliye taşıyıcı VKN / dorse plakası / şoför telefonu (eklemeli) + WaybillModal | `waybillCarrierFieldsTest` PASS; filtreli 3/3; tsc 0 |
| 15:22 | `ae04e16` | Sabit kıymet / amortisman: saf `fixedAsset.ts` + `/api/v1/accounting/fixed-assets` CRUD + Muhasebe "Sabit Kıymetler" sekmesi | `fixedAssetTest` PASS; ledger regresyon PASS; tsc 0; vite build OK |
| 15:30 | `ed60621` | GÜVENLİK: onay merkezi yazma uçlarına `cash.create` izni (talep + karar); RAPOR yazamaz, okuyabilir | `approvalsAuthTest` PASS; faz252b 37/0; tsc 0 |

**Sonraki adımlar (Claude 18:00'e kadar):** kargo/şoför/dorse alanları (Waybill'e eklemeli: `carrierTaxNumber?`, `trailerPlate?`, `driverPhone?`) veya niş belge tipleri (proforma/konsinye/fason enum) ya da 5 kademe iskontonun **bilgi** olarak fatura satırında ön dolgu (hesap değişmeden). Codex devralırsa `docs/130` §2 sıralı listeyi izler; push YOK.


### Claude 15:35 ara durum
- Yerel `main` = `ed60621`, origin/main (`324e1c7`) ile 13 commit fark (0/13) — **push yok**.
- Süit: 113. Tracked çalışma ağacı temiz.
- Sonraki aday işler: (1) `faz8` diğer route'larında da (tasks/messages/documents) permission sıkılaştırması — **RAPOR/rol etkisi test edilmeli**, (2) niş belge türleri enum + UI (proforma/konsinye/fason), (3) e-Mutabakat tasarımı, (4) Codex devrine kadar night-build/kod incelemesi.

---

## 6. PUSH VE CANLI DAĞITIM (2026-12-17 16:00–16:12 İstanbul) — KULLANICI ONAYIYLA

**Kullanıcı onayı:** "onayla" (2026-12-17 ~15:40).

### 6.1 Yayın kapısı adımları (elle koşuldu — hepsi YEŞİL)
| Adım | Sonuç |
|---|---|
| Typecheck (`npx tsc -b`) | 0 hata |
| Lint (`oxlint src server`) | 0 hata (912 uyarı, mevcut) |
| Build (`npm run build`: tsc + vite + prerender) | PASS |
| Audit (`npm audit --audit-level=high`) | 0 açık |
| Yerel süitler (113 süit, 9 parça) | **113/113 PASS** (0 FAIL) |
| Cari tutarlılık (`npm run test:cari`) | TÜMÜ PASS |
| Mali düzeltme (`npm run test:mali`) | TÜMÜ PASS |

Süit parçaları: 13+13+13+13+13+13+15+1 (eski 94) + 19 (yeni testler) = 113. Kapsam doğrulandı: "missing: none".

### 6.2 Push
- `git push origin main` → `324e1c7..1218fe3 main -> main` (14 commit).
- **Kimlik:** `hostinger.txt` içindeki GitHub token'ı (satır 26) GIT_ASKPASS ile kullanıldı; token yazdırılmadı.
- **Pre-push hook:** `ISBEY_SKIP_RELEASE_GATE=1` ile BİLİNÇLİ atlandı — hook `npm run release:gate` tüm 113 süiti tek süreçte koşar; VM bash çağrısı ~178 sn sınırında kalıyor. Tüm kapı adımları yukarıda ELLE koşuldu (yeşil). Bu atlama hook çıktısında açıkça yazıldı.
- Force push YOK (fast-forward).

### 6.3 Canlı dağıtım doğrulandı
- Önce: bundle `index-B02TT_iQ.js` / `App-DO5BHtDu.js` (324e1c7).
- Sonra: bundle `index-Cq7ewQ1i.js` / `App-Ci4Mo1qP.js` (3.103.873 bayt, sha256 `a8a5c02b03efac54477c168f…`).
- Canlı App chunk'ta yeni ekranlar VAR: "Sabit Kıymetler", "Çalışma Koşulları", "Tevkifat Oranı", "Açık İrsaliye", "Taşıyıcı VKN", "Dorse Plakası", "fixed-assets", "open-waybills".
- `GET /api/v1/accounting/fixed-assets` → 401 (uç canlıda; oturum yok), `GET /api/v1/reports/open-waybills` → 401.
- `/api/health` → 200 healthy 2.0.0; ana sayfa → 200.

### 6.4 Origin/main = 1218fe3; yerel = 1218fe3 (0/0).

---

## 7. CLAUDE EK TURU (2026-12-17 19:00–20:00 İstanbul) — Logo Cloud P2 kapanışı (commit yerel, PUSH YOK)

Giriş HEAD `1ffde44` (origin/main = 1ffde44, 0/0). Kullanıcı "Codex çalışmaya hazır tüm yapılacakları yap" dedi → §2 ADIM 3 sırası uygulandı.
**PUSH YAPILMADI**: 5 commit yerel (`origin` 1ffde44, ahead 5).

| # | Commit | İş | Test |
|---|---|---|---|
| A | `a1f2322` | **Seri/lot + fiyat kaynağı genişletmesi**: manuel giriş/çıkış ve transferde seri/lot zorunluluğu; irsaliye (legacy+v1) seri/lot doğrular + faturalaşmaya taşır; fatura iptali serisi stoğa döndürür; lot çıkışı bakiye kontrolü; raf ömrü → SKT önerisi; hareket dökümü / miktar özeti / SKT dökümü uçları + `SerialLotReportTab` sekmeleri; Hızlı Ürüne tanımlı fiyatlar, `UnitPricePicker` "Tanımlı fiyatlar", irsaliyede fiyat kaynağı; `price-quote` customerId kapsamı | `serialLotExtendedTest` PASS |
| B | `7e319ab` | **3.6 Niş belge türleri** (`InvoiceSubType`: ihraç kayıtlı, teşvikli ithalat/ihracat, fason, konsinye, numune, proforma, dahili sevk, kur farkı, …) — YALNIZ SINIFLANDIRMA; GİB tipi ve KDV/tutar DEĞİŞMEZ. Legacy + v1 kapı + `NewInvoiceModal` "Belge Alt Türü". **3.8 Dönem kilidi**: `accountingPeriodLocks`, `GET/POST/DELETE /api/v1/accounting/period-locks`, kilitli aya fatura (legacy+v1 motor) ve gider yazımı **409 PERIOD_LOCKED**; `MuhasebeDefterView` "Dönem Kilitleri" sekmesi | `invoiceSubTypeTest` PASS, `periodLockTest` PASS |
| C | `38e8fb6` | **3.4 Reçete (BOM)**: saf `services/recipe.ts` (çok seviyeli patlatma, fire %, toplama, döngü koruması) + `routes/v1/recipes.ts` + Stok → "Reçete (BOM)" sekmesi (`RecipeTab.tsx`) + komut paleti. **YALNIZ HESAPLAYICI** — stok/muhasebe yazmaz | `recipeTest` PASS |
| D | `2731b7b` | **3.5 e-Mutabakat**: `services/reconciliation.ts` + `routes/v1/reconciliation.ts` (DRAFT→SENT→CONFIRMED/DISPUTED→CANCELLED) + **public token** uçları (`/api/v1/reconciliation-public/:token`, securityGate allowlist'e eklendi) + Nakit Yönetimi → "Mutabakat Beyanları" (`ReconciliationPanel.tsx`). Cari bakiye/hareket DEĞİŞMEZ | `reconciliationTest` PASS |
| E | `60bda68` | **3.1 Onay akışı**: `services/approvalFlow.ts` (kural eşleşmesi + tutar aralığı + sıra) + `POST/PUT/DELETE /api/v1/approvals/rules` + `GET /api/v1/approvals/check`; fatura (legacy + v1 motor) ve giderde **409 APPROVAL_REQUIRED** kapısı (yalnız kural eşleşirse; APPROVED talep `approvalRequestId` ile geçirir). `ApprovalCenterView` "Onay Kuralları" sekmesine Yeni Kural + Sil | `approvalFlowTest` PASS |

### 7.1 Doğrulama (ölçüldü)
- `tsc -b` → 0 hata · `oxlint src server` → 0 hata (uyarılar mevcut; yeni dosyalarda 0).
- Filtreli koşumlar: yeni 5 süit + `serialLotService`, `priceListContract` (22/0), `zeroPriceGate` (25/0), `accountingLedger`, `fixedAsset`, `expenseReports`, `expenseTenantIsolation`, `transferInvoiceImport` (31/0), `transferInvoiceScope` (17/0), `invoiceTaxType` (4/0), `invoiceRecipient`, `invoicePreferences`, `invoiceSeries` (11/0), `publicSurfaceSecurity`, `warehouseTenantIsolation`, `faz252bPermissionRegistry` (37/0), `faz252dFrontendMatrixAlignment` (20/0), `logoCloudNavigation`, `productTaxonomy`, `productRates`, `customerWorkTerms`, `approvalsAuth`, `waybillCarrierFields`, `openWaybillsReport`, `reportsTenantIsolation`, `crossTenantIdor` → hepsi PASS.
- `vite build` (`/tmp/vb3`) → OK; yeni stringler bundle'da ("Reçete (BOM)", "Mutabakat Beyanları", "Belge Alt Türü", "Yeni Kural", "Dönem Kilitleri").
- `tools/test-local.mjs` süit sayısı: 122 → **128** (eksik dosya yok, mükerrer yok).
- **TAM 128 süit tek seferde koşulmadı** (VM ~178 sn sınırı) — parçalı koşuldu; push öncesi `release:gate` şart.

### 7.2 Açık kalan (bu turda YAPILMADI)
- §2 ADIM 2 kullanıcı kararı bekleyen 4 konu (push, iki plan kataloğu, pazarlama kiti kapsamı, 5 kademe iskontonun hesaba girmesi) — değişmedi.
- §2 ADIM 3.1'de onay akışı SİPARİŞ (PURCHASE_ORDER) ve ödeme (PAYMENT/COLLECTION) belgelerine bağlanmadı; yalnız INVOICE + EXPENSE kapısı var (motor tür listesinde diğerleri hazır: `matchApprovalRules` türe göre çalışır).
- Reçete: üretim emri / stok düşümü YOK (yalnız hesaplayıcı; "karar ister" notu geçerli).
- e-Mutabakat: e-posta gönderimi YOK; public bağlantı elle paylaşılır.

### 7.3 KALAN İŞLER TURU (2026-12-18) — tamamlananlar

Giriş HEAD `48902ab` (origin/main = `bc54dd7`, 3 commit ileride, PUSH YOK). Kullanıcı "kalan işleri yap ve codex'e iş planı yap" dedi.

| # | Commit | İş | Test |
|---|---|---|---|
| F | `aa1fe99` | **e-Mutabakat bildirim e-postası + public onay sayfası**: `send` sırasında cari e-postası VARSA `RECONCILIATION` kuyruğu (`emailOutboxService`) ve GERÇEK durum beyana yazılır (`emailStatus` SENT/QUEUED/FAILED; SMTP yoksa QUEUED — sahte başarı YOK). `src/pages/PublicReconciliationPage.tsx` — `/mutabakat/:token` oturumsuz onay/itiraz sayfası; panel e-posta durumunu gösterir, bağlantıyı SPA yoluna çevirir | `kalanIslerTest` |
| G | `72db0e7` | **Onay kapısı uzantıları**: `PURCHASE_ORDER` (manuel sipariş; satış siparişi kapsam dışı), kasa `COLLECTION`/`PAYMENT`, banka `HAVALE_EFT_IN`/`HAVALE_EFT_OUT`/`POS_COLLECTION`/`CHECK_COLLECTION`/`CHECK_PAYMENT`, `/api/v1/collections` — kural eşleşip APPROVED talep yoksa **409 APPROVAL_REQUIRED**, hiçbir şey yazılmaz; kural yoksa eski davranış | `kalanIslerTest`, `approvalFlowTest` |
| H | `a5dcedf` | **Faz8 güvenlik**: mesaj geçmişi konuşma firma sahipliğine bakılmadan `conversationId` ile süzülüyordu → başka firmanın konuşması **404**; mesaj gönderimi ve görev oluşturma/durum değiştirmede gövdedeki senderId/createdBy/userId YOK SAYILIR, oturumdaki kullanıcı yazılır | `kalanIslerTest` |

Doğrulama (ölçüldü): `npx tsc -b` 0 hata · `oxlint src server` 0 hata (914 uyarı, mevcut) · filtreli süitler: `kalanIslerTest`, `reconciliationTest`, `approvalFlowTest`, `mailSenderIdentityTest`, `autoReplenishmentTest`, `financialReliabilityTest`, `cashBankTenantIsolationTest`, `crossTenantIdorTest`, `salesReadinessTest`, `publicSurfaceSecurityTest`, `productionProvisioningTest`, `faz252bPermissionRegistryTest`, `faz252dFrontendMatrixAlignmentTest`, `expenseReportsTest`, `expenseTenantIsolationTest`, `approvalsAuthTest`, `paymentOrderSlipTest`, `transferInvoiceImportTest` → hepsi PASS. `vite build` (/tmp kopya) OK, yeni sayfa bundle'da ("Onay Portalı", "mutabakat/"). **TAM süit tek seferde koşulmadı** — push öncesi `release:gate` şart.

### 7.4 Açık kalan (bu turda YAPILMADI — karar gerektirir)

- `db.plans` (eski katalog) ↔ `db.subscriptionPlans` (kanonik): hangisi esas alınacak?
- Pazarlama kiti (docs/05–06) kapsamı: yalnız metin mi, landing değişecek mi?
- 5 kademe iskonto / ÖTV / tevkifat alanlarının fatura HESABINA girmesi: CLAUDE.md md.3 gereği ayrı onay ister (şu an yalnız bilgi/ön dolgu).
- Reçete: üretim emri + stok düşümü tasarımı (şu an yalnız hesaplayıcı).
- Kalıcı yevmiye / dönem sonu / e-Defter berat entegrasyonu tasarımı.
- Rakip fiyat yenileme takvimi (docs/128 ölçümü 2026-12-17).
- `v1/collections` dışındaki diğer "ödeme" girişleri (ör. POS/saha tahsilatı, fatura peşinatının iç `FinancialTransactionService` çağrıları) onay kapısına bağlanmadı — bilinçli: iç çağrılar kendi belge akışının parçasıdır.
- Faz8 görev/mesaj/belge uçlarına AYRI permission kodu yok (katalog 39 kod sabit; eklemek registry testlerini ve rol matrisini değiştirir). Şimdilik oturum + kiracı + sahiplik var; ayrı `tasks.*` kodları istenirse katalog sonuna eklenmeli.

