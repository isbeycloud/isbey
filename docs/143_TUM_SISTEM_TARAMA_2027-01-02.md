# Tüm Sistem Taraması — Bulgular ve Düzeltmeler (2027-01-02)

> Kapsam: güvenlik/RBAC/tenant, muhasebe bütünlüğü, ön yüz–arka yüz sözleşmesi,
> dürüstlük (sahte başarı) taraması. Yöntem: kod kanıtı + izole yerel süitler.
> Bu turda **push yapılmadı**; değişiklikler yerel commit'tedir.

---

## 1. Düzeltilen kesin bulgular

### F1 — Legacy kasa/banka uçlarında rol/izin kapısı yoktu · KRİTİK
`server/routes/cash.ts` ve `banks.ts` yalnız `requireAuth + resolveTenant`
kullanıyordu. Oturumlu herhangi bir firma kullanıcısı (izleyici dahil) kasa/
banka hareketi yazabiliyordu; dönem kilidi de uygulanmıyordu.
**Düzeltme:** router seviyesinde okuma (`cash.view`/`bank.view`/`reports.view`)
ve yazma (`cash.create`; bankada `bank.create|cash.create`) kapıları; her yazma
yolunda `assertPeriodOpen`; belge numaraları transaction içinde
(`nextSequenceInTransaction`). Reddedilen hareket bakiyeyi değiştirmez.

### F2 — Dönem kilidi kapsama boşlukları · KRİTİK
Kilit yalnız fatura/giderdeydi. Kasa, banka, personel ödemesi, çek/senet
(cari fişi dahil), cari fişi ve `FinancialTransactionService` kilitli döneme
yazabiliyordu.
**Düzeltme:** yukarıdaki yolların tamamına `assertPeriodOpen` (kilitli döneme
yazım → 409 `PERIOD_LOCKED`, hiçbir kayıt yazılmaz). Çek/senet durum değişikliklerinde tahsilat, ödeme,
ciro ve karşılıksız işlemleri dönem kilidine tabidir. Karşılıksız işleminde
kasa hareketi olmasa bile yevmiye fişi oluşur. Kilit denetimi ile fiş aynı
işlem tarihini kullanır. Regresyon testi kilitli ayda çek ve yevmiyenin
değişmediğini, açık ayda tek fiş oluştuğunu doğrular.
`FinancialTransactionService` ayrıca kendi transaction'ı içinde çalışır
(hata → tam geri alma) ve iptal de dönem kilidine tabidir.

### F3 — Form tasarımları: modül kapısı, firma kapsamı, kimlik kaynağı · YÜKSEK
`/api/form-designs` yalnız genel kimlik doğrulamasından geçiyordu (rol/izin
yok); kayıtlar firmasızdı; `createdBy`, `x-user-id` başlığından alınıyordu;
PUT gövdeden `tenantId/isBuiltIn/version/createdBy` devralabiliyordu.
**Düzeltme:** `moduleGate('ayarlar')` + okuma `company.view` / yazma
`company.update`; kayıtlara eklemeli `tenantId`; sahiplik alanı olmayanlar
paylaşılan (built-in/eski) sayılır — bunları yalnız platform yöneticisi
değiştirebilir/silebilir; yazma alanları beyaz listeyle; `createdBy` oturumdan.

