# 117 — BEŞİNCİ TUR İDDİALARININ BAĞIMSIZ DOĞRULAMASI (2026-12-02)

**Yöntem:** `docs/116` §11'deki iddialar, kaynak kod + gerçek çok süreçli koşumlar + Git
sorgularıyla yeniden ölçüldü. Hiçbir iddia "Claude böyle dedi" diye kabul edilmedi.
**Sonuç: CANLIYA ÇIKILMAZ.** Kullanıcının üç itirazı da doğrulandı; buna ek olarak
Git uzlaştırmasında **veri boşaltan bir kusur** ve tenant kapısında **eksik bir kontrol** bulundu.

---

## 1. KİLİT — İTİRAZ DOĞRU, RAPOR KENDİYLE ÇELİŞİYOR

### 1.1 Kodda iki ayrı algoritma var (ölü kod)

`server/services/registrationEmailVerification.ts` tek bir kilit değil, **birbiriyle
çelişen iki tasarım** içeriyor:

| Satır | İçerik | Durum |
|---|---|---|
| 286–299 | "SON TASARIM — **DEVİRALMA YOK**", "EPERM'de kalıcı kilitlenme KISIT'tır" | **ölü yorum** |
| 319–343 | "KURTARMA: SAHİBİ ÖLMÜŞ KİLİDİ DEVRAL" — `metaYaz(..., anki?.token)` | **çalışan kod** |
| 250–261 | `metaYaz` → token oku, karşılaştır, `renameSync` ile üzerine yaz | **çalışan kod** |
| 363–387 | `kilidiBirak` → `unlink`; EPERM ise `pid:0` yaz | çalışan kod |

Yani raporun §11.1 tablosundaki "`pid:0` devralma var mı? → **Hayır**" cevabı
**kodla uyuşmuyor**. Devralma hem var (satır 337) hem de `pid:0` kaydı bırakma
yolunda üretiliyor (satır 382). Kullanıcının "EPERM açıklaması çelişkili" tespiti
tam olarak buradan geliyor ve **haklı**.

### 1.2 CAS penceresi gerçek yarışa açık — ÖLÇÜLDÜ

`metaYaz` satır 253'te token'ı okur, satır 260'ta `rename` yapar. İki süreç aynı eski
kaydı okuduğunda **ikisi de** kontrolü geçer; son `rename` kazanır ama **ikisi de
kendini sahip sanar**. Kodun kendi yorumu (satır 247–248) bunu kabul ediyor:
"Tam POSIX CAS değildir… pratikte yarışı kapatır."

**Kapatmıyor.** Gerçek ölçüm (`outputs/kilit-senaryo/kos.mjs`), önceden hazırlanmış
**tek ölü kilit** + bariyerle aynı anda salınan 12 süreç:

| Koşum | Sayaç | Eşzamanlı ihlal (aynı anda >1 süreç) | Sonuç |
|---|---|---|---|
| 1. grup, 8 tur | 7/8 turda **11/12** | 7/8 turda **1** (max içeride **2**) | FAIL |
| 2. grup, 8 tur | 4/8 turda **11/12** | 4/8 turda **1** | FAIL |
| **Toplam** | **11/16 tur FAIL** | **11/16 turda karşılıklı dışlama BOZUK** | **FAIL** |
| Karşılaştırma: kilit yok (temiz başlangıç) | 12/12 | 0 | PASS |

Kullanıcının "iki süreç aynı ölü sahibi okuyup birlikte devralabilir" itirazı
**birebir doğrulandı**. `tools/kilit-kanit.mjs` bunu yakalayamıyor çünkü o test
**temiz** başlangıçla koşuyor (kilit dosyası yok) — devralma yolunu hiç çalıştırmıyor.
Raporun "12/12, ihlal 0" sonucu doğru ama **yanlış senaryoya** ait.

### 1.3 EPERM yolu — ardışık geçiyor, eşzamanlı KIRILIYOR

`unlink` bu ortamda gerçekten `EPERM` veriyor (ölçüldü). Sonuçlar:

**Ardışık, 5 istek:** 5/5 OK (sayaç 5/5). Kalıcı kilitlenme yok — bu kısım doğru.
Ama süreler 116 ms → **1437 / 1324 / 1360 / 1609 ms**; yani her istek ~1,3–1,6 sn
`LOCK_DEVRALMA_MS` beklemesi ödüyor. Kalan kayıt: `{"pid":0,...}`.

**Eşzamanlı, 12 süreç, 4 tur — hepsi FAIL:**

