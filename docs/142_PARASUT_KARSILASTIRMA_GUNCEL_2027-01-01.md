# Paraşüt Karşılaştırması — Güncel Durum (2027-01-01)

> **Kapsam:** `docs/140` (2026-12-31) eksik listesinin E1–E11 ve K1–K4
> maddelerinin, 31 Aralık'ta canlıya alınan özellikler sonrası yeniden
> ölçümü. Paraşüt tarafı resmî sayfalarından (fiyat + özellik + kılavuz),
> İŞBEY tarafı canlı sürüm **`5de4939`** kodundan ölçülmüştür.
> Tarih: 1 Ocak 2027.

---

## 1. Özet tablo (2026-12-31 → bugün)

| Madde | Konu | 31 Ara durumu | Bugün | Kanıt (İŞBEY) |
|---|---|---|---|---|
| E1 | Canlı banka bağlantısı | Açık | **Açık** | `garantiBankingAvailability.ts`: "henüz yapılandırılmadı" |
| E2 | e-SMM / müstahsil / gider pusulası | Eksik | **Kapandı*** | `hizliDocumentModels.ts`, `send-receipt`/`send-credit-note` uçları, panel |
| E3 | Native mobil + PWA | Eksik | **Yarım** (PWA kapandı) | `manifest.webmanifest`, `sw.js`; native uygulama yok |
| E4 | Kameralı barkod | Eksik | **Kapandı** | `CameraBarcodeScanner.tsx` (`BarcodeDetector`) |
| E5 | Tekrarlayan gider/maaş | Eksik | **Kapandı** | `recurrenceService.ts` + şablon alanları |
| E6 | Vade e-postası | Eksik | **Kapandı**† | `dueReminderService.ts`; otomatik varsayılan **kapalı** |
| E7 | Müşteri ekranı | Eksik | **Yarım** | `GET /api/v1/client/dashboard` iç özet; cariye özel paylaşılan sayfa yok |
| E8 | Pazaryeri senkronu | Eksik | **Açık** | `integrationFramework.ts` sync hâlâ stub (SUCCESS iş kaydı yazıyor) |
| E9 | Geliştirici API zorlaması | Eksik | **Açık** | `validateApiKey` tanımlı, hiçbir route'ta kullanılmıyor |
| E10 | 12 aylık projeksiyon | Eksik | **Kapandı** | `forecastService` `12_MONTHS` + `monthlyProjections` |
| E11 | Canlı online tahsilat | Eksik | **Açık** | `MockPaymentProvider`; `checkoutSafety.ts` kapısı |
| K1 | e-İhracat uçtan uca | Yarım | **Yarım** | `IHRACAT` tipi var; gümrük/tebliğ akışı yok |
| K2 | Banka mutabakatı | Yarım | **Yarım** | Dosya aktarımı + eşleştirme var; canlı bağlantı yok (E1) |
| K3 | e-SMM şablon/görünüm | Yarım | **Kapandı** | E2 ile birlikte |
| K4 | Kontör modeli | Yarım | **Yarım** | `credits.ts` cüzdan/paket var; 12-ay süre paketi ürünleştirilmedi |

\* E2 canlı gönderimi `HIZLI_BILISIM_ALLOW_PROD` kilidiyle ayrı onay fazındadır
(test ortamında doğrulandı; gerçek belge gönderilmedi).
† E6 otomatik gönderim yalnız `DUE_REMINDER_TENANT_IDS` allowlist'indeki
firmalarda çalışır; manuel gönderim yetkiliye açıktır.

---

## 2. Paraşüt tarafında güncel durum (resmî sayfalar, 1 Oca 2027 ölçümü)

- **Fiyat (indirim dönemi bitti):** e-Fatura + Ön Muhasebe yıllık ödemede
  **940 ₺/ay** (yıllık 11.280 ₺ + KDV), aylık ödemede **1.450 ₺/ay**.
  02.11–31.12.2026 arasındaki %20 indirim (752 ₺/ay) sona erdi. Yıllıkta
  **300 e-kontör hediye**, 14 gün ücretsiz deneme.
- **e-Fatura Programı:** tek seferlik **1.800 ₺ + KDV** (aylık eşdeğeri
  150 ₺), abonelik/taahhüt yok, **120 e-kontör hediye**.
- **e-Kontör paketleri (+KDV):** 50'li 210 ₺, 100'lü 400 ₺, 200'lü 660 ₺;
  kullanım süresi **12 ay**. Her e-belge (gelen dahil) 1 kontör; e-Gider
  Pusulası 1 kontör + SMS onayı başına 0,5 kontör.