### F4 — Bayi uçları platform kapısızdı · YÜKSEK
`/api/v1/dealer/*` (eski) hiç kapısız; `/api/v1/dealers/*` yalnız
`requireAuth` ile açıktı ve `resolveCurrentDealerId` ilk bayiye düşüyordu.
Firma kullanıcısı bayi oluşturup komisyon onaylayabiliyordu.
**Düzeltme:** iki router da `requireRole(SUPER_ADMIN, ADMIN)` ile korunur
(ön yüz `dealers` guard'ı ile aynı kural).

### F5 — `/api/sync/batch` sahte SYNCED üretiyordu · YÜKSEK
`OFFLINE_SALE` için hiçbir kayıt yazmadan hazırda numara tüketip
`SYNCED` dönüyordu (dürüstlük kuralı ihlali; ön yüzde çağıran yok).
**Düzeltme:** kimlik + firma + `invoices.create` zorunlu; desteklenmeyen
çevrimdışı senkron dürüstçe 503 `OFFLINE_SYNC_UNAVAILABLE` döner, numara
tüketmez, kayıt yazmaz.

### F6 — İstek logları imzalı belirteçleri saklıyordu · ORTA
Kök logger `req.originalUrl`'i (sorgu dizgisi dahil) metrik listesine ve
stdout'a yazıyordu. Müşteri ekranı / belge paylaşımı / ödeme bağlantısı /
e-mutabakat belirteçleri günlük kayda girebiliyordu.
**Düzeltme:** `sanitizeRequestUrl` — sorgu atılır, imzalı belirteçler
maskelenir; monitoring, API-key denetim kaydı, kontör açıklama metni ve
hata işleyicisi aynı temizleyiciyi kullanır. Ayrıca bütün `console.log`
kalıntıları `console.warn`'a çevrildi; login başarısı satırından VKN çıkarıldı.

### F7 — `bank.view`/`bank.create` katalog dışıydı · ORTA
Kodlar registry'de tanımlıydı ama `PERMISSION_CATALOG`'da yoktu; rol ekranında
seçilemiyordu. Muhasebeci matrisi banka kodlarını taşımıyordu (legacy uçlarda
kapı olmadığı için fark edilmiyordu).
**Düzeltme:** iki kod katalog SONUNA eklendi (perm id kayması yok);
muhasebeciye `bank.view+bank.create`, dış müşavire ve izleyiciye yalnız
`bank.view` yazıldı. Registry matrisi buna göre güncellendi (accountant 20→24;
gelen belge 2 izni + banka 2 izni). Personel (employee) matrisine banka
yazma verilmedi — banka operatörü özel rolü (`test_bank_only` desenindeki
gibi) atama yoluyla alır.

### F8 — Kırılgan test fikstürleri · DÜŞÜK
- `transferStatementImportTest` geçersiz `VIEWER` platform rolü kullanıyordu
  (eşleme yok → employee slug'ına düşüyordu); geçerli `RAPOR` rolüne çevrildi.
- `lettersOfGuaranteeTest` geçmişe düşen bitiş tarihleri kullanıyordu
  (2027-01-01); geleceğe çekildi.
- `incomingDocumentAuthzTest` muhasebeci izin sayısını 22'de sabitliyordu; 24'e
  güncellendi.
- `negativeBalanceSettingsTest` doğrudan katman çağırdığı için yeni izin
  kapısında kullanıcı izinleri taşımıyordu; katman yardımcısına rol bazlı
  izinler eklendi.

### F9 — `server/test-hizli.ts` silindi · DÜŞÜK
Ortam yapılandırmasındaki tüm gizli anahtarları (`apiKey`, `secretKey`,
WS kullanıcı adı/parolası) düz metin basan el script'i kaldırıldı.
`tools/package-release.mjs`'deki dışlama kuralı zararsız olarak bırakıldı.

---

## 2. Doğrulama sonuçları (ölçüldü)

| Kontrol | Sonuç |
|---|---|
| Yeni regresyon süiti `systemScanSecurityIntegrityTest` | PASS |
| Tüm yerel süitler (147, parçalı koşum) | **PASS** |
| `.mjs` registry/matriks süitleri (3) | PASS |
| Python cari + mali kapıları | PASS |
| `tsc -b` typecheck | PASS |
| `oxlint` (895 dosya) | PASS — 0 hata (önceden var olan uyarılar sürüyor) |
| `vite build` | PASS |
| `npm audit --audit-level=high` | 0 vulnerability |

Not: Bu turda Playwright E2E koşulmadı (sandbox zaman sınırı). Tam yayın
kapısı (pre-push kancası) push anında yeniden koşar.

### Karşılıksız çek için ek doğrulama

Filtresiz koşumda 148 TypeScript ve 3 JavaScript süiti geçti (151/151).
Koşum değişiklikten önce başladı. Yeni regresyon testi ilk denemede kilitli
ay için 409 beklerken 200 aldı. Düzeltme sonrası bu testi içeren sekiz
ilgili süit yeniden çalıştırıldı ve tamamı geçti. TypeScript kontrolü ve
değişen iki TypeScript dosyasının lint kontrolü de geçti.

## 3. İlk tarama sonunda açık kalanlar (1 ve 3 için güncelleme aşağıda)

1. **Kalan `storage.getNextSequence` kullanımları** (`invoices.ts` duplicate/
   convert-return, `efatura.ts` toplu içe aktarım, `incoming*Service`):
   `update()` transaction draft'ını tanıdığı için transaction içinde çalışırsa
   güvenlidir; ancak her çağrı noktasının dolaylı olarak transaction içinde
   olduğunu ayrıca kanıtlamak gerekir. Bu turda dokunulmadı.
2. **`FinancialTransactionService` bütünlüğü:** metotlar artık transaction
   içinde; ancak `storage.save()` yerine transaction commit'i kullanılıyor.
   `getCustomerStatement` salt-okunur — dokunulmadı.
3. **Form tasarımcı ekranının ön yüz guard'ı:** `form-designer` görünümü
   `MODULE_ACCESS_MATRIX`'te tanımsız (varsayılan kapalı) ama `App.tsx`
   `guard('form-designer')` kullanmıyor. Sunucu kapısı artık gerçek korumayı
   veriyor; ön yüz guard'ı eklemek ayrı UX kararıdır.
4. **Büyük dosyalar:** `schema.ts`, `api.ts`, `efatura.ts` vb. 2000+ satır.
   Davranış riski nedeniyle bu turda bölünmedi; ayrı refactor işi olarak ele
   alınmalı.
5. Eski izlenmeyen dosyalar (28 adet: eski docs, `dbg-kilit.mjs` vb.) çalışma
   ağacında bırakıldı; commit'e dahil edilmedi.

## 4. Belge numaraları, form tasarımcısı ve tarayıcı testleri (2 Ocak 2027)

Bu çalışma yerel `20e7adb` sürümü üzerinden yapıldı. Bölüm 3'teki 1 ve 3
numaralı maddeler tamamlandı. Büyük dosyaları bölme işi kapsam dışında kaldı.

### Belge numarası ve kayıt bütünlüğü

Fatura çoğaltma, iade, otomatik e-fatura numarası ile gelen fatura ve irsaliye
tedarikçi kodlarında sayaç doğrudan işlem taslağında artırılıyor.
Sunucu kodunda `storage.getNextSequence(...)` çağrısı kalmadı. Eski yardımcı
uyumluluk için tanımlı. Çoğaltma ve iade kaynak firmayı ve oluşturma iznini
denetliyor. İade cari fişine oturumdaki firma ve kullanıcı yazılıyor.
Çoğaltma, iade ve e-fatura taslağında dönem kilidi numara ayrılmadan denetleniyor.

`sequenceIntegrityTest` izin, firma kapsamı ve dönem kilidini sınar.
Çoğaltma ve iade için gerçek sayaç artışından sonra yapay hata oluşturur.
Fatura ve cari hareket sayısının değişmediğini, sonraki başarılı işlemin
geri alınan numarayı kullandığını ve kaynak ETTN'nin taşınmadığını doğrular.

### Form tasarımcısı

Modül erişimi ayarlar rolleriyle uyumlu. Yazma izni olmayan kullanıcı
tasarımları okuyabilir. Kayıtlı formlar Belge & Fatura Tasarımları
sekmesinde açılır. Firma kendi varsayılanını seçtiğinde ortak tasarım
diğer firmalar için varsayılan kalır. İki firma ile liste ve ayrıntı
yanıtları denetlendi. Tarayıcı testi salt görüntüleme durumunda kaydetme,
kopyalama, silme ve varsayılan yapma düğmelerini denetler.

### Yerel doğrulama

- `npm run typecheck`, `npm run lint` ve `npm run build` geçti. Genel lint
  0 hata, 893 uyarı verdi. Üretim derlemesinde büyük paket uyarısı var.
- `npm run test` son tam koşumda 152/152 geçti. İlk koşumda
  `invoiceLineMathTest` yerel HTTP isteğinde `bad port` hatası verdi.
  Değişiklik yapılmadan tekil tekrar ve ardından tam koşum başarılı oldu.
- Playwright listesi 54 dosyada 239 benzersiz senaryo içeriyor.
  İlk derlemede 238 testten 229'u geçti. Sonradan bir form testi eklendi.
  Önceki senaryonun açılış duyurusu kullanıcı menüsünü kapattı, yeni cari
  sayfalı listede görünmedi ve sonraki yedi oturum 429 aldı. Duyuru
  normal arayüzden onaylandı, cari unvanıyla arandı. Giriş sınırı değişmedi.
- Güncel arayüzle 01, 02, 04, 15, 21 ve 35 numaralı dosyalarda 61/61 geçti.
  İlk izole denemede noktayla başlayan derleme dizinini test sunucusu
  sunamadı. Aynı çıktı normal geçici dizine taşındı. Son üretim derlemesiyle
  iki ana JavaScript dosyasının SHA256 özetleri eşleşti.
- Son derlemeyle 30, 49, 75 ve 76 numaralı dosyalar birlikte 12/12 geçti.
  JSON raporlarındaki başarılı sonuçlar dosya, grup ve senaryo adına göre
  tekilleştirilip güncel listeyle karşılaştırıldı. 239/239 kapsandı, eksik
  veya fazladan senaryo yok. Son derlemeyle 239 test tek seferde koşulmadı.
- Canlıya gönderim, gerçek belge gönderimi ve canlı veritabanı işlemi yapılmadı.
