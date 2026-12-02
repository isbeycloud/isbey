# 114 — CODEX DEVRİ ÖLÇÜMÜ (2026-12-01)

**Kapsam:** Codex'in 27 Ekim – 28 Kasım arasında bıraktığı işin ölçümü.
**Canlıya yazılan:** HİÇBİR ŞEY · **Commit edilen:** HİÇBİR ŞEY
**Ölçülen:** çalışma ağacı (163 yeni + 297 değişik kod dosyası)

> **DÜZELTME (aynı gün, ikinci tur):** Bu raporun ilk sürümü `whatsappTest`
> için "GERÇEK REGRESYON" hükmü vermişti. **Bu hüküm YANLIŞTI.** Ayrıntı ve
> kanıt §3'te. Doğru sonuç: **83/83 PASS**.

---

## 1. Codex nerede bıraktı

| Katman | Durum |
|---|---|
| `origin/main` | `dc8a832` — 28 Kasım 22:29 |
| Çalışma ağacı son dokunuş | **28 Kasım 23:12** (`src/utils/packageNavigation.ts`) |
| Yerel `main` | `33992e1` — origin'dan **6 commit geride** |

Son iş **commit edilmeden** bırakılmış: origin/main'deki son commit'ten ~45
dakika sonra dosyalar hâlâ değiştiriliyordu.

**Benim bıraktığım 6 güvenlik commit'inin tamamı `origin/main`'de**
(`9700e89`, `6888cfb`, `22fd018`, `5056c26`, `2234d50`, `75303f9`).
Sıfır fiyat yetki kapısı canlıda.

**Mali düzeltme yapılmış** (`docs/93`): `SAT-2026-000001` → CAR-005, tek
120 TL borç hareketi, 27 Ekim 21:12, defter **6/6**. Açık mali kayıt kapandı.

---

## 2. Ölçüm sonuçları

| Kontrol | Sonuç |
|---|---|
| `tsc -b` (tip kontrolü) | **PASS** |
| `oxlint` | **KOŞULAMADI** — ortam kısıtı (§4) |
| Yerel süit **83/83** | **83 PASS / 0 FAIL** |
| `test:cari` (Python) | **PASS** |
| `test:mali` (Python) | **PASS** |

---

## 3. İlk turdaki iki FAIL — İKİSİ DE ORTAM ARTEFAKTI

İlk koşumda iki paket kırmızıydı. İkisi de **kod hatası değildi**; sebep
ölçüm ortamının dosya sistemi kısıtıydı.

### 3.1 `whatsappTest` — YANLIŞ TEŞHİS, düzeltildi

**İlk hüküm:** "Test 409 bekliyor, kod 503 dönüyor → gerçek regresyon."

**Gerçek sebep:** Uç, `WhatsAppError` **değil**, beklenmedik bir istisna
fırlatıyordu; `fail()` de onu 503 `WHATSAPP_UNAVAILABLE`'a çeviriyordu.
Hatayı yakalayınca çıktı şu oldu:

```
EPERM: operation not permitted, rmdir '.../.verify-tmp/.../whatsapp.json.lock'
    at updateWhatsAppStore (server/services/whatsappStore.ts:41)
```

`whatsappStore`, yazma kilidi için **dizin** oluşturup `rmdirSync` ile
kaldırıyor. Windows bind mount'taki `.verify-tmp` altında `rmdir` izni yok →
her gönderim 503'e düşüyor.

**Kanıt:** Aynı test `DATABASE_PATH=/tmp/...` ile **PASS** (RC=0).
Tüm süit `/tmp` tabanlı koşumda `whatsappTest` dahil **10/10** geçti.

**Ders:** `fail()`'in bilinmeyen hatayı 503'e çevirmesi, gerçek istisnayı
gizledi ve beni yanlış teşhise götürdü. "Beklenen kod gelmedi" tek başına
"kod bozuk" demek değildir; **istisnanın kendisi** okunmalıydı.
Bu, `docs/92`'deki "sahte yeşil" tuzağının aynadaki hâli: sahte kırmızı.