- **Makbuzlu (e-SMM) paketi:** yıllık **8.040 ₺ + KDV** (670 ₺/ay; liste 990 ₺).
- **Öne çıkan yetenekler:** 11 banka ile canlı entegrasyon + öğrenen
  eşleştirme + otomatik fatura kapatma + bankadan ödeme yapma; e-Fatura /
  e-Arşiv / e-SMM / e-İrsaliye / e-Gider Pusulası / **e-İhracat** düzenleme;
  ücretsiz Android/iOS mobil uygulama; mobilden barkod okuma; kredi kartı ile
  online tahsilat (tutar en geç 1 hafta içinde hesapta); e-Ticaret
  entegrasyonları (Trendyol, N11, Shopify, Hepsiburada vb.); CRM
  entegrasyonları (MyBasicCRM, TeamGram); BUYASİS borç uyarı entegrasyonu;
  Figopara; Müşteri Ekranı (cariye özel sayfa); otomatik vade hatırlatma
  e-postası (seçili müşterilere).

## 3. İŞBEY tarafında kalan farklar (öncelik sırasıyla)

1. **E1 Canlı banka bağlantısı** — en yüksek fayda, en yüksek çaba; lisans/
   sözleşme ve tek banka pilotu gerekir. Bugün yalnız dosya aktarımı var.
2. **E8 Pazaryeri senkronu** — tek pazar yeri pilotu; ayrıca stub sync'in
   sahte `SUCCESS` iş kaydı yazması dürüstlük açısından ele alınmalı.
3. **E9 Geliştirici API zorlaması** — mevcut `validateApiKey`'i middleware'e
   bağlamak küçük iş; OpenAPI/Postman dokümanı orta iş.
4. **E7 Müşteri ekranı** — cariye özel, salt-okunur paylaşılan sayfa.
5. **E11 Canlı online tahsilat** — Garanti sanal POS hazırlığı testten
   canlıya alma işi; ürün/sözleşme onayı gerekir.
6. **K1 e-İhracat** — tip mevcut, gümrük/tebliğ alanlarıyla uçtan uca akış.
7. **E3 native uygulama** — PWA kurulabilir durumda; native ayrıca istenirse
   ayrı ürün kararı gerekir.

## 4. Fiyatlandırma notu

Paraşüt tek abonelik + kontör modeli kullanır (yukarıda). İŞBEY modül bazlı
hizmet kataloğu + abonelik planları + kontör kredi cüzdanı modelindedir;
birebir paket karşılaştırması yapılmamıştır. İŞBEY plan tutarları katalogdan
ayrıca çıkarılmalıdır (bu raporda yeniden ölçülmedi).

## 5. Kaynaklar

Paraşüt:
- Fiyatlar: https://www.parasut.com/on-muhasebe-fiyatlari
- Makbuzlu paket: https://www.parasut.com/on-muhasebe-fiyatlari/makbuzlu
- Özellikler kılavuzu: https://www.parasut.com/kullanim-kilavuzu/parasut-on-muhasebe-programi-ozellikleri
- Nedir kılavuzu: https://www.parasut.com/kullanim-kilavuzu/parasut-nedir-parasut-ne-ise-yarar
- e-Fatura: https://www.parasut.com/e-fatura

İŞBEY kanıtları (kod): bu rapordaki her maddede belirtilen dosyalar;
canlı sürüm `5de4939`.

---

## 6. Uygulama notu (2027-01-01, yerel commit — push yok)

Önerilen sıraya göre yapılabilen çekirdekler eklendi:

- **E8 dürüstlük:** `GenericMockConnector.sync` sahte `SUCCESS`/14 kayıt yerine
  `FAILED` + 0 kayıt + açık hata mesajı yazar. Ayrıca salt-okunur gerçek
  Trendyol sipariş okuma servisi (`trendyolOrders`) ve
  `POST /api/v1/marketplace/trendyol/orders` ucu eklendi (fatura/stok yazmaz).
- **E9 geliştirici API:** `requireApiKey` ara katmanı + `/api/v1/external`
  uçları (me/customers/invoices); anahtarsız 401, yetersiz scope 403,
  iptal/süresi dolmuş anahtar reddi; tenant yalnız anahtardan çözümlenir.
- **E7 müşteri ekranı:** `GET /api/v1/client/customer-screen` + cari kartında
  "Müşteri Ekranı" paneli (bakiye, açık kalemler, son faturalar/hareketler).
- **K1 e-İhracat:** `customsDeclarationNo` + `buyerCountryCode` eklemeli
  alanları, UBL'de Gümrük Beyannamesi referansı ve fatura modalında alanlar.

**Dış bağımlı olduğu için bu turda yapılamayanlar:** E1 canlı banka bağlantısı
(banka API ürünü/sözleşmesi gerekli), E11 canlı online tahsilat (Garanti
sanal POS banka testleri/onayı gerekli), E3 native uygulama (mağaza yayını
ürün kararı). Bunlar uydurulmadı; kapılar ve dürüst hata mesajları korundu.
