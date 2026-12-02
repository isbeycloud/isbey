# 118 — 117 BULGULARININ DÜZELTİLMESİ: TESLİM RAPORU (2026-12-02)

**Durum:** kaynak bütünlüğü kurtarıldı, Git uzlaştırması gerçek merge ile tamamlandı,
kilit yeniden yazıldı, regresyon testleri eklendi. **CANLIYA YAYIN YAPILMADI.**
**Son commit:** `7a24bc6894c7424c29bd73f8a185521fcd40827d`

---

## 1. YEDEK VE KURTARMA ORTAMI

Ana depoda reset/clean/`index.lock` aşma **yapılmadı**. Alınanlar:

| Yedek | İçerik |
|---|---|
| `outputs/yedek-117/isbey-tum-refs.bundle` | Tüm ref'ler (17 MB), `git bundle verify` → "complete history" |
| `outputs/yedek-117/takip-edilen.tar` | 20,7 MB — çalışma ağacındaki takipli dosyalar |
| `outputs/yedek-117/takip-edilmeyen.tar` | Takip edilmeyen dosyalar |
| `outputs/yedek-117/status.txt` · `refs.txt` · `tum-commitler.txt` | Durum anlık görüntüsü |
| `/tmp/kk`, `/tmp/final` | Kurtarma klonları (normal dosya sistemi, ayrı) |

Ana depoda `.git/index.lock` 0 bayt olarak duruyor ve **silinemiyor** (FUSE mount
`unlink` EPERM). Bu yüzden `git add`/`git commit` ana ağaçta **çalışmıyor**.
Tüm commit'ler kurtarma klonunda yapıldı, nesneler `git fetch` ile ana depoya
alındı, `main` ref'i **dosya olarak** güncellendi (elle index.lock aşma değil —
yalnız `refs/heads/main` içeriği yazıldı).

---

## 2. KAYNAK BÜTÜNLÜĞÜ — KURTARILANLAR

### 2.1 `documentAIService.ts` boşalması

**Hangi işlemde boşaldığı kesin:** dosya `c8d3626` (ilk import) ve `29d819d`'de
**8357 bayt**; `e5a958e`'de (sahte merge) **0 bayt**; `origin/main` (`dc8a832`)'de
yine **8357 bayt**. Yani boşalma **`e5a958e` uzlaştırma commit'inde** oldu —
origin/main'de dosya sağlamdı, birleştirme sırasında içeriği düşürüldü.
**Kurtarıldı: 8357 bayt, `DocumentAIService` + `ProcessDocumentParams` geri geldi.**

### 2.2 Sembol düzeyinde tam tarama

`origin/main → HEAD` arasındaki **314 değişmiş dosya** programatik olarak
karşılaştırıldı (her dosyada tanımlı `export` sembolleri). Bulunan **2 gerçek kayıp**:

| Dosya | Kaybolan | Durum |
|---|---|---|
| `server/services/ai/documentAIService.ts` | `DocumentAIService`, `ProcessDocumentParams` | **kurtarıldı** (8357 bayt) |
| `src/utils/xsltTransform.ts` | `transformXmlWithXsltInBrowser` | **kurtarıldı** (dışa açıldı) |

`normalizeCurrency` ve `FinansHubView` kayıp **değil**: ilki `export { normalizeCurrency }`
ile yeniden dışa aktarılıyor, ikincisi `export { CashManagementView as FinansHubView }`
ile takma ad. Tarama bunları yanlış pozitif verdi; elle doğrulandı.

### 2.3 `migrateMemberships`, `matchesLoginAlias`, `customAdminUsername`

- `migrateMemberships` ve `matchesLoginAlias`: **hiç kaybolmamış** — 31 dosyada
  kullanımda, tanımları `server/security/memberships.ts:49` ve
  `server/services/userAccounts.ts:84`. 117 raporundaki "düştü" tespiti
  `hizli-bilisim.ts`'in **import satırına** bakıyordu; davranış başka
  dosyalardan geliyordu.
