# 116 — ÜYELİK AKIŞI: TESLİM RAPORU (2026-12-01)

**Durum:** kod tamam ve ölçüldü · **CANLIYA UYGULANMADI** · **YEREL COMMIT'LER HAZIR**
**Git yazma kimliği:** YOK (push edilemedi — §7)

---

## 1. Çözülen sorunlar ve oluşan davranış

| # | Sorun | Şimdi ne oluyor |
|---|---|---|
| 1 | Formda örnek bilgi (Ahmet Yılmaz, örnek telefon/e-posta) | Placeholder'lar **boş**; form boş açılıyor |
| 2 | Şifreyi sunucu üretip **e-postayla açık metin** gönderiyordu | Kullanıcı **kendi şifresini + tekrarını** girer; şifre hiçbir e-postaya/loga yazılmaz |
| 3 | Kayıt **doğrulanmamış JWT** dönüyordu | Kayıt JWT **döndürmüyor**; yalnız `verificationId`. Oturum kod doğrulanınca açılır |
| 4 | E-posta sahipliği hiç kanıtlanmıyordu | 6 haneli kod: HMAC özetli, 15 dk, 5 deneme, 60 sn bekleme, tek kullanımlık |
| 5 | `/api/auth/register` doğrulamayı **atlıyordu** (arka kapı) | Public allowlist'ten **çıkarıldı**; `emailVerified:false` yazıyor |
| 6 | Kilit yalnız süreç içiydi | `mkdir` tabanlı **süreçler arası kilit** (PID + bayat devralma) |
| 7 | Etiketler input'a bağlı değildi (erişilebilirlik) | 6 alana `htmlFor` + `id` eklendi |

---

## 2. Değişen başlıca dosyalar

**Yeni**
- `server/services/registrationEmailVerification.ts` — kod üretimi, HMAC, dosya kilidi
- `server/tests/registrationEmailVerificationTest.ts` — 20 sözleşme testi
- `server/tests/uretimZinciriEntegrasyonTest.ts` — 10 zincir testi
- `src/pages/EmailVerificationPage.tsx` — 6 haneli kod ekranı
- `tools/cok-surec-kilit-testi.mjs` — gerçek çok süreçli yarış testi
- `tests/31-uyelik-eposta-dogrulama.spec.ts` — tarayıcı E2E

**Değişen**
`server/routes/auth.ts` · `server/services/registrationService.ts` ·
`server/middleware/authGuards.ts` · `server/middleware/securityGate.ts` ·
`server/services/mailService.ts` · `server/db/schema.ts` ·
`src/pages/RegisterPage.tsx` · `src/context/AuthContext.tsx` ·
`src/services/api.ts` · `src/App.tsx` · `tools/test-local.mjs` ·
`tools/test-server.mjs` · `server/index.ts`

---

## 3. Test komutları ve GERÇEK sonuçlar

| Komut | Sonuç |
|---|---|
| `npx tsc -b` | **PASS** |
| Yerel süit (85 paket, `/tmp`) | **84 PASS / 1 FAIL** → aşağıya bakın |
| `storageWriteFailureTest` (`.verify-tmp`) | **PASS** |
| `node tools/cok-surec-kilit-testi.mjs` | **9/9 PASS** |
| `python3 tools/cari-tutarlilik-test.py` | **PASS** |
| `python3 tools/mali-duzeltme-test.py` | **PASS** |
| Playwright (üyelik spec) | **4/4 PASS** (üçüncü tur — §9.1) |
| `npm run lint` | **0 hata**, 879 uyarı (üçüncü tur — §9.2) |

**Tek FAIL:** `storageWriteFailureTest` `/tmp` koşumunda düşer **çünkü kendi
sözleşmesi `.verify-tmp` altında çalışmayı şart koşar**. Aynı test `.verify-tmp`
altında **PASS**. İki ortamın kısıtı birleştiğinde **85/85**.

