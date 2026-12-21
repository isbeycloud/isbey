# İŞBEY CLOUD — CODEX İŞ PLANI (2026-12-20)

> **Durum:** Yerel `main` = `39ae0ad` · `origin/main` = `a498d55` → **3 commit ileride, PUSH YOK.**
> **Kaynak:** docs/132 (önceki Codex planı) + docs/130 §7.4 + bu turun (2026-12-20) kapanışı.
> **İlke:** "Önce incele → planla → uygula → test et → raporla". Başarısız testi PASS gösterme.
> CLAUDE.md md.1 (Hızlı Bilişim canlı kapalı), md.2 (RBAC/tenant), md.3 (muhasebe mantığı dokunulmaz) aynen geçerli.

---

## 0. BAŞLANGIÇTA ÖLÇ (atlamak YOK)

```bash
git rev-parse --short HEAD           # 39ae0ad beklenir
git rev-parse --short origin/main    # a498d55 beklenir
git status --porcelain               # tracked değişiklik = 0 beklenir
git log --oneline origin/main..HEAD  # 0b3cfb1, d8a1ef4, 39ae0ad
```

- Sayı farklıysa **DUR ve haber ver**.
- İzlenmeyen dosyalar (docs/119–126 kopyaları, `.hazir.tek`, `ovl*.mjs`, `pw-local.config.ts`, `tools/dogrulama-117/`) **commit'e GİRMEZ**.
- `.git/index.lock` / `.git/HEAD.lock` sıkışırsa `rm` EPERM verir → `mv .git/index.lock .git/index.lock.eski-N` (git süreci yokken).
- **Süit sayısı: 133** (130 `.ts` + 3 `.mjs`). Bu turda eklenenler: `customerPriceCurrencyTest.ts`, `productBrandsNoTaxRequirementTest.ts`, `fieldCollectionApprovalGateTest.ts`.
- **Bu VM'de** `tools/test-local.mjs` tek seferde zaman aşımına takılabilir → `--filter=` ile parçalı koş; Windows'ta `npm run release:gate` tek seferde koşar. **TAM 133 süit tek seferde EN SON NE ZAMAN KOŞULDU?** Son yayında 131/131 geçti (a498d55). Bu turdan sonra tam koşum YAPILMADI — push öncesi şart.

---

## 1. PUSH EDİLMEMİŞ 3 COMMIT (origin/main..HEAD)

| # | Hash | Konu | Durum |
|---|---|---|---|
| 1 | `0b3cfb1` | docs(134): cari fiyat/kur yayın kaydı (`a498d55`) | doküman |
| 2 | `d8a1ef4` | feat(stok): Markalar ve Kategoriler ayrı sekmeler; **TC/VKN zorunluluğu kalktı** | testli |
| 3 | `39ae0ad` | feat(approvals): saha tahsilatında kural tabanlı onay kapısı (docs/132 §3 İş B) | testli |

Bu turda ölçülen (commit'li): `tsc -b` 0 hata · `oxlint src server` 0 hata (909 uyarı, mevcut) · filtreli süitler PASS: `customerPriceCurrencyTest`, `productBrandsNoTaxRequirementTest`, `productTaxonomyTest`, `logoCloudNavigationTest`, `invoiceRecipientContractTest`, `approvalFlowTest`, `kalanIslerTest`, `operationLedgerRegressionTest`, `fieldCollectionApprovalGateTest`, `productionTenantTest`, `salesReadinessTest`, `invoiceSubTypeTest`, `periodLockTest`, `customerWorkTermsTest` · `vite build` OK (bundle'da "Markalar", "Kategoriler", "Virman Yap").

**CANLI ETKİ NOTU (bu sürüm için):**
- **TC/VKN artık zorunlu değil** (kullanıcı kararı): VKN'siz cariyle satış faturası (legacy + v1) kaydedilir; VKN yoksa mükellefiyet sorgusu ATLANIR (profil istekteki gibi kalır). VKN varsa sorgu/doğrulama aynen sürer. Firma oluşturma (yönetim + bayi) ve firma ayarları VKN'siz kaydedilir. **Dikkat:** VKN'siz kesilen e-Fatura/e-Arşiv'de GİB tarafı sorun çıkarabilir — gönderim akışı kendi doğrulamasını yapar; bu değişiklik yalnız KAYIT kapısını açar.
- **Stok kataloğunda iki ayrı sekme:** "Kategoriler" (eski "Kategori / Grup") ve "Markalar" (yeni). Markalar ürünlerin `brand` alanından TÜRETİLİR (ayrı koleksiyon yok); yeni uçlar `GET/PUT /api/v1/product-brands` (yeniden adlandırma yalnız `brand` değiştirir, tenant izole).
- **Saha tahsilatı onay kapısı:** `COLLECTION` onay kuralı eşleşiyorsa sabit `100.000 TL` eşiği devre dışı kalır → tahsilat `PENDING_APPROVAL` olarak kaydedilir, kasa/cariye YAZILMAZ; `/:id/approve` sonrası `CONFIRMED` + yazılır. Kural yoksa eski davranış birebir (<100k otomatik). **Yanlış kural sahada tahsilatı onay beklemeye alır.**