| Tur | Sayaç | İhlal (max içeride) | Süreç sonucu |
|---|---|---|---|
| 0 | 10/12 | 2 (max **3**) | 12 OK |
| 1 | 11/12 | 1 (max 2) | 12 OK |
| 2 | **8/12** | 5 (max **4**) | 11 OK, **1 HATA** |
| 3 | 11/12 | 1 (max 2) | 12 OK |

**4/4 turda karşılıklı dışlama bozuk; ikisinde veri kaybı (kayıp güncelleme).**
Sebep 1.2 ile aynı: `pid:0` kaydı "sahipsiz" sayılıyor, birden çok süreç aynı anda
devralıyor. Raporun §11.1 "EPERM → 3 istek de OK" kanıtı **yalnız ardışık** ölçüm.

### 1.4 Çalışan kısım: kritik bölümde ölüm

Sahip kritik bölümde `SIGKILL` ile öldürüldü, 8 bekleyen süreç kurtarmayı denedi
(`outputs/kilit-senaryo/oldur.mjs`), 3 tur:

| Tur | Sayaç | İhlal | Süre |
|---|---|---|---|
| 1–3 | **8/8** | **0** | ~2,0 sn |

Bu senaryo **geçiyor** (bariyersiz olduğu için devralma yarışı oluşmuyor).
Yani kilit "hiç çalışmıyor" değil; **kurtarma yolu, yarış olduğunda çalışmıyor.**

### 1.5 Repo testi neyi kanıtlıyor

`node tools/cok-surec-kilit-testi.mjs` → **10 PASS / 0 FAIL** (yeniden koşuldu).
Ancak:
- **S4** ölü kilidi **tek süreçle** alıyor (`issueCode` bir kez) — yarış yok.
- **S4b** canlı sahip devralınmıyor — doğru.
- **S5** (12/12 sayaç) **temiz** kilitle koşuyor.
- **S7** "bariyer: 0/3 süreç hazır (zaman aşımı)" uyarısıyla geçti — bariyer
  kurulamamış, yani o test de yarışı ölçmemiş olabilir.

Testin yeşil olması, kurtarma yolunun güvenli olduğunu **göstermiyor**.

### 1.6 Kilit için gereken düzeltme (öneri, uygulanmadı)

