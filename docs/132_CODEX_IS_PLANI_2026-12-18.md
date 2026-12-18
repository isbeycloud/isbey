# İŞBEY CLOUD — CODEX İŞ PLANI (2026-12-18)

> **Başlangıç durumu** — Yerel `main` dalı `5a5c519` sürümünde. Bu planın kaydı dahil beş commit, `origin/main` üzerindeki `bc54dd7` sürümünün ilerisinde. Yayın için kullanıcı onayı ve başarılı `release:gate` sonucu gerekiyor.
> **Kaynak:** docs/130 §7.3–7.4 (kalan işler turu) + docs/131 (yükleme planı) + docs/128 (rakip ölçümü).
> **İlke:** "Önce incele → planla → uygula → test et → raporla". Başarısız testi PASS gösterme. CLAUDE.md kuralları (md.1 Hızlı Bilişim canlı kapalı, md.2 RBAC/tenant, md.3 muhasebe mantığı dokunulmaz) aynen geçerli.

---

## 0. BAŞLANGIÇTA ÖLÇ (5 dk, atlamak YOK)

```bash
git rev-parse --short HEAD           # 5a5c519 beklenir
git rev-parse --short origin/main    # bc54dd7 beklenir
git status --porcelain               # tracked değişiklik = 0 beklenir
git log --oneline origin/main..HEAD  # 48902ab, aa1fe99, 72db0e7, a5dcedf, 5a5c519
node -e "..." # veya: node tools/test-local.mjs --filter=zzz  -> hangi süit ile eşleşiyor
```

- Sayı farklıysa **DUR ve haber ver** — kimseyle çakışma riski.
- İzlenmeyen dosyalar (docs/119–126 kopyaları, `.hazir.tek`, `ovl*.mjs`, `pw-local.config.ts`, `tools/dogrulama-117/`) **commit'e GİRMEZ**.
- `.git/index.lock` / `.git/HEAD.lock` sıkışırsa `rm` EPERM verir → `mv .git/index.lock .git/index.lock.eski-N` (git süreci yokken).
- Süit sayısı: **130** (127 `.ts` + 3 `.mjs`). `kalanIslerTest.ts` bu turda eklendi.
- **Bu VM'de** `tools/test-local.mjs` tek seferde ~178 sn sınırına takılabilir → `--filter=` ile parçalı koş; Windows'ta `npm run release:gate` tek seferde koşar. **TAM 130 süit tek seferde HENÜZ KOŞULMADI** — push öncesi şart.

---

## 1. PLANIN BAŞLANGICINDAKİ 5 COMMIT (origin/main..HEAD)

| # | Hash | Konu | Durum |
|---|---|---|---|
| 1 | `48902ab` | docs(131): yayın kanıtlarını kaydet | doküman |
| 2 | `aa1fe99` | feat(reconciliation): e-Mutabakat bildirim e-postası + public onay sayfası (`/mutabakat/:token`) | testli |
| 3 | `72db0e7` | feat(approvals): onay kapısı sipariş + kasa/banka tahsilat-ödeme | testli |
| 4 | `a5dcedf` | fix(faz8): mesaj geçmişi IDOR + gönderim/oluşturma kimliği oturumdan | testli |
| 5 | `5a5c519` | İş planı ve devir notları | doküman |

Bu turda ölçülen (commit'li): `tsc -b` 0 hata · `oxlint src server` 0 hata (914 uyarı, mevcut) · filtreli 18 süit PASS (docs/130 §7.3) · `vite build` OK (yeni sayfa bundle'da: "Onay Portalı", "mutabakat/").

Kapı için: docs/131 §2'deki 8 adım (typecheck, lint, build, security-audit, 130 süit, test:cari, test:mali, opsiyonel E2E) + docs/131 §3 canlı DB yedeği + kullanıcı onayı + `git push origin main` (force YASAK).

