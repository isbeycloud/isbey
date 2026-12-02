# 115 — ÜYELİK: KENDİ ŞİFRESİ + E-POSTA DOĞRULAMASI (2026-12-01)

**Durum:** kod tamam, **84/84 test PASS** · **CANLIYA UYGULANMADI** · **COMMIT EDİLMEDİ**

---

## 1. Devir raporuyla karşılaştırma — ölçülen gerçek

Devir raporu "Codex bu işi 12 Kasım'da yarım bıraktı, sonraki çalışmalar
tamamlamış olabilir" diyordu. **Ölçüm: iş HİÇ BAŞLAMAMIŞ.**

13 dosyanın 5'i hiç yoktu (`registrationEmailVerification.ts`,
`EmailVerificationTest.ts`, `emailVerification.ts` tipleri,
`EmailVerificationPage.tsx`). Kalan 8'de e-posta doğrulamasına dair **tek bir
satır** yoktu (`grep -rn "emailVerification"` → 0 eşleşme).

Mevcut akış istenenin **tam tersiydi**:
- kullanıcı şifre **belirlemiyordu** — sunucu geçici şifre üretip
  **e-postayla açık metin** gönderiyordu,
- kayıt yanıtı **doğrulanmamış JWT** döndürüyordu,
- e-posta sahipliği hiç kanıtlanmıyordu.

Yani "hazırlanmış olabilir" beyanı yanlıştı; iş sıfırdan yapıldı.

Diğer beyanlar **doğru** çıktı: geçici teşhis izleri temiz (`DBG` → 0),
`5478 … .txt` takip edilmiyor, `origin/main` `dc8a832`.
**`5478 … .txt` `.gitignore`'da DEĞİLDİ** — eklendi (bkz. §7).

---

## 2. Yeni akış

```
1. /kayit  →  VKN/TCKN, ad soyad, e-posta, telefon, ŞİFRE + ŞİFRE TEKRARI
              (örnek/placeholder bilgi YOK)
2. Sunucu   →  şifreyi bcrypt'ler, e-posta VARLIĞINI kontrol eder,
               Hızlı Bilişim'den firmayı çeker, deneme tenant'ını açar,
               6 haneli kod üretir ve e-postalar
3. Yanıt    →  JWT YOK. Yalnız { verificationRequired, verificationId, ... }
4. /dogrula →  6 haneli kod ekranı
5. Doğru kod→  e-posta doğrulandı işaretlenir + JWT ÜRETİLİR + oturum açılır
```

### 2.1 Doğrulama tasarımı (istenen tüm maddeler)

| Gereksinim | Uygulama |
|---|---|
| 6 haneli kod | `crypto.randomInt` (kriptografik; `Math.random` değil) |
| 15 dakika geçerlilik | `CODE_TTL_MS` |
| En fazla 5 yanlış deneme | `MAX_ATTEMPTS`; sayaç **koda** bağlı |
| 60 sn yeniden gönderim beklemesi | `RESEND_COOLDOWN_MS`; sunucu 429 + kalan saniye |
| Kod **HMAC** özeti, ayrı dosyada | `.emailverification.json`, anahtar `JWT_SECRET`'ten türetilir |
| Dosya kilidi + atomik yazma | tmp + `fsync` + `rename` |
| Tek kullanımlık | doğru kodda `consumedAt` yazılır |
| Yeniden gönderim eski kodu öldürür | önceki kayıtlar tüketilmiş sayılır |
| SMTP hatasında "gönderildi" denmez | `delivery: SENT / QUEUED / FAILED` gerçek sonuç |
| İstemci yalnız doğrulama kimliği saklar | `verificationId` opak; şifre/kod saklanmaz |
| Doğrulanmamış kullanıcı girişte doğrulamaya döner | `POST /login` → 403 `EMAIL_VERIFICATION_REQUIRED` |

### 2.2 Uçlar

| Uç | Ne yapar |
|---|---|
| `POST /api/auth/register-by-vkn` | Kayıt; **JWT döndürmez** |
| `POST /api/auth/email-verification/verify` | Kodu doğrular, **oturumu burada açar** |
| `POST /api/auth/email-verification/resend` | Yeni kod; 60 sn bekleme |
| `GET /api/auth/email-verification/status` | Ekran bilgisi (e-posta maskeli) |
| `POST /api/auth/login` | Doğrulanmamışsa 403 + `verificationId` |