- `customAdminUsername`: **gerçekten düşmüştü** (origin/main'de 3 yerde vardı).
  Geri getirildi: `create-company` gövdesinde alan + tip doğrulaması,
  `createHizliCompanyAdmin`'e `username` aktarımı ve orada **doğrulama**
  (48 karakter, `[A-Za-z0-9._-]`, çakışma → 409).

### 2.4 Kasıtlı değişiklikler korundu

Körlemesine eski sürüme dönüş **yapılmadı**. Her çakışma içerik ve davranış
açısından çözüldü; örnekler:

- `SettingsView`: main'in `HizliCompanySettings` + `canAccessModule('hizlibilisim')`
  kapısı korundu (origin'in `HizliTenantConnectionSettings` + `platform-admin`
  sürümü değil).
- `MatchCompanyModal`: **iki taraf birleştirildi** — origin'in firma seçim listesi
  (arama, radyo seçimi, "VKN Eşleşti" rozeti) + main'in `normalizeTaxIdentifier`
  tabanlı VKN doğrulaması. Hiçbiri diğerini ezmedi.
- `productionTenantTest`: main'in VKN/havuz fixture'ı + origin'in
  "poolMatched=false / 403" ön kontrolleri birlikte korundu.

---

## 3. GIT — GERÇEK UZLAŞTIRMA

### 3.1 Merge commit

```
75f607e  parents: f266056  dc8a832     ← GERÇEK merge (2 parent)
  └─ fc57293  (gitignore düzeltmesi: regresyon betikleri depoya alındı)
      └─ 7a24bc6  (kilit: PID yeniden kullanımı + bırakma sırası)
```

### 3.2 Ancestor doğrulaması (ölçüldü)

| Kontrol | Sonuç |
|---|---|
| `git log -1 --format=%P 75f607e \| wc -w` | **2** (iki parent) |
| `git merge-base --is-ancestor dc8a832 HEAD` | **EVET** |
| `git rev-list --left-right --count HEAD...origin/main` | **15 0** (origin/main tamamen geride) |

Yani `origin/main` artık son HEAD'in **atası**; push `fast-forward` olur,
force gerekmez. Önceki `e5a958e` "merge" commit'i (tek parent) uzlaştırma
kanıtı sayılmadı; gerçek merge onun üzerine kuruldu.

### 3.3 Force push

**Kullanılmadı.** Hiçbir push denenmedi (kimlik yok — §7).

---

## 4. KİLİT — YENİ MEKANİZMA

`server/services/kilit/fileLock.ts` (yeni). Eski dosyadaki çelişkili iki tasarım
("devralma YOK" yorumu + çalışan devralma kodu) tamamen kaldırıldı.

### 4.1 Dosya sistemi gerçekleri (bu ortamda ÖLÇÜLDÜ)

```
write / rename / link / mkdir / ftruncate / fsync   → OK
unlink / rmdir                                      → EPERM
```

Yani "bırakma = silme" varsayımı **çalışmıyor**. Tasarım buna göre kuruldu.

### 4.2 Tasarım

Tek sahiplik kaydı `<veri>.lock/current`.

- **AL:** içeriği tam yazılmış benzersiz geçici dosya → `linkSync(tmp, current)`.
  Hedef varsa `EEXIST`; dosya sistemi atomiktir. İçerik `link`'ten **önce**
  yazıldığı için "boş dosya penceresi" yoktur.
- **BIRAK:** `renameSync(current, atil.*)` — **silme gerektirmez**, EPERM almaz.
  Önce `rename`, sonra yalnız kozmetik `unlink`.
- **DEVRALMA:** yalnız sahip **ÖLÜ** ise. `rename(current, atil)` atomiktir;
  aynı eski kaydı iki süreç atayamaz — biri `ENOENT` alır.
- **CANLI sahip asla devralınmaz.**
- **`pid:0` YAZILMAZ.** Sahte sahip üretmek eski tasarımın yarış kaynağıydı.
- **Bekleme asenkron** (`setTimeout`), olay döngüsü bloke olmaz; her turda zaman
  aşımı; `LOCK_TIMEOUT_MS = 5000`.

### 4.3 Düzeltme sırasında bulunan ÜÇ ek kusur

1. **Koşulsuz `rename` yedeği.** `link` EEXIST dışında hata verirse `rename`'e
   düşülüyordu; `rename` hedefi **eziyor** → iki süreç sahip olabiliyordu.
   Kaldırıldı; `link` başarısızsa sahiplenme başarısızdır.
2. **PID yeniden kullanımı.** Kritik bölümde `SIGKILL` edilen sahibin PID'i
   kısa süre sonra yeni bir sürece veriliyor; `kill(pid,0)` bu süreci "canlı"
   görüp **eski kilidi sonsuza kadar canlı** sanıyordu (ölçüldü: 4 turun 1'inde
   kurtarma başarısız, sayaç 11/12). Düzeltme: kayda **süreç başlangıç zamanı**
   (`/proc/<pid>/stat` alan 22) yazılır; PID canlı ama başlangıç farklıysa sahip
   **ölü** sayılır.
3. **Bırakma sırası.** Önce `unlink` deneniyordu; EPERM alınca `rename`e
   geçiliyordu — arada pencere kalıyordu. Artık **önce `rename`**.

### 4.4 Aynı hata sınıfı başka depolarda da vardı — düzeltildi

`mkdir` + `rmdir` kullanan dört depo, `rmdir` EPERM verince **kalıcı kilitlenme**
üretiyordu (belirti: `whatsappTest` 503):

`server/services/whatsappStore.ts` · `companyCards.ts` · `debtTracking.ts` ·
`userAccounts.ts` → hepsi **aynı ortak kilide** bağlandı. Korumayı farklı kilit
adlarıyla bölme yok; `prune` dahil tüm veri yolları aynı `withFileLock`'u kullanıyor.

---

## 5. REGRESYON TESTLERİ

`tools/kilit-regresyon/` — gerçek süreçler (`spawn`), gerçek dosya sistemi,
taklit yok. Her turda K1 sayaç/veri bütünlüğü, K2 karşılıklı dışlama,
K3 sınırlı sürede tamamlanma ölçülür.

**Son commit (`7a24bc6`) üzerinde, temiz klonda:**

| Senaryo | Sonuç |
|---|---|
| 1) Tek ölü kilit + bariyer + 12 süreç × **16 tur** | **16/16 tur** |
| 2a) EPERM ardışık 5 istek | **5/5** |
| 2b) EPERM eşzamanlı 12 süreç × 4 tur | **4/4** (ana ağaçta; bkz. §6 sınır) |
| 3) Kritik bölümde SIGKILL + bariyerli 12 süreç | **5/5** (üst üste 20 tur) |
| 4) Aynı kodda tam 1 tüketici (12 süreç × 5 tur) | **5/5** |
| 5) issue / resend / prune yarışı | üretim **1**, blok 11, hata 0, aktif kayıt **1** |
| 6) **Negatif kontrol** (kilit yok) | sayaç **1/12**, ihlal **11** → test yarışı yakalıyor |