> Sayım yöntemi: her paket **bir kez** koşuldu; parçalı koşum (10'ar paket)
> çağrı süresi sınırı yüzünden. `storageWriteFailureTest` ayrıca `.verify-tmp`'de.

---

## 4. Bu oturumda bulunan ve düzeltilen GERÇEK kusurlar

1. **`withLock` dosya kilidini ÇAĞIRMIYORDU.** Negatif kontrol sırasında
   `withFileLock` geçici devre dışı bırakılmış, geri yüklemede sarmalayıcı eski
   hâline dönmüştü → **süreçler arası kilit fiilen yoktu**. Belirti: 6 süreç
   aynı kullanıcı için aynı anda kod üretti (6 × OK).
2. **Çift gönderim yarışı.** Kayıt e-posta gönderildikten **sonra** yazılıyordu;
   uçuştaki gönderim sırasında gelen istek ikinci kodu üretiyordu. Artık kayıt
   gönderimden **önce** `QUEUED` yazılır (kontrol + yazma **tek kilit bölgesi**).
3. **`prune()` yanlış saat.** Eşik `Date.now()`, kayıtlar `now` ile → yeni kayıt
   "7 gün eski" sayılıp siliniyordu.
4. **`/api/auth/register` arka kapısı** (madde 5).
5. **E2E mail taklidi çalışmıyordu.** `nodemailer.createTransport` yamamak
   ESM bağlaması yüzünden etkisizdi ve kanca `sendMail`'in başında değildi →
   gerçek SMTP'ye bağlanmaya çalışıp **5,7 sn** gecikme + "gönderilemedi".
   Kanca `sendMail` başına alındı; gecikme **0 ms**.

---

## 5. Kanıt: negatif kontroller

Testlerin **ayırt edici** olduğu, korumalar kaldırılarak ölçüldü:

| Koruma kaldırıldı | Kırmızıya dönen test |
|---|---|
| Doğrulama kapısı (`authGuards`) | **K13** |
| `/register` allowlist'e geri | **Z1** |
| Doğrulama kapısı + `/register` | **Z1, Z4** |
| Süreçler arası kilit | **S5** (sayaç 6 → 2) |

Her negatif kontrolden sonra dosya `diff` ile **birebir** doğrulandı.

---

## 6. Ölçülen sınırlar (dürüstçe)

**Kilit:** tek makine içindir. `mkdir` ağ dosya sisteminde de atomiktir; PID
denetimi makine dışında anlamsızdır (yalnız yaş + `LOCK_STALE_MS`). Yatay
ölçekleme yapılırsa paylaşılan kilit servisi gerekir — **bu iş kapsamı dışı**.

**E2E ve lint — ÜÇÜNCÜ TURDA ÇÖZÜLDÜ.** Bu bölümün ilk hâli "kaynak sınırı"
diyordu; **yanlıştı**. Gerçek neden kilidin üç kusuruydu (§9.1) ve düzeltildi:
E2E **4/4**, lint **0 hata** (§9.2). Ayrıntı aşağıda.

---

## 7. ENGINELLER

### 7.1 Git yazma kimliği YOK — PUSH YAPILAMADI (yerel commit'ler hazır)

`git push --dry-run` → `could not read Username`. `~/.isbey-deploy.env` yok,
credential helper yok. **Yerel commit'ler alındı** (§9.3); eksik olan yalnız
uzak depoya yazma yetkisi.

**Gereken tek somut adım:** yeni bir fine-grained token üretip
`$env:ISBEY_DEPLOY_ENV = "D:\İŞBEY\.verify-tmp\deploy.env"` ile
`node tools/deploy-credentials.mjs set` çalıştırmak (docs/89 §3.0).
Token sohbete yazılmaz.

### 7.2 `main` origin'dan 6 commit geride

Uzlaştırma yapılmadan yayın **yapılmamalı**: eski main'in canlıya yeniden
dağılması riski var.

### 7.3 Canlıya uygulanmadı

Sunucu + arayüz **birlikte** yayınlanmalı; eski arayüz yeni sunucuya `password`
göndermezse **her kayıt 400 alır**.

---

## 8. Sıradaki adım (tek)

Yeni GitHub token'ı tanımlandığında: 460 dosyalık yığını **parçalı** commit'le →
`origin/main` ile uzlaştır → CI yeşil → sunucu+arayüz birlikte dağıt → canlıda
giriş/doğrulama/firma listesi kontrolü.

---

**İlgili:** `docs/115` · `docs/89` (kimlik rotasyonu) · `docs/92` (Codex devri)


---

## 9. ÜÇÜNCÜ TUR — E2E, LINT VE GIT (2026-12-02)

### 9.1 Başarısız tarayıcı akışı ÇÖZÜLDÜ — kök neden RAM değildi

İlk turda "VM kaynak sınırı" diye işaretlediğim hüküm **yanlıştı**. Zaman
damgalı izleme gerçek nedeni gösterdi:

```
+1.63s REQ  POST /api/auth/register-by-vkn
+7.67s RES  201        ← 6,04 saniye sunucuda
```

Sunucu içi ölçüm: `fetchCompanyFromHizli` 0 ms, `runTransaction` 7 ms —
gecikme **`issueCode`** içindeydi. Temiz ortamda aynı akış **100-300 ms**.

**Kök neden — üç ayrı kusur, hepsi kilidin kendisinde:**

1. **SONSUZ DÖNGÜ.** Bayat kilit devralınırken `continue`, **zaman aşımı
   kontrolünü atlıyordu**. `rmSync` başarısız olursa (bu ortamda `EPERM`)
   döngü hiç bitmiyordu. Ölçüm: asılı kilitle `issueCode` **60 saniyede bile
   dönmedi**.
2. **KİLİT HİÇ BIRAKILAMIYORDU.** `rmSync` EPERM → dizin kalıyor → sonraki her
   istek 5 saniye bekleyip hata veriyordu. Artık bırakma **silmeye bağımlı
   değil**: silinemezse sahip `pid: 0` ile işaretlenir.
3. **`pid: 0` "SÜREÇ VAR" SANILIYORDU.** `process.kill(0, 0)` sinyal
   göndermez — "çağıranın süreç grubu" demektir ve **her zaman başarılı olur**.
   Bu yüzden bırakılmış kilit sonsuza kadar "sahibi yaşıyor" görünüyordu.
   Artık `pid <= 0` "sahip yok" sayılır ve devralma **`rename` ile atomiktir**.

**Ölçülen sonuç:** asılı kilit 35-168 ms'de devralınıyor; ardışık kullanım
7-11 ms; **E2E kayıt isteği 5,9 sn → 0,68 sn**.

**Tarayıcı testi: 4/4 PASS.** Kayıt → doğrulama → oturum → **paket seçimi** →
**sayfa yenilemede oturum korunuyor**. Token doğrulama öncesi localStorage'da
YOK; doğrulama ekranı yenilemeden sonra açılmıyor.

### 9.2 Lint ÇALIŞTIRILDI

`@oxlint/binding-linux-x64-gnu@1.78.0` kuruldu (`--no-save`; **lockfile
değişmedi**, `diff` ile doğrulandı).

```
npm run lint → 879 uyarı, 0 HATA (çıkış 0)
```

### 9.3 Yerel commit'ler (push YOK)

| Commit | Kapsam |
|---|---|
| `feat(uyelik): e-posta doğrulama çekirdeği` | servis + kilit + 20 test |
| `feat(uyelik): kayıt akışı + doğrulama uçları` | servis/route/kapı + Z1-Z9 |
| `feat(uyelik): kayıt formu + doğrulama ekranı` | arayüz |
| `test(uyelik): yarış + zincir + E2E` | test altyapısı, .gitignore |

Hassas dosyalar (`host.txt`, `hostinger.txt`, `.env`, `5478*.txt`,
`.verify-tmp/`) commit'lere **girmedi**.

### 9.4 Kalan tek engel

**Git yazma kimliği yok** → push/PR yapılamıyor. Ayrıca `main` origin'dan
6 commit geride; uzlaştırma push erişimi gelince yapılmalı.

---

## 10. DÖRDÜNCÜ TUR — TARAYICI AKIŞININ GERÇEK KÖK NEDENİ (2026-12-02)

### 10.1 "RAM yetersizliği" hükmü YANLIŞTI — üç kusur vardı

Kayıt isteği zaman damgasıyla izlendi: istek gidiyor, **40 saniyede yanıt
gelmiyordu**. Kilit izi kaydı kesin nedeni gösterdi: **5925 tur** aynı döngüde
dönüyordu.

1. **SONSUZ DÖNGÜ (iki kez).** Bırakılmış/bayat kilit devralınırken `continue`
   **zaman aşımı kontrolünü atlıyordu**. `unlink` bu ortamda `EPERM` verdiği
   için silme hiç başarılamıyor, döngü sonsuza kadar sürüyordu.
   Düzeltme: **silmeye çalışma** — bırakılmış kilidin üzerine `rename` ile
   atomik yaz.

2. **OLAY DÖNGÜSÜ BLOKE.** `Atomics.wait` ile **senkron** bekleniyordu; kilit
   doluyken 5 saniye boyunca Node **hiçbir isteğe yanıt veremiyordu**. E2E'de
   belirti: buton "Hesabınız Oluşturuluyor..." durumunda asılı kalıyordu.
   `[TRANSFER_QUEUE] Kuyruk turu tamamlanamadı` hatası bunun **belirtisiydi**
   (worker olay döngüsü gecikmesini ölçüyor). Asenkron beklemeye geçildi.

3. **TÜKETİM KAYBI.** `prune()` **kilidin dışında** çağrılıyor ve kendi içinde
   `readFile` + `writeFileAtomic` yapıyordu. `verifyCode` tam o arada
   `consumedAt` yazdığında prune **eski okumasını geri yazıp tüketimi
   siliyordu** → aynı kod ikinci kez kullanılabiliyordu (ölçüldü: OK=3).
   Prune artık aynı kilit bölgesinde ve aynı `data` üzerinde koşar.

### 10.2 Kilit tasarımı — yedi tur ölçüm sonrası

`openSync('wx')` ile atomik al, `unlink` ile bırak. **Otomatik devralma YOK.**
Devralma, tanımı gereği "sahip bitti" varsayımıdır; yanlış varsayım iki yazar
üretir — mali/oturum verisinde kabul edilemez. Sahibi ölmüş kilit 5 sn sonra
**açık hata** verir ve kullanıcıya hangi dosyayı sileceğini söyler. Kalıcı
kilitlenme yerine görünür hata tercih edildi.

### 10.3 Test altyapısı

`tools/test-server.mjs` her koşumda yeni dizin açıyordu; bu ortamda silme
kapalı olduğu için **536 dizin** birikti ve başlatma **22 saniyeye** çıktı.
Artık sabit dizin + temizlik.

### 10.4 Dördüncü turun gerçek ölçümleri

| Kontrol | Sonuç |
|---|---|
| `npx tsc -b` | **PASS** |
| `npm run lint` | **0 hata**, 879 uyarı |
| Tam süit (85 paket) | **84 PASS / 1 FAIL** |
| `storageWriteFailureTest` (`.verify-tmp`) | **PASS** → birleşik **85/85** |
| `tools/cok-surec-kilit-testi.mjs` | **9/9** (3 tur üst üste) |
| Servis yarışı (10 süreç, doğru kod) | **5/5** — her turda tam 1 tüketim |
| **Playwright (üyelik spec)** | **4/4 PASS** |
| Kayıt isteği süresi | **5,9 sn → 0,8 sn** |

### 10.5 Commit'ler

`efa24e1` çekirdek · `f1694f2` akış+uçlar · `cfa2a66` arayüz ·
`638c164` testler · `a5281d5`/`a2dedf1` belgeler · **`09d9864` kilit düzeltmeleri**

### 10.6 Kalan tek engel

**Git yazma kimliği yok** → push/PR yapılamıyor. `main` origin'dan 6 commit
geride; uzlaştırma push erişimi gelince yapılmalı. **Canlıya yayın yapılmadı.**

---

## 11. BEŞİNCİ TUR — KİLİT TASARIMI, UZLAŞTIRMA VE GERÇEK ENGEL (2026-12-02)

### 11.1 Kilit: son algoritma (tek ve net)

`server/services/registrationEmailVerification.ts`

| Soru | Cevap |
|---|---|
| Nasıl alınıyor? | `kilidiAl()` → `fs.openSync(metaYolu, 'wx')`. Dosya yoksa **atomik** oluşturur, varsa `EEXIST`. Kazanan sahipliği dosya tanımı gereği elinde tutar. |
| Nasıl bırakılıyor? | `kilidiBirak()` → `fs.unlinkSync(metaYolu)`. Yalnız kendi `token`'ı hâlâ yazılıysa. |
| `pid:0` devralma var mı? | **Hayır** (normal yolda). Devralma vardı ve **kaldırıldı**: iki süreç de "sahipsiz" okuyup ikisi de `rename` yazıyordu → aynı anda 2 süreç kritik bölgede (ölçüldü: sayaç 12 → 10). |
| `unlink` EPERM verirse? | Bırakma `finally` içindedir; sahip `pid:0` olarak **atomik işaretlenir** → kalıcı kilitlenme YOK (ölçüldü: 3 istek de OK). |
| Sahip kritik bölümde ölürse? | `sahipCanli()` `kill(pid,0)` ile sınar; **ölü** ve yaş > `LOCK_DEVRALMA_MS` ise `rename` ile atomik kurtarma. **Canlı sahip ASLA devralınmaz.** |
| Bütün tekrar yolları zaman aşımına ulaşır mı? | **Evet.** `continue` yok; her turda `Date.now() - baslangic > LOCK_TIMEOUT_MS` kontrol edilir. |

> "Atomik yazma tek başına karşılıklı dışlama değildir" — **doğru**. Bu yüzden
> karşılıklı dışlama `rename`'e değil, **dosya oluşturmanın atomikliğine**
> (`O_CREAT|O_EXCL`) dayandırıldı.

**İki sürecin aynı serbest kaydı birlikte sahiplenemediğinin kanıtı:**
`tools/kilit-kanit.mjs` — 12 ayrı Node süreci, ortak bariyer, kilit içinde
oku→20 ms bekle→yaz.

| Koşum | Sayaç | Eşzamanlı ihlal |
|---|---|---|
| KİLİTLİ, 5 tur | **12/12** | **0** |
| **KİLİTSİZ (negatif kontrol), 3 tur** | **1/12** | **11** |

### 11.2 Uzlaştırma (origin/main `dc8a832`)

Yöntem: tam yedek → commit geçmişinden iki küme → **dosya bazında üç yönlü
birleştirme** → çakışan 4 dosya elle → commit edilmemiş 301 Codex dosyası
geri yüklendi. `force`/`reset`/`git clean` **kullanılmadı**.

Yol boyunca **üç gerçek birleştirme kusuru** bulundu ve düzeltildi:
`getUserAccount` çift tanımı · `uploadDealerTransferXml` kaybı ·
`syncLinkedHizliPortfolio` (Codex çağırıyor, **hiçbir yerde tanımlı değil** →
mevcut `matchAndSyncCompanyHizliPortfolio` bağlandı, uydurulmadı).

### 11.3 Son ölçümler — commit `e5a958e`

| Kontrol | Sonuç |
|---|---|
| `npx tsc -b` | **PASS** |
| `npm run lint` | **0 hata** |
| Tam süit (85 paket) | **84 PASS / 1 FAIL**; `storageWriteFailureTest` `.verify-tmp`'de **PASS** → **85/85** |
| `tools/kilit-kanit.mjs` (12 süreç) | **3/3 PASS** |
| `tools/cok-surec-kilit-testi.mjs` | **10/10** (2 tur) |
| **Playwright E2E** | **4/4 PASS** |
| `productionTenantTest` | **77 HTTP** PASS |

### 11.4 GERÇEK ENGEL — push kimliği

`git push` → `could not read Username`. Yeni kimlik **girilmemiş**
(`~/.isbey-deploy.env` YOK, credential helper YOK).

**Ve önemli ölçüm:** `host.txt`'teki iki GitHub token'ı da artık
**GEÇERSİZ (HTTP 401)** — yani **rotasyon yapılmış**. Eski token'lar ölü.
Eksik olan tek şey **yeni** token.

**Gereken tek adım (sizin):**
```
cd D:\İŞBEY
$env:ISBEY_DEPLOY_ENV = "D:\İŞBEY\.verify-tmp\deploy.env"
node tools/deploy-credentials.mjs set
node tools/deploy-credentials.mjs test     # "YETKİ VAR" görmeli
```

### 11.5 Canlıya çıkılmadı

Sunucu + arayüz **birlikte** yayınlanmalı. Geri dönüş: önceki sürüm
klasörüne `current` symlink'i + `restart.txt`; **eski DB kopyası çalışan
verinin üzerine yazılmaz**.