Devralma, "oku → karşılaştır → rename" ile güvenli yapılamaz. Seçenekler:
(a) devralmayı tamamen kaldır, ölü kilitte açık hata + operatör komutu ver
(raporun §10.2'de savunduğu görüş — kodda terk edilmiş);
(b) devralmayı `mkdir` ile **ikinci bir kilit** altında yap (kurtarma kilidi);
(c) `flock`/`O_EXCL` tabanlı, sahiplik devrini çekirdeğe bırakan bir ilkel kullan.
Hangisi seçilirse seçilsin, **1.2'deki 16 turluk senaryo yeşile dönmeden canlıya çıkılmamalı.**

---

## 2. GIT — "UZLAŞTIRMA" İDDİASI DOĞRU DEĞİL

### 2.1 `e5a958e` merge değil

```
git log -1 --format='%H %P' e5a958e
→ e5a958e… 29d819d…
```

**Tek parent.** Mesajı "merge: origin/main (dc8a832) ile uzlastirma" diyor ama
`dc8a832` bu commit'in **parent'ı değil**.

```
git merge-base --is-ancestor dc8a832 e5a958e → NO
git rev-list --left-right --count HEAD...origin/main → 11  6
```

Yani `main`, `origin/main`'in **6 commit gerisinde** ve bu 6 commit'in **hiçbiri**
HEAD'in atası değil. Uzlaştırma yapılmamış; içerik **kopyalanmış** ama geçmiş
bağlanmamış. Push edilirse `non-fast-forward` reddi alınır; zorlanırsa
**origin/main'deki 6 commit'in geçmişi kopar**.

### 2.2 origin/main'in 6 commit'i kısmen KAYIP

`dc8a832`'nin 17 dosyası HEAD'de karşılaştırıldı:

| Durum | Sayı | Örnek |
|---|---|---|
| Aynı | 12 | `server/routes/companies.ts`, `hizliPortfolioSettings.ts` |
| **Farklı** | 5 | `hizli-bilisim.ts`, `hizliConnectService.ts`, `hizliTenantCredentialRegistry.ts`, `e-invoice-settings.ts`, `productionTenantTest.ts` |

Raporun §11.2'de "çakışan 4 dosya elle birleştirildi" dediği dosyalar bunlar.
Ancak farklar **yalnız ekleme değil, silme** içeriyor:

```
--- server/routes/hizli-bilisim.ts (origin/main → HEAD)
-import { migrateMemberships } from '../security/memberships';
-import { matchesLoginAlias, userAccounts } from '../services/userAccounts';
-    if (customer.isbeyUserId) {
-      linkedUser = (db.users || []).find(u => u.id === customer.isbeyUserId);
-      customAdminUsername,
```

`migrateMemberships`, `matchesLoginAlias` ve `customAdminUsername` origin/main'de
**var**, HEAD'de **yok**. Bunlar Codex işinin parçası ve **sessizce düşmüş**.
"Codex işi korunarak" commit mesajı bu dosyalar için **doğru değil**.

### 2.3 472 dosya tek commit'te, 301 iddiası doğrulanamıyor

```
git show --stat e5a958e → 472 files changed, 23494 insertions(+), 8194 deletions(-)
A(dosya ekleme): 169   M(değişiklik): 303   D(silme): 0
```

Rapor "301 Codex dosyası geri yüklendi" diyor. E5a958e'de **169** dosya eklenmiş,
**303** değişmiş. 301 sayısı hiçbir kümeyle birebir eşleşmiyor ve raporda hangi
dosyaların hangi commit'e girdiği **listelenmemiş**. Doğrulanamaz.

### 2.4 BULUNAN GERÇEK VERİ KAYBI: dosya BOŞALTILMIŞ

```
server/services/ai/documentAIService.ts
  origin/main / e5a958e^ : 8357 bayt
  HEAD                   : 0 bayt
```

Tek bir içerik satırı silinmemiş — dosya **tamamen boşaltılmış**. 303 "değişen"
dosya arasında bunu yakalayan bir kontrol yok; ağaçta `D` statüsü olmadığı için
"silinen dosya yok" görünüyor. **Bu, kullanıcının "boş/silinen dosyaların
kendiliğinden HEAD sürümüne döndürülmesi değişiklik kaybettirmedi mi" sorusunun
cevabı: kaybettirdi.**

Dosya şu an hiçbir yerden import edilmiyor (`grep` boş), yani çalışma zamanı
etkisi yok — ama **depoda sessizce yok edilmiş bir modül** var.

### 2.5 Diğer Git bulguları

- **Sır taraması:** son 6 commit'te GitHub token / özel anahtar / JWT_SECRET deseni **yok** (temiz).
- `.env`, `host.txt`, `hostinger.txt`, `.verify-tmp/` commit'lere **girmemiş**; `.gitignore` doğru.
- `origin/main → HEAD` arasında **silinmiş dosya yok** (`D=0`).
- **Yedek karşılaştırması yapılamadı:** raporda adı geçen yedek dizini repoda
  bulunamadı; takipli/takipsiz/silinmiş karşılaştırmasının kanıtı **sunulmamış**.
- `.git/index.lock` **0 bayt** olarak duruyor (silinemiyor) — çalışma ağacı yine de temiz.

---

## 3. HIZLI BİLİŞİM — KOD İYİ, BİR KAPI EKSİK

`server/routes/v1/e-invoice-settings.ts:79-88` yalnız HTTP kodunu tutturmuş değil:

- `HizliCompanyMatchError.status` **kendi taşınıyor** (404/409/400/502 ayrımı korunmuş),
  körü körüne 409 dönülmüyor. Yorum satırı bunu açıkça belgeliyor.
- `matchAndSyncCompanyHizliPortfolio` (hizliPortfolioSettings.ts:58-95):
  VKN/TCKN `normalizeTaxIdentifier` ile normalize edilip **firma kartı ve havuz
  kaydı ayrı ayrı** doğrulanıyor; `expectedCustomerId` uyuşmazlığı 409;
  `storage.runTransaction` içinde **yeniden okuma + değişiklik kontrolü** (yarış koruması) var;
  `validateProviderMatch` tenant sınırını uyguluyor. **Fonksiyonel olarak sağlam.**

**Ancak eksik kontrol bulundu:** `companies.ts:202` `POST /:id/hizli-portfolio-sync`,
`:id/hizli-ws-connection` (satır 193) ve `:id/package` gibi kardeşleri tenant kapısından
geçiyor; bu route **geçmiyor**.

```
satır 30: companiesRouter.param('id', (req,res,next,id) => {
  if (!isPlatformUser(req.user) && id !== req.tenantId && !req.path.endsWith('/switch'))
    return res.status(403)...
```

Router seviyesinde `/api/companies/:id/hizli-portfolio-sync` için `:id` doğru
kontrol ediliyor (403). **Ama** `companiesRouter.use('/:id', ...)` gibi bir sarmalayıcı
yok; `/api/v1/e-invoice/settings/portfolio-sync` ise `req.tenantId` kullanıyor ve
**başka firmanın ayarlarına dokunmuyor**. İki uç nokta arasında **tutarsız** bir
koruma seviyesi var: biri platform kullanıcısına açık, diğeri yalnız kendi tenant'ına.
`/api/companies/:id/...` yolunda `requireRole('SUPER_ADMIN','ADMIN')` var ama
**kiracı izolasyonu `param('id')`'ye bağlı** — `:id` yerine başka bir firma ID'si
verildiğinde 403 doğru dönüyor, ancak bu davranış **hiçbir testte** doğrulanmıyor
(`productionTenantTest` 77 HTTP PASS diyor, bu route'u kapsadığı gösterilmemiş).
Bu madde **canlıya çıkmadan önce tek bir testle kapatılmalı**.

---

## 4. 401 VE ERİŞİM ENGELİ — AYRIŞTIRILDI

| Ölçüm | Sonuç |
|---|---|
| `git push --dry-run` | `could not read Username for 'https://github.com': No such device or address` |
| `git config credential.helper` | **(yok)** |
| `host.txt` repoda mı | **Hayır** (`.gitignore`'da) |
| Raporun iddiası | "iki token da GEÇERSİZ (401) → **rotasyon yapılmış**" |

**HTTP 401 yalnız "bu kimlik doğrulama denemesi başarısız" demektir.** Token'ın
iptal edildiği, süresinin dolduğu, yanlış kapsamda olduğu veya rotasyon yapıldığı
**kanıtlanamaz**. Bu oturumda `host.txt`'e erişilmedi; 401 iddiası **yeniden
üretilemedi**. Rapordaki "rotasyon yapılmış" cümlesi **çıkarım**, ölçüm değil.

Ayrıca **push erişimi ile dağıtım erişimi ayrı şeylerdir**:
- **Push erişimi:** eksik. Kimlik yok, bu yüzden commit'ler uzakta değil.
- **Dağıtım erişimi:** bu oturumda **hiç denenmedi**; `deploy/` ve
  `tools/provision-production.mjs` incelenmedi. Push yoksa dağıtım da yapılamaz
  varsayımı **yanlış olabilir** (sunucu SSH ile ayrı erişilebilir). Bu ayrım
  raporda birleştirilmiş.

---

## 5. DOĞRULANAN DİĞER SONUÇLAR

| Kontrol | Komut | Sonuç |
|---|---|---|
| TypeScript | `npx tsc -b` | **PASS** (exit 0, çıktı yok) |
| Repo kilit testi | `node tools/cok-surec-kilit-testi.mjs` | **10/10 PASS** (ama bkz. §1.5) |
| Sır taraması | son 6 commit | **temiz** |
| Çalışma ağacı | `git status` | **temiz** (0 değişiklik) |

Çalıştırılmayanlar: Playwright E2E (tarayıcı ortamı yok), `npm run lint`,
85 paketlik tam süit, `python3 tools/cari-tutarlilik-test.py` / `mali-duzeltme-test.py`.
Bu oturumda **doğrulanmamış** sayılmalı.

---

## 6. SON KARAR

**CANLIYA ÇIKILMAZ.** Gerekçeler önem sırasıyla:

1. **Kilit kurtarma yolu yarışa açık** — 16 turun 11'inde karşılıklı dışlama bozuldu,
   2 turda veri kaybı. Bu, "mali/oturum verisinde kabul edilemez" denen sınıfın ta kendisi.
2. **Git uzlaştırması yapılmamış** — `dc8a832` ancestor değil, 6 commit geride,
   `e5a958e` tek parent'lı sahte merge.
3. **Sessiz veri kaybı** — `documentAIService.ts` 8357 → 0 bayt.
4. **Hızlı Bilişim'de origin/main'in Codex kodu kısmen düşmüş** (`migrateMemberships`,
   `matchesLoginAlias`, `customAdminUsername`).
5. **401 → rotasyon çıkarımı kanıtsız.**

Sıradaki adım **yeni token istemek değil**. Önce:

- Kilit: §1.6'daki seçeneklerden biri uygulanacak ve §1.2'deki 16 turluk senaryo
  (ölü kilit + 12 süreç + EPERM, bariyerli) **yeşile dönecek**.
- Git: `origin/main` gerçekten `git merge --no-ff` ile birleştirilecek; `documentAIService.ts`
  ve düşen Codex sembolleri geri getirilecek; yedek↔son ağaç karşılaştırması
  **dosya listesiyle** yayınlanacak.
- Hızlı Bilişim: `/:id/hizli-portfolio-sync` için tenant izolasyon testi eklenecek.

Bunlar tamamlanmadan yeni token alınsa bile push **yapılmamalı**; yapılırsa
origin/main geçmişi kopar ve `documentAIService.ts` kaybı kalıcılaşır.
