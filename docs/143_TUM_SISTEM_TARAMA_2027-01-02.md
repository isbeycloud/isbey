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

## 3. Açık kalan / tasarım kararı gerekenler (düzeltme yapılmadı)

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