---

## 2. KARAR BEKLEYEN KONULAR (uygulamadan önce kullanıcıdan yazılı onay AL)

| # | Konu | Seçenekler | Neden karar ister |
|---|---|---|---|
| D1 | **Plan kataloğu** | (a) `db.plans` eski (b) `db.subscriptionPlans` kanonik (c) eşitle | Faturalandırma/yetki çelişkisi |
| D2 | **Pazarlama kiti kapsamı** | (a) yalnız docs/05–06 metin (b) landing da değişsin | SEO/ürün metni |
| D3 | **5 kademe iskonto / ÖTV / tevkifat → fatura HESABI** | (a) yalnız bilgi/ön dolgu (mevcut) (b) hesaba girsin | CLAUDE.md md.3: KDV/tutar formülü değişir; ayrı onay + mali testler |
| D4 | **Reçete – üretim emri + stok düşümü** | (a) yalnız hesaplayıcı (mevcut) (b) üretim emri (hammadde çıkışı + mamul girişi + fire) | Stok/maliyet/DB şemasına yazar |
| D5 | **Kalıcı yevmiye / dönem sonu / e-Defter berat** | tasarım + onay | Muhasebe defteri mantığı |
| D6 | **Rakip fiyat yenileme takvimi** | 3 ay / 6 ay / olay bazlı | docs/128 ölçümü 2026-12-17 |

Karar yoksa **KOD YAZMA**; yalnız ölçüm/karşılaştırma notu çıkar.

---

## 3. SIRALI İŞ LİSTESİ

### İş A — faz8 uçlarına AYRI izin kodları (KARAR GEREKİR — uygulanmadı)
`/api/v1/tasks`, `/api/v1/messages`, `/api/v1/documents` bugün yalnız oturum + kiracı + sahiplik kullanıyor; ayrı permission kodu YOK.

**Neden bekliyor:** `permissions.ts` kataloğuna `tasks.*`, `messages.*`, `documents.*` eklemek `faz252bPermissionRegistryTest.mjs`'in SABİT referanslarını kırar:
- accountant: onaylı 20 izin + YALNIZ `einvoice.view`, `waybills.approve` (fazlalık listesi sabit)
- employee: **11 izin (sabit)** · viewer: **9 izin (sabit)**
- company_admin = tüm izinler − `tenants.manage` · platform_admin = tüm izinler