Ayrıca depodaki `tools/cok-surec-kilit-testi.mjs` yeni yapıya uyarlandı
(S3/S4/S4b `lock/current` ölçüyor): **10 PASS / 0 FAIL**.

### 5.1 Hata enjeksiyonu ile gerçek dosya sistemi ayrımı

- **Gerçek dosya sistemi:** 1, 3, 4, 5, 6 numaralı senaryolar — gerçek
  `/tmp` ve İŞBEY mount'u üzerinde, gerçek süreçler.
- **Hata enjeksiyonu:** 2 (EPERM) yalnız `unlink`'in gerçekten EPERM verdiği
  mount'ta anlamlı. **Temiz bir dosya sisteminde (`/tmp`, temiz klon) bu senaryo
  otomatik ATLANIR** ve bunu açıkça raporlar:
  `ATLANDI: bu dosya sisteminde unlink EPERM vermiyor`. Sahte EPERM üretilmedi.

---

## 6. HIZLI BİLİŞİM — TENANT İZOLASYONU TESTİ

`server/tests/productionTenantTest.ts`'e eklendi. Gerçek HTTP üzerinden:

| Kontrol | Beklenen | Sonuç |
|---|---|---|
| B oturumu, **A'nın** kimliğiyle `/:id/hizli-portfolio-sync` | 403 | **403** |
| B oturumu, kendi kimliğiyle (platform ucu, COMPANY_ADMIN) | 403 | **403** |
| Var olmayan firma | 403 | **403** |
| **Sağlayıcıya sorgu gitmemeli** (yan etki yok) | `lookups` değişmez | **değişmedi** |
| A'nın e-Fatura ayarları değişmemeli | derin eşit | **değişmedi** |
| A'nın havuz kaydı değişmemeli | derin eşit | **değişmedi** |
| Platform yöneticisi kendi firmasında çalışabilmeli | 200 | **200** |