**CANLI ETKİ NOTU (bu sürüm için kritik):**
- `emailOutbox.kind`'a `'RECONCILIATION'` eklendi (tip genişlemesi; DB göçü GEREKTİRMEZ).
- e-Mutabakat gönderimi artık, cari kartında e-posta VARSA, outbox üzerinden gerçek e-posta dener. **SMTP yapılandırılmamışsa `QUEUED` kalır ve panelde "kuyrukta" yazar** — sahte "gönderildi" yazmaz. Gerçek canlı SMTP (`smtp.hostinger.com:465`) docs/131 §8'de EHLO 250 ile doğrulandı; **gerçek alıcıya test e-postası gönderilmedi**.
- Onay kapısı: kural tanımlı DEĞİLSE hiçbir şey engellemez (eski davranış). Kural varsa: `PURCHASE_ORDER` (satış değil), kasa `COLLECTION/PAYMENT`, banka `HAVALE_EFT_IN/OUT`, `POS_COLLECTION`, `CHECK_COLLECTION/PAYMENT`, `/api/v1/collections`. **Yanlış kural canlı ödemeyi/siparişi 409 ile bloklar** → yayından önce canlıda kural SIFIR olmalı (prod'da seed yok, docs/131 §3).
- `/mutabakat/:token` yeni SPA yoludur (public token, oturum yok). `securityGate` allowlist'i zaten `/api/v1/reconciliation-public/*` deseniyle vardı — DEĞİŞMEDİ.

---

## 2. KARAR BEKLEYEN KONULAR (uygulamadan önce kullanıcıdan yazılı onay AL)

| # | Konu | Seçenekler | Neden karar ister |
|---|---|---|---|
| D1 | **Plan kataloğu** | (a) `db.plans` eski katalog (b) `db.subscriptionPlans` kanonik (c) ikisini eşitle | Paket fiyat/yetki çelişkisi; yanlış seçim faturalandırmayı etkiler |
| D2 | **Pazarlama kiti kapsamı** | (a) yalnız docs/05–06 metin (b) landing sayfası da değişsin | Landing ürün metnini, SEO'yu değiştirir |
| D3 | **5 kademe iskonto / ÖTV / tevkifat alanlarının fatura HESABINA girmesi** | (a) yalnız bilgi/ön dolgu kal (mevcut) (b) hesaba girsin | CLAUDE.md md.3: KDV/tutar formülü değişir → ayrı onay + cari/mali düzeltme testleri |
| D4 | **Reçete – üretim emri + stok düşümü** | (a) yalnız hesaplayıcı kal (mevcut) (b) üretim emri: hammadde çıkışı + mamul girişi + fire | Stok/maliyet/DB şemasına yazar → md.3 kapsamı |
| D5 | **Kalıcı yevmiye / dönem sonu / e-Defter berat** | tasarım + onay | Muhasebe defteri mantığı; md.3 |
| D6 | **Rakip fiyat yenileme takvimi** | 3 ay / 6 ay / olay bazlı | docs/128 ölçümü 2026-12-17; satış stratejisi |

Karar yoksa bu konularda **KOD YAZMA**; yalnız ölçüm/karşılaştırma notu çıkar.

---

## 3. SIRALI İŞ LİSTESİ (karar gerektirmeyen, güvenli)

### İş A — Belge merkezi + görev + mesaj uçlarına ayrı izin kodları (opsiyonel sıkılaştırma)

Bugün `/api/v1/tasks`, `/api/v1/messages`, `/api/v1/documents` yalnız `defaultDeny` (oturum) + kiracı + sahiplik kullanıyor; **ayrı permission kodu YOK**. Kullanıcı "sadece sidebar gizlemek güvenlik değildir" ilkesini bu modüllere de uygulamak isterse:

1. `server/security/permissions.ts`: `TASKS_VIEW`, `TASKS_CREATE`(?), `MESSAGES_VIEW`, `MESSAGES_SEND`, `DOCUMENTS_VIEW`, `DOCUMENTS_SHARE` → **KATALOĞUN SONUNA** ekle (ilk 37 kodun SIRASI korunur — perm-1..perm-37 kaymaz). Registry testi 39 kod + rol matrisi sayılarını SABİTLİYOR (accountant 22, employee 11, viewer 9) — rol matrislerini değiştirmek testleri kırar → önce testleri güncelle + hangi role verileceğine dair **kullanıcı onayı** al.
2. Router'lara `requirePermission(PERMISSIONS.X)` ekle; RAPOR/viewer davranışını test et.
3. `faz252bPermissionRegistryTest.mjs` + `faz252dFrontendMatrixAlignmentTest.mjs` + `frontendPermissions.test.*` çalıştır.

**Risk:** rol matrisi ve registry testleri; izinsiz yapma. Şimdilik mevcut (oturum + sahiplik) durum güvenlidir: A'nın kimliği doğrulanmış kullanıcı yalnız kendi firmasının kayıtlarını görür (docs/130 §7.3 H).

### İş B — `v1/collections` dışındaki iç ödeme/tahsilat çağrıları (onay kapısı kapsamı)

- `FinancialTransactionService.createCollection/createPayment` iç çağrıları (fatura peşinatı: `documentConversionService.ts` ~435-460) **kapsam DIŞI bırakıldı** — bilinçli: onlar kendi belge akışının parçası; fatura zaten onay kapısından geçiyor.
- POS tahsilatı, saha tahsilatı, ödeme linki gibi diğer girişler kapsanmadı. Kullanıcı isterse tek tek bağla; her biri için "kural yoksa eski davranış" korunmalı ve `APPROVAL_REQUIRED` 409 + hiçbir yazım olmamalı.

### İş C — e-Mutabakat e-posta kuyruğunun canlı davranış kontrolü (gerçek gönderim yok)

- `kalanIslerTest.ts` SMTP kancasıyla ölçtü. Canlıda **gerçek alıcıya gönderim yapmadan** teyit: `emailOutbox` kayıtlarının `status` değerleri panelde "kuyrukta / gönderildi" olarak görünüyor mu (test firmasında, iç adrese) — kullanıcı onayıyla yapılacak yükleme sonrası ölçüm.
- **Yapma:** canlı müşteri adresine test e-postası gönderme.

### İş D — docs/128 rakip fiyat yenilemesi (D6 kararı verilirse)
- Ölçüm tarihi 2026-12-17; 3 ayda bir yenileme istenirse **2027-03-17** civarı yeniden WebSearch/WebFetch (Logo help sayfaları Angular SPA; WebSearch snippet'i kullan — bkz. bellek `logo-cloud-referans`).

### İş E — Yayın kontrolü ve gönderim
1. docs/131 §0–§2'yi tekrar ölç; fark varsa DUR.
2. `npm run release:gate` (Windows) ya da 8 adımı ayrı koş (VM). **130/130 süit** hedef; herhangi bir kırmızı = DUR.
3. docs/131 §3 canlı DB yedeği + SHA256.
4. Kullanıcıdan **"push onayla"** yazılı onayı.
5. `git push origin main` (fast-forward; force YASAK).
6. docs/131 §5 doğrulama + kanıtı §8'e ekle (yeni docs/133 ya da docs/131 §9).
7. Canlı Hızlı Bilişim'e belge GÖNDERME, kontör HARCAMA.

---

## 4. DOKUNULMAZ ALANLAR (CLAUDE.md md.3)

- `server/services/accounting*`, `stockService` muhasebe stok/KDV formülleri, `periodLock`, `invoiceSubType`, dönem sonu bilanço değişmezi (Aktif = Pasif + Öz Kaynak, Fark = 0,00 TL).
- Hızlı Bilişim canlı mod (`HIZLI_BILISIM_ALLOW_PROD` / production URL) — tüm QA PASS + ayrı onay olmadan AÇILMAZ.
- Credential'lar yalnız `.env`; kaynak koda yazılmaz. `.env` commit edilmez.
- `requireAuth` içindeki "token yoksa ilk kullanıcı" fallback yok/yasak.

---

## 5. TEST KALIBI (yeni test yazarken)

- Konum: `server/tests/<ad>Test.ts`; `NODE_ENV=test` + izole `DATABASE_PATH` adı; `tools/test-local.mjs` listesine ekle (başa değil, ilgili yere — süit sayısı kontrolü var: 130).
- Ağa ÇIKMA: HTTP testleri `express` + `app.listen(0)` ile; SMTP için `mailService.__setTestSendMail` (yalnız test).
- Yeni alanlar **eklemeli/opsiyonel** olmalı; eski DB migration gerektirmemeli. `|| []` deseniyle birleştir.
- Her testin başına "Ölçülen değişmezler" bölümü (mevcut stil).
- Koşum: `node tools/test-local.mjs --filter=kalanIslerTest` ya da `npx tsc -b && npx oxlint src server`.

---

## 6. Yayın kaydı — 18 Aralık 2026

### Gönderim ve kontroller

Başlangıçta yerel dal `5a5c519`, uzak dal `bc54dd7` sürümündeydi. Kullanıcı yedeğin doğrulanmasını ve main dalına gönderimi onayladı. 1. bölümdeki beş commit ile mutabakat kuyruğu, ödeme onayları ve oturum kimliği düzeltmelerini içeren `b4b12a7` birlikte gönderildi. Uzak dalın tam kimliği `b4b12a7046905c3bedd68021918cea0ad2a64cc0` olarak doğrulandı. 23 yerel dosya gönderim dışında kaldı.

Yayın kapısı 7/7, yerel test grupları 130/130 ve ayrıca seçilen Playwright senaryoları 22/22 geçti. TypeScript ve derleme başarılıydı. Oxlint 0 hata ve 914 uyarı, bağımlılık denetimi 0 açık bildirdi. İzole test verisinde eşik altındaki gider tek hareket oluşturdu. KDV dahil eşik aşılınca onaysız gider 409 döndürdü ve kasayı değiştirmedi.

Mutabakatın oturumsuz onay ve itiraz akışları, tek yanıt sınırı, e-posta kuyruğu, iptal ve değişen alıcı denetlendi. Posta taşıyıcısı yerel testte taklit edildi. Canlı alıcıya test iletisi veya Hızlı Bilişim’e belge gönderilmedi.

### Yedek ve dağıtım

Canlı veritabanında 0 onay kuralı vardı. Sunucunun özel dizinindeki `database.prod.json.bak-20261218-062735Z` yedeği JSON olarak okundu. Kaynak ve yedek için hem Python hem de sha256sum aynı özeti verdi. Tam veritabanının bilgisayara indirilmesi otomatik incelemede reddedildi. Kontrol sunucuda tamamlandı.

`335757a69d178afab6ebad48b43b78b3485376bf3af41bb83cad10595670a7ea`

Saat 09.35’te (İstanbul) `/api/health` 200, `healthy` ve `2.0.0` döndürdü. Her iki canlı paket yerel üretim derlemesiyle, değişen 11 sunucu dosyası Git sürümüyle eşleşti.

| Aşama | Dosya | SHA256 |
|---|---|---|
| Önce | `index-D-Y-8z-6.js` | `a34a23617862014fe31cee83bd6e8879187c0da864b6cfccc565122e14edaf98` |
| Sonra | `index-6iTetTLr.js` | `39c1bbd14eaf7129b408d2acb9b003e2929d2819fdd3defda3daabbb9f88709b` |
| Önce | `App-CYk8sVbC.js` | `bdcd36768c9581632ef5a31f680deafbf553fcc426252483bfb21aee4376eb3f` |
| Sonra | `App-Cl0Xt2LS.js` | `c3057d12d0c1a93c94e79d3d00cace2168c2fcf1fddc55df567ce654ef84c7d1` |

Oturumsuz GET isteklerinde mesaj konuşmaları, görevler, reçeteler, mutabakatlar ve dönem kilitleri 401 döndürdü. Geçersiz bağlantıda mobil tarayıcı portalı açtı, API 404 döndürdü ve onay veya itiraz düğmesi gösterilmedi.

### Sonraki yayınlar için kayıt biçimi

```
## Codex uygulama — <tarih>
- Giriş HEAD: <hash> · origin/main: <hash>
- İş: <A/B/C/E hangisi>
- Commit'ler: <hash> <konu>
- Doğrulama: tsc 0 · oxlint 0 hata · süit <N>/<N> · build OK
- Push: YOK / <hash> (kullanıcı onayı: <mesaj>)
- Canlı: /api/health <sonuç> · bundle <önce> → <sonra>
```

---

## 7. BİLİNEN AÇIK KAYITLAR (bu turda bilinçli yapılmadı)

- `docs/130` §7.4 listesi aynen geçerli (D1–D6 + POS/saha tahsilat onay kapsamı + faz8 ayrı permission kodları).
- `docs/131` §8, önceki `bc54dd7` yayınının kaydıdır. Bu sürümün yayın kanıtı dağıtım doğrulandıktan sonra 6. bölüme eklenir.
- Başlangıçta 130 test grubundan 18'i seçilerek çalıştırılmıştı. Yayın sonuçları için 6. bölüme bakın.