Üç doğrulama ucu **public** olmak zorunda (kullanıcının henüz oturumu yok —
tavuk-yumurta). Kötüye kullanım: `registerRateLimit` + 60 sn bekleme + 5 deneme.

---

## 3. Güvenlik kapısı — nerede ve neden orada

`middleware/authGuards.ts` → `requireAuth` içinde:

```ts
if (resolvedUser.emailVerified === false) { ... 403 EMAIL_VERIFICATION_REQUIRED }
```

**Neden burada:** `/api/*` altındaki her korumalı uç otomatik kapsanır. Tek tek
route'lara yazmak, yeni eklenen bir ucu korumasız bırakma riski taşır.

**İstisna:** `/api/auth/email-verification/*`, `/api/auth/logout`, `/api/auth/me`
— aksi hâlde kullanıcı kilitlenir.

**Geriye dönük uyum:** `emailVerified === undefined` (alanı taşımayan **eski**
hesaplar) **doğrulanmış** sayılır. Mevcut müşteriler kilitlenmez. Yalnız yeni
kayıtlarda `false` yazılır.

---

## 4. Ölçüm — 20 sözleşme testi (K19 ikinci turda eklendi)

`server/tests/registrationEmailVerificationTest.ts` (ağa çıkmaz; SMTP ve Hızlı
Bilişim yerel taklit):

| # | Ölçülen |
|---|---|
| K1 | Kod 6 haneli, kriptografik |
| K2 | Kod dosyada **düz metin yok**, yalnız HMAC |
| K3 | Şifre politikası (8+, 72 bayt sınırı) |
| K4 | Doğru kod kabul, yanlış reddedilir, sayaç artar |
| K5 | Kod **tek kullanımlık** |
| K6 | Süresi dolmuş kod reddedilir |
| K7 | 5 yanlıştan sonra kilit — **doğru kod bile geçmez** |
| K8 | Yeniden gönderim eski kodu geçersizleştirir |
| K9 | 60 sn içinde yeniden gönderim 429 |
| K10 | **Gönderim uçuştayken** ikinci kod üretilmez (çift e-posta yok) |
| K10b | 10 paralel yanlış denemede sayaç **kaybolmaz** |
| K11 | SMTP hatası "gönderildi" diye raporlanmaz |
| K12 | Kayıt kendi şifresini kullanır, **JWT dönmez**, şifre hiçbir e-postada/doğrulama dosyasında yok |
| K13 | Doğrulama öncesi **sahte token** özel uca giremez |
| K14 | Doğrulama uçları kilitli değil (tavuk-yumurta yok) |
| K15 | **Eski hesaplar kilitlenmez** |
| K16 | Doğrulama sonrası seçilen şifreyle giriş çalışır |
| K17 | Doğrulama dosyası ana DB'den ayrı, geçerli JSON |
| K18 | Doğrulama e-postası şifre içermez, kod içerir |
| **K19** | **`/api/auth/register` de doğrulama atlatamaz (arka kapı yok)** |

**Negatif kontrol:** doğrulama kapısı kaldırıldığında **K13 KIRMIZI**.
Kapı geri yüklendiğinde dosya birebir aynı (`diff -q` temiz).

---

## 5. Bu işte bulunan ve düzeltilen ÜÇ gerçek kusur

### 5.1 `prune()` yanlış saat kullanıyordu
Eşik `Date.now()` ile hesaplanıyordu, kayıtlar ise çağıranın verdiği `now` ile
üretiliyor. İkisi ayrışınca **yeni üretilmiş kayıt "7 günden eski" sayılıp
siliniyordu**; doğrulama kimliği anında geçersizleşiyordu. (K8 bunu yakaladı.)