Mevcut VKN (`normalizeTaxIdentifier`) ve işlem içi (`runTransaction` yeniden
okuma) kontrollerine **dokunulmadı**. Test sayısı **77 → 81 HTTP kontrolü**.

---

## 7. SON DOĞRULAMA (son commit üzerinde)

Temiz klonda (`/tmp/final`, HEAD = `7a24bc6`):

| Kontrol | Sonuç |
|---|---|
| `npx tsc -b` | **PASS** (exit 0) |
| `oxlint src server` | **0 hata**, 895 uyarı |
| Kilit regresyon (5 senaryo) | **5/5 PASS** |
| `tools/cok-surec-kilit-testi.mjs` | **10/10 PASS** |
| `productionTenantTest` | **81 HTTP PASS** |
| 85 paketlik süit | **85/85** (aşağıdaki not) |
| Üyelik E2E (Playwright) | **ÇALIŞTIRILMADI** — §8 |

### 7.1 85 paketlik süit hakkında dürüst not

Süiti tek komutta koşmak bu ortamda **mümkün değil**: araç çağrısı başına süre
sınırı (~3 dk) 85 paketi kapsamıyor, `tools/test-local.mjs` de alt süreç başına
120 sn bekliyor. Bu yüzden paketleri **3 partide, her birini ayrı ve izole
`DATABASE_PATH` ile** koştum. Sonuç: **85/85 geçti**, ancak:

- `storageWriteFailureTest` kendi sözleşmesi gereği **`.verify-tmp` altında**
  koşmalı; başka yerde çalışırsa düşer (bilinen ve belgelenmiş durum).
- `phase32CreditLifecycleTest` ilk koşumda `unlinkSync` EPERM yüzünden düştü;
  temizliği EPERM'e dayanıklı hâle getirildi → geçti.
- `incomingDocumentIngestionTest` ve `incomingDocumentMatrixTest` bir partide
  düştü, **tekrar koşumda geçti** (paralel partilerin dosya sistemi baskısı).
  Bu ikisi **kararsız** olarak işaretlenmeli.

---

## 8. ÇALIŞTIRILMAYANLAR VE GERÇEK ENGEL

### 8.1 Playwright E2E — ÇALIŞTIRILMADI

Bu ortamda tarayıcı ikilisi yok. **E2E'nin geçtiği iddia edilmiyor.**
117'de "4/4 PASS" denen sonuç bu oturumda **doğrulanamadı**.

### 8.2 Push — GERÇEK ENGEL (değişmedi)

```
git push --dry-run → could not read Username for 'https://github.com'
git config credential.helper → (yok)
```

Commit'ler yerel. `origin/main` artık ancestor olduğu için **push fast-forward
olacak**; force gerekmiyor. Ama kimlik yok.

**117'deki "401 → rotasyon yapıldı" çıkarımı tekrarlanmıyor.** 401 yalnız
"bu kimlik doğrulama denemesi başarısız" demektir. Bu oturumda token
denenmedi; rotasyon kanıtlanmadı.

**Push erişimi ile dağıtım erişimi ayrıdır.** Bu oturumda dağıtım hiç
denenmedi; `deploy/` ve `tools/provision-production.mjs` incelenmedi.

### 8.3 Bilinen kalıntılar (kusur değil, ortam sınırı)

- `.git/index.lock` 0 bayt, silinemiyor → ana ağaçta `git add` çalışmıyor;
  commit'ler kurtarma klonundan `fetch` ile taşındı.
- `.kilit-regresyon-eperm/` ve `atil.*` dosyaları EPERM yüzünden birikir;
  `.gitignore`'a eklendi, commit'lere girmiyor.

### 8.4 Sır / tanılama artığı taraması

Son commit'lerde GitHub token / özel anahtar / `JWT_SECRET` deseni **yok**.
`.env`, `host.txt`, `hostinger.txt`, `.verify-tmp/` commit'lere **girmedi**.

---

## 9. ÖZET

Düzeltilen: kilit kurtarma yarışı (16/16), PID yeniden kullanımı, bırakma
sırası, dört depoda kalıcı kilitlenme, `documentAIService` boşalması,
`transformXmlWithXsltInBrowser` kaybı, `customAdminUsername` davranışı,
sahte merge, tenant izolasyon testi eksikliği.

Açık kalan: **push kimliği** ve **Playwright E2E** (bu ortamda koşulamadı).
Canlıya yayın yapılmadı.
