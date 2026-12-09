# 127 — BANKA EKSTRESİ AKTARIMI (2026-12-07)

**Durum:** ekstre aktarımı ve yayın öncesi kabul
**Önceki:** `docs/126` (veri geçişi çekirdeği) · XLSX fatura aktarımı

Bu rapor kısa ve kanıtlıdır. Sır/parola/token yoktur.

---

## 1. NE YAPILDI

`Programdan Geçiş → Banka Ekstresi Aktarımı`: XLSX / CSV / TSV ekstre dosyası okunur,
satırlar ayrıştırılır, **işlem türü açıklamadan kanıtla** belirlenir, **bakiye mutabakatı**
yapılır, cari eşleme **önerilir** ve yalnız onaylanan satırlar yazılır.

Aynı panel **iki yerde** açılır (tek bileşen, iki kapı):

| Yer | Yol |
|---|---|
| Ayarlar → Programdan Geçiş | `SettingsView` → `BankStatementMigrationPanel` |
| Banka Hesapları | Nakit/POS → **Ekstre Aktarımı** sekmesi |

**Yazma yolu — ikinci mali kayıt sistemi KURULMADI:**

| Kayıt | Defter | Neden |
|---|---|---|
| Banka hareketi | `bankTransactions` | Bakiye `recalculateBalances` ile HAREKETLERDEN hesaplanır |
| Cari fişi | `currentTransactions` (`recordCustomerVoucher`) | Bakiyeyi sürdüren **yetkili** defter |

⚠️ `FinancialTransactionService.createCollection/createPayment` cari hareketi
`accountTransactions`'a yazar; o defter cari bakiyeyi SÜRDÜRMEZ
(bkz. `incomingInvoiceService.ts` §"YETKİLİ DEFTER"). Bu yüzden cari tarafı
bilinçli olarak `recordCustomerVoucher` üzerinden kuruldu.

---

## 2. DÜRÜSTLÜK KURALLARI (uygulandı ve ölçüldü)

| Kural | Davranış |
|---|---|
| Tür kanıtı yok | `belirsiz` → **HATA**, yazılmaz |
| Yalnız yön biliniyor | `öneri` → yazılır ama **HAVALE/EFT iddia edilmez** (nötr transfer) |
| Cari eşleme | Yalnız kesin kanıt (IBAN / VKN / belge bağı); ünvan benzerliği **öneri** |
| Karşı tarafı olmayan satır | Cari fişi **yazılmaz** (tahmin yok) |
| Ücret/vergi/faiz/virman | Cari fişi **yazılmaz** (cari borcu doğurmaz) |
| Mükerrer satır | Aynı hesabın hareket adedi karşılaştırılır. Ekstrede gerçekten iki kez bulunan hareket iki kez aktarılabilir. |
| Aynı dosya + devir tarihi | `DUPLICATE_IMPORT` (409) |
| Bakiye farkı | **Uyarı + onayla devam**. Tutar ve para birimi denetim kaydına yazılır. |
| Cari fişi | Cari görüntüleme ve düzenleme yetkisi ile banka satırıyla aynı para birimi gerekir. |
| Açılış bakiyesi | Yalnız **hareketsiz** hesaba; ikinci kez yazılmaz (çift sayım) |

---

## 3. ÖLÇÜLEN KUSURLAR VE DÜZELTMELER

Yazma sırasında bulunan ve düzeltilen gerçek kusurlar:

1. **`öneri` türü HAVALE/EFT iddia ediyordu.** Kanıt yokken `HAVALE_EFT_IN` yazmak
   yanlış sınıflandırmaydı (ör. faiz ödemesi). Artık `TRANSFER_IN/OUT` (nötr).
2. **Açılış bakiyesi hiç yazılmıyordu.** Satırlar önce yazılınca "hesapta hareket var"
   kapısı açılışı reddediyordu. Sıra: **önce açılış, sonra satırlar**.
3. **"Yine de aktar" sessizce yok sayılıyordu.** Yazma anındaki mükerrer kapısı açık
   talimatı eziyordu. `include` işaretli satır bu kapıyı atlar.
4. **İş anahtarı hesabı ayırt etmiyordu.** Aynı ekstre iki farklı hesaba aktarılamıyordu.
   Dosya kimliğine `bankAccountId` eklendi.
5. **Revizyon hash'i eşleme anahtar SIRASINA duyarlıydı.** Aynı eşleme farklı sırayla
   gönderilince geçerli onay `REVISION_STALE` ile reddediliyordu (tarayıcı testinde
   ölçüldü). Eşleme ve düzeltmeler artık sıralanarak hash'lenir.