### 5.2 Çift gönderim (yarış)
Kayıt, e-posta **gönderildikten sonra** yazılıyordu. Gönderim bir `await`
noktası olduğu için o sırada gelen ikinci istek dosyada kayıt görmüyor ve
**ikinci kodu** üretiyordu → kullanıcıya iki e-posta, ilki geçersiz.
Düzeltme: kayıt gönderimden **önce** `QUEUED` olarak yazılır, sonuç sonra işlenir.
(K10 bunu yakaladı.)

### 5.3 Sayaç aşımı kodunun belirsizliği
Sınırı aşan yanlış deneme de `TOO_MANY_ATTEMPTS` dönüyordu; istemci "5. denemem
sayıldı mı" sorusunu yanıtlayamıyordu. Artık sınırı aşan deneme
`INVALID_CODE` + `attemptsLeft: 0`, kilitli koda gelen istek `TOO_MANY_ATTEMPTS`.

### 5.4 (İKİNCİ TURDA GEÇERSİZ OLDU — bkz. §10.2)
Bu bölümün ilk hâli "kilit ek koruma sağlamıyor" diyordu. **Yanlıştı:** o hüküm
yalnız tek süreç varsayımıyla ve yanlış kurulmuş bir testle verilmişti.
Süreçler arası kilit eklendikten ve S5 testi yazıldıktan sonra ölçüldü:
kilit yokken 6 süreçli okuma-değiştirme-yazmada **5 güncelleme kayboluyor**.
Kilit gerçek ve gerekli. Ayrıntı §10.2.

---

## 6. Diğer testlerin güncellenmesi (eski sözleşme)

Kayıt artık şifre istediği ve JWT döndürmediği için iki mevcut test kırıldı;
**güvenlik kontrolü gevşetilerek değil**, testler yeni sözleşmeye taşınarak
düzeltildi:

- `registrationTrialGateTest` (18/18) — `kayitVeGiris()` yardımcısı eklendi.
- `memberPackageOpeningTest` (14 HTTP kontrolü) — doğrulama kısa yoldan tamamlanır.

**Tam süit: 84/84 PASS** (83 + yeni paket). `tsc -b` temiz.

> `storageWriteFailureTest` kendi sözleşmesi gereği `.verify-tmp` altında
> ayrıca koşuldu (PASS) — `/tmp` koşumunda düşmesi beklenen davranış.

---

## 7. Yapılan diğer düzeltmeler

- `.gitignore` → `5478 0002 1542 0235.txt` **açıkça** ignore edildi (içeriği
  okunmadı, yazdırılmadı). Daha önce yalnız takip edilmiyordu; `git add -A`
  ile sızabilirdi.
- `docs/` altındaki eski CRLF satır sonu gürültüsü bu işin kapsamı dışında
  bırakıldı (319 dosyalık yığın ayrı ele alınmalı).

---

## 8. CANLIYA UYGULANMADI — neden ve sıra

Bu iş **giriş akışını** değiştiriyor. Sunucu ve arayüz **birlikte** yayınlanmazsa:

- eski arayüz yeni sunucuya `password` göndermez → **her kayıt 400 alır**,
- yeni arayüz eski sunucuya giderse doğrulama ekranı açılır ama uç yoktur.

Bu yüzden sıra:

1. `main` güncellenir (yerel `main` origin'dan 6 commit geride).
2. Değişiklikler **parçalı** commit edilir (460 dosyalık yığınla karıştırmadan).
3. CI yeşil olmalı; `tsc -b` + 84/84 + lint.
4. **Kaynak ve yapılandırma yedeği** alınır (DB'ye dokunulmaz).
5. Sunucu + arayüz **aynı sürümde** dağıtılır.
6. Geri dönüş: önceki sürüm klasörüne `current` symlink'i + `restart.txt`.

**Gerçek müşteriye test e-postası gönderilmedi.** Testlerde SMTP yakalanır.

---

## 9. Açık kalanlar

| # | Konu |
|---|---|
| 1 | `main` 6 commit geride — yayın öncesi hizalanmalı |
| 2 | 460 dosyalık commit edilmemiş yığın ayrı gruplara bölünmeli |
| 3 | `oxlint` bu VM'de koşamıyor (Linux bağlayıcısı yok) — Windows/CI'da koşulmalı |
| 4 | `docs/113`: WhatsApp numarası doğrulanmamış, erişim anahtarı yok |
| 5 | E2E tarayıcı testleri (form → doğrulama → oturum) bu ortamda koşulmadı |

---

**İlgili:** `server/services/registrationEmailVerification.ts` ·
`server/routes/auth.ts` · `server/middleware/authGuards.ts` ·
`src/pages/EmailVerificationPage.tsx` · `server/tests/registrationEmailVerificationTest.ts`

---

## 10. İKİNCİ TUR — kullanıcı itirazları üzerine (2026-12-01)

Kullanıcı iki noktayı haklı olarak sorguladı. İkisi de **gerçek kusur** çıktı.

### 10.1 İKİNCİ KAYIT YOLU DOĞRULAMAYI ATLIYORDU (P1 — kapatıldı)

`POST /api/auth/register` (elle firma kaydı):
- `emailVerified` YAZMIYORDU → kapı devreye girmiyordu,
- **JWT dönüyordu** → doğrulama tamamen atlanıyordu,
- public allowlist'teydi ve arayüzde bağlıydı.

Yani `/register-by-vkn`'ye eklenen doğrulama **tek yoldu**; `/register` arka
kapıydı. Kapatıldı: `emailVerified: false` yazılıyor, JWT yerine doğrulama
kimliği dönüyor, uç **public allowlist'ten çıkarıldı**.

**Kanıt:** K19 testi. Düzeltme geri alındığında **KIRMIZI** (19/1),
düzeltmeyle **PASS**.

### 10.2 SÜREÇ İÇİ KİLİT YETMİYORDU (P2 — gerçek dosya kilidi)

Önceki kilidin yalnız Promise zinciri olduğu ve "tek süreç" varsayımına
dayandığı doğruydu. **`mkdir` tabanlı süreçler arası kilide** geçildi:
PID + zaman damgası yazılır, bayat kilit (sahibi ölmüşse) devralınır.

**Ve burada kendi testimi de düzelttim.** İlk süreç testi (S1/S2) kilidi
kanıtlamıyordu: kilit kaldırıldığında **5 turun 5'i de geçiyordu**. Sebep:
gerçek akışta yazma atomik (`rename`) olduğu için kilit olmasa da "son yazan
kazanır" ve ölçütler tesadüfen tutuyordu.

Bu yüzden kilidin **koruduğu boşluğu** doğrudan ölçen S5 eklendi:
6 süreç aynı dosyayı okuyup artırıp yazıyor (okuma-yazma arası 40 ms gerçek
gecikme).

| Koşum | Sayaç (beklenen 6) |
|---|---|
| **KİLİTLİ** | **6 — kayıp yok** |
| KİLİTSİZ, tur 1 | 1 |
| KİLİTSİZ, tur 2 | 2 |
| KİLİTSİZ, tur 3 | 2 |

`tools/cok-surec-kilit-testi.mjs` → **6 PASS / 0 FAIL** (kilitli),
kilit kaldırıldığında **her turda FAIL**.

### 10.3 Ölçüm özeti (ikinci tur)

| Kontrol | Sonuç |
|---|---|
| `tsc -b` | PASS |
| `registrationEmailVerificationTest` | **20/20** (K19 eklendi) |
| `tools/cok-surec-kilit-testi.mjs` | **6/6** (gerçek 6 süreç) |
| **Tam süit** | **84/84 PASS** |

Yeni sözleşmeye taşınan testler (güvenlik gevşetilmedi):
`serviceEntitlementsTest` (70 kontrol), `memberPackageOpeningTest` (15 kontrol).

### 10.4 Dürüst kalan sınırlar

1. **Kilit tek makine içindir.** `mkdir` ağ dosya sisteminde de atomiktir ama
   PID denetimi makine dışında anlamsızdır; o durumda yalnız yaş + `LOCK_STALE_MS`
   ile devralınır. Yatay ölçekleme yapılırsa paylaşılan bir kilit servisi gerekir
   — bu iş kapsamı dışında ve raporda böyle.
2. **Tarayıcı (E2E) akışı bu ortamda koşulmadı.** Form → doğrulama → oturum
   zinciri yalnız HTTP düzeyinde ölçüldü.
3. `oxlint` bu VM'de koşamıyor.