**Codex'in yapacağı (kullanıcı onayıyla):**
1. Kullanıcıya sor: *hangi role hangi izinler?* (öneri: `tasks.view/create`, `messages.view/send`, `documents.view/share`; MUHASEBE'ye hepsi, SATIS/KASA'ya tasks+messages, viewer'a yalnız `*.view`).
2. `server/security/permissions.ts`: kodları **KATALOĞUN SONUNA** ekle (ilk 37 sıra korunur — `perm-1..perm-37` kaymaz). `PERMISSIONS` objesine de ekle.
3. `server/security/roles.ts`: `ROLE_PERMISSIONS` satırlarını güncelle.
4. `server/tests/faz252bPermissionRegistryTest.mjs`: employee/viewer sayı sabitlerini ve accountant fazlalık listesini YENİ karara göre güncelle (kullanıcı onayıyla).
5. Router'lara `requirePermission(PERMISSIONS.X)` ekle (`tasks.ts`, `messages.ts`, `documents.ts`).
6. `faz252bPermissionRegistryTest.mjs` + `faz252dFrontendMatrixAlignmentTest.mjs` + `kalanIslerTest.ts` koş.

**Alternatif (izin eklemeden):** yalnız `src/utils/modulePermissions.ts` görünürlük satırlarını daralt — backend açık kalır → **"sidebar gizlemek güvenlik değildir"**, önerilmez.

### İş B — ✅ TAMAMLANDI (39ae0ad)
Saha tahsilatı (`FieldCollectionService.createCollection`) artık `COLLECTION` onay kuralına bakar; kural eşleşirse sabit 100k eşiği devre dışı. Test: `fieldCollectionApprovalGateTest.ts`.

### İş C — e-Mutabakat e-posta kuyruğu canlı davranış kontrolü (gerçek gönderim YOK)
- `kalanIslerTest.ts` SMTP kancasıyla ölçtü. Canlıda gerçek alıcıya gönderim YAPMADAN teyit: test firmasında iç adrese `emailOutbox` durumları (SENT/QUEUED) panelde görünüyor mu — kullanıcı onayı gerektirir.
- **Yapma:** canlı müşteri adresine test e-postası; Hızlı Bilişim'e belge.

### İş D — docs/128 rakip fiyat yenilemesi (D6 kararı verilirse)
Ölçüm tarihi 2026-12-17; 3 ayda bir yenileme istenirse **2027-03-17** civarı yenile (Logo help sayfaları Angular SPA → WebSearch snippet; bellek `logo-cloud-referans`).

### İş E — YAYIN (push) KAPISI — 3 commit için
1. §0'ı tekrar ölç; fark varsa DUR.
2. `npm run release:gate` (Windows) ya da 8 adımı ayrı koş (VM). **133/133 süit** hedef; herhangi bir kırmızı = DUR.
   - Adımlar: typecheck, lint, production build, security-audit, yerel süitler, test:cari, test:mali, (ops.) E2E.
3. docs/131 §3 canlı DB yedeği + SHA256.
4. Kullanıcıdan yazılı **"push onayla"**.
5. `git push origin main` (fast-forward; force YASAK).
6. docs/131 §5 doğrulama + kanıtı bu dosyaya §6'ya ekle (docs/133–134 deseni).
7. Canlı Hızlı Bilişim'e belge GÖNDERME, kontör HARCAMA.

### İş F — Doğrulanacak canlı noktalar (yayından sonra)
- `/api/v1/product-brands` oturumsuz → 401.
- `/api/exchange-rates/daily?currency=USD` oturumsuz → 401.
- `/api/health` → 200.
- Yeni bundle adı (önce `index-BACijThs.js` / `App-f9l3R5Pb.js` idi; değişmeli).

---

## 4. DOKUNULMAZ ALANLAR (CLAUDE.md md.3)

- `server/services/accounting*`, `stockService` muhasebe/stok/KDV formülleri, `periodLock`, `invoiceSubType`, dönem sonu bilanço değişmezi (Aktif = Pasif + Öz Kaynak, Fark = 0,00 TL).
- Hızlı Bilişim canlı mod (`HIZLI_BILISIM_ALLOW_PROD` / production URL) — tüm QA PASS + ayrı onay olmadan AÇILMAZ.
- Credential'lar yalnız `.env`; kaynak koda yazılmaz. `.env` commit edilmez.
- `requireAuth` içinde "token yoksa ilk kullanıcı" fallback yok/yasak.
- **Kur/fiyat:** kur UYDURULMAZ (sağlayıcı yanıt vermezse hata). `price-quote` dövizli fiyatı günlük TCMB kuruyla çevirir.

---

## 5. TEST KALIBI (yeni test yazarken)

- Konum: `server/tests/<ad>Test.ts`; `NODE_ENV=test` + izole `DATABASE_PATH` adı; `tools/test-local.mjs` listesine ekle (süit sayısı 133 → **duplikasyon yok**, her yeni test sayıyı bir artırır).
- Ağa ÇIKMA: HTTP testleri `express` + `app.listen(0)`; SMTP için `mailService.__setTestSendMail` (yalnız test); TCMB için `HizliConnectService.tcmbKurGetirGuvenli` taklidi + `resetExchangeRateCache()`.
- Yeni alanlar **eklemeli/opsiyonel** olmalı; eski DB migration gerektirmemeli. `|| []` deseni.
- Her testin başına "Ölçülen değişmezler" bölümü (mevcut stil).
- Koşum: `node tools/test-local.mjs --filter=<ad>` ya da `npx tsc -b && npx oxlint src server`.

---

## 6. KANIT FORMATI (bu dosyaya eklenir)

```
## Codex uygulama — <tarih>
- Giriş HEAD: <hash> · origin/main: <hash>
- İş: <A/B/C/E>
- Commit'ler: <hash> <konu>
- Doğrulama: tsc 0 · oxlint 0 hata · süit <N>/133 · build OK
- Push: YOK / <hash> (kullanıcı onayı: <mesaj>)
- Canlı: /api/health <sonuç> · bundle <önce> → <sonra>
```

---

## 7. BİLİNEN AÇIK KAYITLAR (bilinçli yapılmadı)

- D1–D6 karar bekliyor.
- İş A (faz8 izin kodları) — rol matrisi kararı gerektirir (§3 İş A).
- `v1/collections` dışındaki diğer ödeme yolları: fatura peşinatı iç çağrıları (belge akışının parçası — kapsam dışı bırakıldı), ödeme linki (uçlar unavailable 503), POS `/charge` (503 — cihaz adaptörü yok).
- Reçete üretim emri/stok düşümü YOK (yalnız hesaplayıcı).
- e-Mutabakat e-postası kuyruğa girer; gerçek teslim canlıda ölçülmedi.
- Gerçek TCMB kuru canlıda ayrıca denenmedi (izole testlerle doğrulandı).
- Bu turda tam 133 süitlik koşum YAPILMADI; filtreli süitler + build geçti. Push öncesi `release:gate` şart.

## 20 Aralık 2026 yerel derleme kaydı

- Giriş sürümü `cfe7810`, `origin/main` `a498d55`. Yerel dal dört commit ilerideydi.
- `npm run build` başarıyla tamamlandı. Vite, bazı JavaScript paketlerinin 1.500 kB üzerinde olduğunu bildirdi.
- Tam yayın kontrolü ve canlı dağıtım bu turda tamamlanmadı. Yedek alınmadı ve Git gönderimi yapılmadı.

## Yayın kapısı adımları — 20 Aralık 2026 (VM)

Kullanıcı derlemeyi tamamladı; "güvenlik denetimleri yürütülemedi" notu üzerine kalan adımlar bu oturumda koşuldu.

| # | Adım | Sonuç |
|---|---|---|
| 1 | Typecheck (`npx tsc -b`) | 0 hata |
| 2 | Lint (`npx oxlint src server`) | 0 hata (909 uyarı, mevcut) |
| 3 | Production build (`npm run build`) | Kullanıcı tarafından tamamlandı; çıktı `dist/`te, `index-DpC4U8S5.js` / `App-DpVzbGza.js`; yalnız büyük paket uyarısı |
| 4 | Dependency audit (`npm audit --audit-level=high`) | 0 bulgu |
| 5 | Yerel süitler (`tools/test-local.mjs`, 133 süit) | **133/133 PASS** (14 parçada; VM ~120 sn sınırı) |
| 6 | Cari tutarlılık (`npm run test:cari`) | TÜMÜ PASS |
| 7 | Mali düzeltme (`npm run test:mali`) | TÜMÜ PASS |
| 8 | Playwright E2E (`--with-e2e`) | Bu VM'de koşulmadı (tarayıcı kısıtı — docs/131 §2) |

**Süit parçaları:** sırayla 10×13 + 3 = 133; eksik 0, mükerrer 0. Bu turda 133 süitin tamamı TEK koşumda değil, parçalı koşuldu; her süit tam bir kez geçti.

**Durum:** Push YAPILMADI; canlı sürüm değişmedi (`origin/main` = `a498d55`). `main` yerelde 4 commit ileride (`0b3cfb1`, `d8a1ef4`, `39ae0ad`, `cfe7810` + bu kayıt commit'i). Sonraki adım: kullanıcı onayı → canlı DB yedeği (docs/131 §3) → `git push origin main`.

## İçe aktarma ekranları: Manuel Toplu / Otomatik Toplu seçenekleri — 20 Aralık 2026

Kullanıcı isteği: "hizli bilisim de giden ve gelen faturalari iceri aktarma ekranlarini duzenle otomatik bir ve monuel toplu gibi secenekler olsun".

Yapılanlar (`src/components/modules/edonusum/ElectronicDocumentRegistryView.tsx`, `src/components/modules/ai/OperationsAssistant.tsx`):
- **Toplu Fatura Aktarımı** sekmesi: "Belge listesi / Aktarım planı" adları **Manuel Toplu Aktarım / Otomatik Toplu Aktarım** olarak netleştirildi; yanına kısa açıklama eklendi.
- **Toplu İrsaliye Aktarımı** ekranına Manuel/Otomatik seçenek düğmeleri eklendi (`autoSelect`).
- **Gelen/Giden e-Fatura İçe Aktar modalına** (Alışlar/Satışlar ekranlarından açılan) Manuel/Otomatik seçenek düğmeleri eklendi.
- **Otomatik Toplu Aktarım** modu: filtreye uyan tüm sayfalardaki aktarıma hazır belgeler kendiliğinden seçilir (en fazla `TRANSFER_SELECTION_LIMIT`); filtre/arama/liste değişince yeniden uygulanır. İnceleme gerektirenler (`review`) hariç tutulur, `transferStatus` ön yüzeyiyle tutarlıdır.
- **Manuel mod**: seçim sayfa/filtre değişse de korunur; bitişik "Otomatik: Tüm uygun..." düğmesi filtreye uyan tüm hazırları tek tıkla seçer.
- Operasyon Asistanı gömülü aktarım başlığı **"Otomatik Toplu Fatura Aktarımı"** olarak güncellendi; liste yüklenince hazır belgeler kendiliğinden seçilir.
- E2E etiketleri `tests/33-electronic-workflows.spec.ts` içinde güncellendi (`Aktarım planı` → `Otomatik Toplu Aktarım`).

**Doğrulama:** `npx tsc -b` 0 hata · `npx oxlint src server` 0 hata (909 mevcut uyarı) · izole `/tmp` Vite production build başarılı (yalnız büyük paket uyarısı) · `git diff --check` temiz · Playwright bu VM'de koşulmadı (tarayıcı kısıtı). Push YAPILMADI.

## 6. Canlı yayın doğrulaması — 21 Aralık 2026

Kullanıcının onayıyla main dalı a498d55 sürümünden [f1437f7](https://github.com/isbeycloud/isbey/commit/f1437f7a171c8c3ac1e8871f26ba17c61e753131) sürümüne ilerledi. Altı commit yayımlandı. Manuel ve otomatik toplu aktarım bu sürüme dahil edildi.

Yedi yayın adımı hem gönderim öncesinde hem Git gönderiminde geçti. İki koşumda da 133/133 yerel süit geçti. Bağımlılık denetiminde bulgu yoktu. Chromium üzerinde üç fatura senaryosu geçti. Tam Playwright paketi çalıştırılmadı.

Sunucunun özel yedek dizininde database.prod.json.bak-20261221-154819Z oluşturuldu. JSON okundu. Python ve sha256sum ile kaynak ve yedek aynı SHA256 değerini verdi. Veri sunucuda kaldı.

a49d36ae6e87494ab0232fc2ac1eb41f1e92ca30c20d641962e8b1d044941bfc

| Paket | SHA256 |
|---|---|
| Önce index-BACijThs.js (134 kaydı) | afb3bdd91a92da8ba2a87bf9aaa87bb222c591d976fbec3cac256363d7918d5a |
| Önce App-f9l3R5Pb.js | 0aad2260ae61dec94a920e3f36f3854bf5fa7fa97ff39d9a37e9f420ea56e247 |
| Sonra index-DkNKauhM.js | 43664808643c8d319f269df2070d3b83a2b8bf4b9a0509113d17ab4f3db66eac |
| Sonra App-7qo1Ogho.js | eee501a5d70ba24201eb2ed58993a4683b65362aaff7a24277325354b165b90d |

bey360.com üzerinde iki paket yerel derlemeyle ve yedi sunucu dosyası Git ile eşleşti. /api/health 200 healthy (2.0.0), oturumsuz /api/v1/product-brands ve /api/exchange-rates/daily?currency=USD 401 döndürdü. Canlıda belge aktarılmadı.

## Kalite turu — çalışmayan / görsel bozukluk taraması (21 Aralık 2026)

Kullanıcı isteği: "bir numara olana kadar devam, çalışmayan bir yer kalmasın, simetrisi bozuk alan, görsel bozuklukları bul düzelt, pro bir ürün olması için uğraş".

Yapılan denetim: `src/services/api.ts` çağrıları ↔ `server/index.ts` mount'ları (747 sunucu rotası), rota sırası gölgeleme taraması, izin kodu kaydı, modulePermissions, `serviceAllowsPath` izin matrisi, eksik CSS sınıfları, mojibake/encoding taraması, kırık form/button taraması.

### Bulunan ve düzeltilen gerçek hatalar

1. **`766310f` — Sayım Farkı rotası hiç mount edilmemişti.** `v1StockCountsRouter` `server/index.ts` içine import edilmiş ama `app.use('/api/v1/stock-counts', …)` satırı yoktu → Stok → "Sayım Farkı" sekmesi ve sayım raporu canlıda 404 dönüyordu (test kendi app'ine mount ettiği için yakalanmamıştı). Mount eklendi.
2. **`766310f` — `GET /products/:id` statik rotaları gölgeliyordu.** `v1ProductsRouter` içinde `GET /:id` satır 264'te, `/categories`, `/units`, `/warehouses` ise 415–437'de tanımlıydı. Express sırayla eşlediği için `/api/v1/products/warehouses`, `/categories`, `/units` ve `GET /api/v1/warehouses` alias'ı `:id` sanılıp 404 "Ürün bulunamadı" dönüyordu. Probe ile doğrulandı; `GET /:id` dosyanın sonuna taşındı. `warehouseTenantIsolationTest`, `productTaxonomyTest`, `productBrandsNoTaxRequirementTest`, `stockCountVarianceSlipTest` PASS.
3. **`766310f` — `HizliIntegrationManagementTab.tsx` tamamen mojibake idi** (69 bozuk dizi: "Ä°ÅŸlemler", "YÃ¼kleniyor..."). UTF-8→CP1252→UTF-8 çift kodlama; kayıpsız geri çevrildi (0 eşlenemeyen karakter).
4. **`19066c6` — Paket kısıtlı firmada yeni ekran uçları 403 `SERVICE_ACCESS_DENIED` alıyordu.** `src/data/serviceAccess.ts` `serviceAllowsPath` deny-by-default (`!!menu`) çalışır; yeni kaynaklar listede yoktu. Etkilenenler: `recipes`, `reconciliation`, `product-brands`, `exchange-rates`, `price-lists`, `variant-options`, `product-images`, `draft-pdfs`, `user-scopes` (menü seçmiş her firmada). Stok→Markalar/Reçeteler, Finans→Mutabakat Beyanları, fatura/ürün döviz kuru çevirisi, fiyat listesi seçimi kırıktı. Kaynak→menü eşlemesi eklendi (çok menülü olanlar `multi`); menüsü kapalı kaynaklar REDDEDİLMEYE devam eder. `packageNavigationTest`'e regresyon testleri eklendi.
5. **`5bb5b51` — Tailwind sınıfları projede tanımsızdı.** `HizliInvoiceCreateModal` (208 sınıf), `EDonusumMerkeziView` (166), `DealerNewCompanyModal` (79), `DealerCreditModal` (40), `DealerTransferModal` (37) Tailwind sınıfları kullanıyor; projede Tailwind kurulu değil → modal `fixed inset-0` kaplama olmuyor, renkler/boşluklar/kartlar görünmüyordu. `index.css`'e bu ekranların kullandığı sınıflar için Tailwind uyumlu katman eklendi (mevcut `text-sm/text-xs/flex/font-bold` vb. uygulama sınıflarına dokunulmadı).
6. **`58cbfae` — `form-control`, `data-table`, `alert-*`, `spin`, `card`, `kpi-sub`, `view-container`, `modal-content`, `erp-*`, `erp-skeleton-wave` keyframes** hiçbir CSS'te tanımlı değildi: 52 kullanım `form-control`, 18 `data-table`, 13 `spin`, 9 `alert`. Token tabanlı karşılıklar eklendi.

**Doğrulama:** `npx tsc -b` 0 hata · `oxlint` 0 hata · izole `/tmp` Vite build başarılı · `packageNavigationTest` (+yeni testler), `warehouseTenantIsolationTest`, `stockCountVarianceSlipTest`, `productTaxonomyTest`, `productBrandsNoTaxRequirementTest`, `companyCardsTest`, `debtTrackingTest`, `fiscalDevicesTest` PASS.

**Durum:** 5 yeni yerel commit (origin/main'a göre 5 ileride: `73a2a63`, `766310f`, `19066c6`, `5bb5b51`, `58cbfae`), PUSH YOK — canlı `f1437f7`'de kaldı.

## Teklif şablonları + proforma + cariye özel şablon (21 Aralık 2026)

Kullanıcı isteği: "teklif ekranında hazır şablonlar olsun tasarımları müşteri seçsin" · "kendi extra fatura şablonlarını da aynı şekilde tara proforma formatı hazırlama".

Yapılanlar (`4d4c82e`):
- **`src/components/templates/QuoteTemplates.tsx` (yeni):** 5 hazır teklif düzeni — `classic` (Klasik), `modern` (Modern), `corporate` (Kurumsal), `compact` (Kompakt/E-Ticaret), `professional` (Profesyonel/Resmi Evrak) — + `ProformaTemplate` ("PROFORMA FATURA — MALİ DEĞERİ YOKTUR · GİB BELGESİ DEĞİLDİR · MUHASEBELEŞMEZ" bantlı). KDV dağılımı kalemlerden hesaplanır (`vatBreakdown`); sabit %20 tablo yok.
- **`DocumentTemplateEngine`:** QUOTE/PROFORMA dalı bu şablonlara bağlandı (`quoteTemplate` > `settings.invoiceTemplate`). Yeni `PROFORMA` baskı tipi (`AppContext` + `PrintModal`).
- **Cariye özel teklif şablonu:** `Customer.quoteTemplate` (opsiyonel) — schema + client tip + legacy & v1 `POST/PUT /customers` doğrulaması (`normalizeCustomerQuoteTemplate`) + `CustomerModal` "Teklif Şablonu" seçici + `QuoteModal` seçici (cari seçilince cari şablonu ön seçilir) + `POST /api/quotes` şablonu kaydeder, açıkça verilmezse cari şablonunu miras alır.
- **`QuotesOrdersView`:** teklif satırına "Proforma Yazdır / PDF" düğmesi.
- **Uydurma firma/IBAN verisi temizliği:** `InvoiceTemplates`/`DocumentTemplateEngine` içindeki sabit `İŞBEY TEKNOLOJİ…`, `4810592817`, `Kadıköy`, `555 01 23` ve UYDURMA IBAN'lar kaldırıldı; firma bilgisi `company`'den, banka hesapları `GET /api/banks`tan (`PrintModal` → `bankAccounts` prop) gelir.
- **Test:** `server/tests/quoteTemplateTest.ts` (yeni süit, `tools/test-local.mjs`'e eklendi) — doğrulama, cari mirası, açık seçimin ezmesi, geçersiz reddi, tutarın değişmemesi PASS. Ayrıca `invoicePreferencesContractTest`, `customerPriceCurrencyTest`, `directCreatePersistTest`, `documentConversionPersistenceTest` PASS.

**Doğrulama:** `tsc -b` 0 hata · `oxlint` 0 hata · izole Vite build başarılı (PROFORMA metni bundle'da) · `quoteTemplateTest` PASS.

## Yayın kapısı — 21 Aralık 2026 (VM, 9 commit için hazırlık)

Kullanıcı: "canlıya izin var hazırlık yap" (ve "eksik işler varsa araştır ve yap").

**Giriş:** yerel `main` = `27d142e` · `origin/main` = `f1437f7` · **9 commit ileride** · tracked değişiklik 0 · izlenmeyen dosyalar commit dışı.

**Yayın kapısı adımları (VM'de ayrı koşuldu; `release:gate` tek seferde 120 sn sınırına taktığı için):**

| # | Adım | Sonuç |
|---|---|---|
| 1 | Typecheck (`npx tsc -b`) | 0 hata |
| 2 | Lint (`npx oxlint src server`) | 0 hata (911 uyarı, mevcut) |
| 3 | Production build (izole `/tmp` Vite) | başarılı — `index-DkNKauhM.js` (canlıdaki ad), yeni derleme `index-LcVCXHHP.js` + `App-D069h8Hp.js`; yalnız büyük paket uyarısı |
| 4 | Dependency audit (`npm audit --audit-level=high`) | 0 bulgu |
| 5 | Yerel süitler (`tools/test-local.mjs`, **133 süit**) | **133/133 PASS** (13 parça × 11 süit + 1; parça 12 = 11 süit, parça 13 = 1 süit; eksik 0, mükerrer 0) |
| 6 | Cari tutarlılık (`npm run test:cari`) | TÜMÜ PASS |
| 7 | Mali düzeltme (`npm run test:mali`) | TÜMÜ PASS |
| 8 | Playwright E2E (`--with-e2e`) | Bu VM'de koşulmadı (tarayıcı kısıtı — docs/131 §2) |

**Not:** Süit listesi 133 (canlı `f1437f7`'de 132 idi; eklenen: `quoteTemplateTest.ts`). Parça sonuçları `/tmp/gate_c0..c12.log`: her biri `PASS / 0 FAIL`.

**Push durumu:** `git push --dry-run origin main` → `could not read Username for 'https://github.com'` (bu VM'de push kimliği YOK). `origin/main` = `f1437f7`; canlı `/api/health` → 200 healthy, bundle `assets/index-DkNKauhM.js` (önceki sürüm). Push Windows'ta kullanıcı tarafından `git push origin main` ile yapılacak; pre-push kapısı `.githooks` aktif (`core.hooksPath=.githooks`).

**Yedecek adımı (kullanıcı, push ÖNCESİ):** docs/131 §3:
```
cp data/database.prod.json data/database.prod.json.bak-$(date +%Y%m%d-%H%M%S)
sha256sum data/database.prod.json data/database.prod.json.bak-*
```
Şema notu: yeni alanlar hepsi opsiyonel/eklemeli (`Customer.quoteTemplate`, `Quote.quoteTemplate`, `Customer`/`Quote` tipleri); eski canlı DB migration gerektirmez.

## Ek: v1 teklif ucu şablon doğrulaması — 21 Aralık 2026

`server/routes/v1/quotes.ts` POST `/api/v1/quotes` da artık `quoteTemplate` doğrular (geçersiz → 400), açıkça verilmezse cari kartındaki şablonu miras alır — legacy `/api/quotes` ile aynı kural (commit `5b87f09`). `tsc -b` 0 hata · `oxlint` 0 hata · `quoteTemplateTest` + `directCreatePersistTest` PASS · izole Vite build OK (`index-LcVCXHHP.js` / `App-D069h8Hp.js`).

**Yerel `main` = `5b87f09` · `origin/main` = `f1437f7` → 11 commit ileride. Push YOK, canlı `f1437f7`'de.**

## 21 Aralık 2026 — Teklif şablonları ve sayım farkı yayını

GitHub main dalı f1437f7 sürümünden [64670cd](https://github.com/isbeycloud/isbey/commit/64670cd0dfe10a78f3480cdccbc6be1025c3de44) sürümüne ilerledi. İlk 12 commit'e eklenen CSS düzeltmesi, teklif onay düğmesinin tablo başlığı altında kalmasını önledi. İlk Chromium koşumunda 2/3, düzeltmeden sonra aynı senaryolarda 3/3 geçti. Tam Playwright paketi çalıştırılmadı.

Son gönderimde 7/7 yayın adımı, 134/134 yerel süit geçti. Bağımlılık denetimi sıfır bulgu verdi. Sunucudaki database.prod.json.bak-20261221-192123Z yedeği JSON olarak okundu. Kaynak ve yedek için iki araç aynı SHA256 değerini verdi.

a49d36ae6e87494ab0232fc2ac1eb41f1e92ca30c20d641962e8b1d044941bfc

Önceki index-DkNKauhM.js ve App-7qo1Ogho.js paketleri değişti. Yeni canlı dosyalar yerel derlemeyle eşleşti.

| Paket | SHA256 |
|---|---|
| index-DAfc86xx.js | 8e5f85befd4285179e6cbe22dca553ff1f32de693446e49c5d2fbeaba8635a19 |
| App-DlHbUoCf.js | 5aec58637b0a55c3967aae2cdcf87f759453cf040ca53fb3703573ea5e8194cb |

Yedi sunucu dosyası Git ile eşleşti. /api/health 200 healthy (2.0.0) döndürdü. Oturumsuz /api/v1/quotes, /api/v1/stock-counts, /api/v1/stock-counts/variance-slips, /api/v1/product-brands ve /api/exchange-rates/daily?currency=USD istekleri 401 döndürdü. Canlıda ticari işlem yapılmadı.

### Süit sayısı düzeltmesi — 21 Aralık 2026

Yukarıdaki "133 süit" kayıtları, `tools/test-local.mjs` listesini `Test.ts`/`Test.mjs` adıyla süzmekten kaynaklanan eksik sayımdır. Listenin TAMAMI **134 benzersiz girdidir**: 130 `*Test.ts` + 3 `*Test.mjs` + `faz29UatScenarioSuite.ts` (adı `Test` ile bitmeyen UAT senaryo süiti, `server/tests/` içinde mevcut, filtreyle koşuldu: PASS). Windows yayın günlüğündeki 134/134 sonucu doğrudur. Kod değişikliği yok; yalnız doküman düzeltmesidir.