---

## 4. TEST SONUÇLARI

| Süit | Kontrol | Sonuç |
|---|---|---|
| `transferStatementImportTest` (yeni) | 72 | **PASS** |
| `transferStatementAiTest` (mevcut) | 54 | **PASS** |
| Diğer 95 yerel süit | — | **PASS** |
| **Yerel toplam** | **97/97 süit** | **0 FAIL** |
| `41-bank-statement-transfer.spec.ts` (yeni) | 5 tarayıcı testi | **PASS** |
| `09-easier-navigation` · `21-package-navigation` · `35-daily-workflows` | 23 | **PASS** |
| `24-marketing-seo.spec.ts` | 6 tarayıcı testi | **PASS** |
| **Tarayıcı toplamı** | **34 test** | **0 FAIL** |

**Yayın kapısı adımları:**

| Adım | Sonuç |
|---|---|
| `tsc -b` (typecheck) | 0 hata |
| `oxlint src server` | 0 hata · 911 uyarı (yeni dosyalarda **0**) |
| `vite build` + `prerender-landing` | OK |
| `npm audit --audit-level=high` | 0 bulgu |
| Yerel süitler | 97/97 PASS |

Yeni tarayıcı testinin ölçtükleri: önizleme + mutabakat + onaylı yazma (bakiye
1.549,00), aynı dosya ikinci kez → 409 ve hareket sayısı değişmedi, bakiye farkında
uyarı görünür ve onay düğmesi **açık kalır**, XLSX tarih hücreleri ISO güne çevrilir,
panel banka modülünde de açılır.

Testlerde **sentetik ekstre** kullanıldı; canlı banka bağlantısı, canlı mali belge
veya kontör hareketi **oluşturulmadı**.

---

## 5. DEĞİŞEN DOSYALAR

Bu liste banka ekstresi aktarımının `6bde99a` commit’indeki değişiklikleri gösterir.

**Yeni:** `server/services/transfer/statementImport.ts` (608) ·
`server/services/transfer/statementApply.ts` (183) ·
`src/components/modules/ayarlar/BankStatementMigrationPanel.tsx` (550) ·
`server/tests/transferStatementImportTest.ts` (457) ·
`tests/41-bank-statement-transfer.spec.ts` (215)

**Değişen:** `server/routes/transfer.ts` (+240/−1) · `server/middleware/authGuards.ts` (+8/−14,
eklenen `hasRequestPermission` yardımcı işlevi) · `src/services/api.ts` (+58) · `SettingsView.tsx` (+12/−1) ·
`CashManagementView.tsx` (+6/−1) · `src/data/erpMenus.ts` (+1) · `src/data/serviceAccess.ts` (+1) ·
`tools/test-local.mjs` (+6)

---

## 6. SINIRLAR — DESTEKLENMEYENLER AÇIKÇA

1. **PDF/taranmış ekstre YOK.** Yalnız XLSX / CSV / TSV. OCR ayrı iştir ve öyle
   gösterilmiyor.
2. **Banka hesabı eşleme** ekstredeki IBAN'dan **otomatik seçilmez**; kullanıcı seçer
   (aynı IBAN iki hesapta olabilir).
3. **Mahsup (açık faturaya kapatma) YOK.** Cari fişi yazılır; faturalara mahsup
   `BankReconciliationView` / mevcut akışta yapılır.
4. **Kur dönüşümü YOK.** Farklı para birimi satırı seçilen hesaba yazılmaz (açık hata).
5. **Kredi kullanımı** `INCOME` değil nötr transfer olarak yazılır (raporlarda kâr
   gibi görünmemesi için); kredi hesabı takibi ayrı iştir.
6. **Bakiye farkı** aktarımı engellemez (kullanıcı kararı); fark denetim kaydındadır.

---

## 7. YAYIN

`main` dalına gönderim yayın kapısını çalıştırır ve Hostinger dağıtımını başlatır.
Canlı kabul, yayımlanan istemci paketi ve API sağlık ucu üzerinden doğrulanır.

Canlıda `48baedf` sürümünün `index-xgvxsqkd.js` ve `App-CYGI7tFl.js` paketleri
doğrulandı. XLSX okuyucusu ve `/api/health` HTTP 200 döndü.
Kimliksiz aktarım istekleri ortak oturum kontrolünden HTTP 401 alır.
Aktarım uçları yetkili oturumla izole test veritabanında sınandı.