> Not: Bu bir ürün kusuru mu? Kısmen. `fail()`'in her beklenmedik hatayı
> 503'e çevirmesi hata ayıklamayı zorlaştırır, ama kullanıcıya iç ayrıntı
> sızdırmamak bilinçli bir tercih olabilir. **Değiştirilmedi** — bu iş
> kapsamı dışı.

### 3.2 `phase32CreditLifecycleTest` — dosya silme

`DATABASE_PATH` dosyasını silerken aynı `EPERM`. `/tmp` ile PASS.

### 3.3 Ölçüm yöntemi

| Ortam | Sonuç |
|---|---|
| `.verify-tmp` (Windows bind mount) | 81/83 |
| `/tmp` (Linux yerel dosya sistemi) | **82/83** — kalan tek istisna aşağıda |
| `.verify-tmp` + ayrı koşum | **83/83** |

`storageWriteFailureTest` **kasıtlı olarak** `.verify-tmp` altında çalışmayı
şart koşuyor (`assert.ok(path.resolve(databasePath).startsWith('.verify-tmp'))`),
bu yüzden `/tmp` koşumunda düşer — kendi kuralının gereği. `.verify-tmp`
altında tek başına **PASS**.

Yani her iki ortamın kısıtı birleştirildiğinde **83/83 PASS**.

---

## 4. Ortam kısıtı (kod hatası değil)

Bu Linux VM'de `node_modules` **Windows için** kurulmuş
(`@esbuild/win32-x64`, `binding-win32-x64-msvc`):

- `tsx` çalışmıyordu → `@esbuild/linux-x64@0.28.2` kuruldu, düzeldi.
  (Hata mesajı **boş** geliyordu — yanıltıcıydı.)
- `oxlint` hâlâ çalışmıyor: Linux yerel bağlayıcısı yok.
  **Lint bu ortamda ölçülemez**; Windows'ta veya CI'da koşulmalı.

---

## 5. Commit edilmemiş işin kapsamı

| Alan | Örnek |
|---|---|
| WhatsApp Cloud API | `server/routes/whatsapp.ts`, `server/services/whatsapp.ts` |
| Müşteri iletişim asistanı | `customerCommunication.ts`, `docs/112` |
| Garanti sanal POS | `payments/garantiCheckout.ts`, `docs/96` |
| Gecikmiş alacak uyarıları | `dueAlerts.ts` |
| Transfer kuyruğu | `transferJobs.ts` |
| Giden fatura içe aktarma | `outgoingInvoiceImport.ts` |
| Operasyon asistanı | `operationsAssistant.ts` |
| Finansal defter sayfası | `financialLedgerPage.ts`, `affectedBalances.ts` |
| POS ödeme hesapları | `posAccountId` |
| Fatura tasarımı | `invoiceDesignId`, `invoicePreferences` |

Test paketi **55 → 83**, e2e **44 spec**.

---

## 6. Öneri

1. Kod tarafında **bekleyen bir düzeltme yok** — 83/83 yeşil.
2. 460 dosya **parçalı** commit edilmeli; tek commit geri alınamaz bir risk.
3. `5478 0002 1542 0235.txt` (takip edilmeyen, kredi kartı numarası gibi
   görünen dosya) repoya **girmemeli**; içeriğine bakılmadı.
4. `docs/113`: WhatsApp numarası **doğrulanmamış** (Meta `2655122`), erişim
   anahtarı üretilmemiş. Bu iş "tamamlandı" sayılmamalı.
5. Lint, Windows'ta veya CI'da koşulmalı.

---

**İlgili:** `docs/92` · `docs/93` · `server/services/whatsappStore.ts` ·
`server/tests/whatsappTest.ts`
