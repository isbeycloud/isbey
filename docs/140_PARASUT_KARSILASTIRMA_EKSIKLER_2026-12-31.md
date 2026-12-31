# Paraşüt Karşılaştırması — Aradaki Eksikler (2026-12-31)

> **Amaç:** Paraşüt ön muhasebe programının resmî sayfalarında duyurduğu
> yetenekleri İŞBEY'in kod tabanındaki gerçek durumla karşılaştırmak ve
> **sadece eksikleri** (İŞBEY'de olmayan ya da yarım olanları) kanıtıyla listelemek.
>
> **Yöntem:** Paraşüt tarafı resmî sayfalarından (parasut.com ürün/fiyat/kılavuz
> sayfaları + devhub.parasut.com), İŞBEY tarafı kod aramasından (route, servis,
> şema ve ekranlar) ölçülmüştür. Her eksik maddesinde iki tarafın kanıtı verilmiştir.
> Tarih: 31 Aralık 2026. Fiyatlar sayfada görünen değerlerdir; satın alma öncesi
> sağlayıcıdan teyit edilmelidir.

---

## 1. Konum farkı (önce bunu bilmek gerekir)

| | Paraşüt | İŞBEY |
|---|---|---|
| Kategori | **Ön muhasebe** (fatura, cari, stok, nakit) | **ERP + muhasebe** (ön muhasebe + yevmiye/mizan/bilanço/e-defter) |
| Hedef kitle | KOBİ, şahıs işletmesi, serbest meslek | KOBİ + muhasebe ofisleri + bayi ağı + platform |
| Fiyat modeli | Tek abonelik (940 ₺+KDV/ay) + e-kontör | Modül bazlı hizmet kataloğu + abonelik planları + kontör cüzdanı |

Bu yüzden aşağıdaki liste "Paraşüt'te var, İŞBEY'de yok" farklarını gösterir;
İŞBEY'in muhasebe/ERP tarafındaki derinliği (yevmiye, dönem kilidi, seri/lot,
üretim emri/reçete, POS mali cihaz, bayi ağı) Paraşüt'ün ön muhasebe kapsamında
yer almaz — bunlar eksik listesine girmez, §4'te ayrıca özetlenir.

---

## 2. İki üründe de bulunan çekirdek (eksik değil)

Fatura/teklif oluşturma ve takibi, e-Fatura/e-Arşiv/e-İrsaliye, cari hesap ve
ekstre, stok/depo ve depolar arası transfer, kasa/banka/çek-senet takibi, gider
takibi, personel maaş/avans/prim, finansal raporlar ve Excel aktarımı, kullanıcı
ve rol yetkilendirme, e-kontör kavramı, vade hatırlatma (iç bildirim) — iki
üründe de mevcuttur. Aşağıdaki maddeler bu çekirdeğin **dışında** kalan farklardır.

---

## 3. EKSİKLER — İŞBEY'de olmayan ya da yarım kalanlar

### 3.1 Gerçek eksikler (İŞBEY'de karşılığı yok)

#### E1 — Canlı banka bağlantısı
- **Paraşüt:** 11 banka ile canlı entegrasyon (İş Bankası, Garanti BBVA, Yapı Kredi,
  Fibabanka, Ziraat Bankası, Halkbank, Akbank, Albaraka, Vakıfbank, QNB Finansbank,
  Enpara). Hareketler otomatik işlenir, sistem işlemleri öğrenip cariyle eşleştirir,
  açık faturaları otomatik kapatır, tekrarlayan ödemeleri otomatik kaydeder.
- **İŞBEY:** Banka hareketleri **dosyadan** aktarılıyor (ekstre içe aktarma +
  mutabakat eşleştirme var). Canlı bağlantı için Garanti uygulaması kodda açıkça
  reddediliyor: *"Garanti BBVA hesap bağlantısı henüz yapılandırılmadı… bağlantı
  veya aktarım yapılamaz"* (`server/services/payments/garantiBankingAvailability.ts`).
  Pazarlama içeriği de bunu açıkça söylüyor: "Banka ekstresi aktarımı, banka
  hesabına doğrudan API bağlantısı değildir" (`src/data/marketingContent.ts`).
- **Etki:** Banka mutabakatı elle dosya bekliyor; otomatik kapanış/öğrenen eşleştirme yok.

#### E2 — e-SMM, e-Müstahsil Makbuzu ve e-Gider Pusulası uçtan uca akışı
- **Paraşüt:** e-SMM resmileştirme, e-Müstahsil ve e-Gider Pusulası düzenleme
  ürün özellikleri arasında (API rehberinde de akış anlatılıyor).
- **İŞBEY:** Altyapı parçası var, ürün akışı yok. `sendCreditNote`
  (`server/services/hizliConnectService.ts:524`, e-Müstahsil/e-Gider Pusulası
  gönderimi) tanımlı ama **kod tabanında çağıranı yok**. e-SMM yalnız şablon tipi
  (`DocumentTemplateDesigner`), hizmet başvuru etiketi ve XSLT kolu olarak mevcut;
  belge üretimi/gönderimi ekranı bulunamadı.
- **Etki:** Serbest meslek makbuzu ve müstahsil kullanıcısı İŞBEY'de belge kesemez.

#### E3 — Native mobil uygulama (Android/iOS) ve PWA
- **Paraşüt:** Ücretsiz Android ve iOS mobil uygulamaları; mobilden e-fatura/e-arşiv
  düzenleme ve barkod okuma.
- **İŞBEY:** `MobileAppView` bir telefon çerçevesi mockup'ı sayfasıdır; `public/`
  altında manifest/service-worker kaydı bulunamadı (yalnız `icons.svg`, `brand/`, `pos/`
  klasörleri var). Saha tahsilat/ziyaret ekranları web içinde çalışıyor.
- **Etki:** Telefona kurulabilir uygulama ve offline senkron yok; "mobil" deneyim
  responsive web ile sınırlı.

#### E4 — Kameradan barkod okuma
- **Paraşüt:** Mobilden barkod okuma özelliği.
- **İŞBEY:** Barkod yalnız klavye kaması (wedge) girişiyle okunuyor
  ("Barkod okutun + Enter…", `ProductSelectorModal.tsx`). `getUserMedia` /
  `BarcodeDetector` kullanımı bulunamadı.
- **Etki:** Kamera sahibi cihazlarda hızlı ürün seçimi yok.

#### E5 — Tekrarlayan gider ve maaş şablonları
- **Paraşüt:** Kira, abonelik, maaş gibi giderlerin tekrarlayan şablonlarla
  otomatik oluşması; çalışan avans/prim takibi çalışan bakiyesi üzerinden.
- **İŞBEY:** `Expense` şemasında tekrarlama alanı yok
  (`server/db/schema.ts:1398` — periyot/aralık alanı bulunmuyor); tekrarlayan
  gider üretecek görev de bulunamadı. Maaş/avans/prim kaydı var ama şablon/otomatik
  üretim yok.
- **Etki:** Her ay aynı giderler elle giriliyor.

#### E6 — Vade hatırlatmasının müşteriye otomatik e-postası
- **Paraşüt:** Vade tarihi gelen satış faturalarında seçilen müşterilere otomatik
  e-posta gönderimi.
- **İŞBEY:** Vade takibi içeride güçlü (borç takibi ekranı, hatırlatma tarihi,
  panel bildirimi) ama vade gününde müşteriye otomatik e-posta gönderen akış
  bulunamadı; müşteri iletişimi manuel modal ile yapılıyor.
- **Etki:** Tahsilat hatırlatması kullanıcı çabasına kalıyor.

#### E7 — Müşteri ekranı (cariye özel paylaşılan sayfa)
- **Paraşüt:** "Müşteri Ekranı" — cariye özel sayfa üzerinden ortak işlem takibi.
- **İŞBEY:** `/api/v1/client/dashboard` iç özet dönüyor (satışlar, bakiyeler,
  bekleyen belgeler); cariye özel paylaşılan bir müşteri sayfası/portalı akışı
  bulunamadı.
- **Etki:** Kullanıcı cariye bakiyesini/faturalarını kendi ekranından göremez;
  her paylaşım kullanıcıdan geçiyor.

#### E8 — Gerçek pazaryeri senkronu (sipariş → fatura/stok/kargo)
- **Paraşüt:** Trendyol, N11, Hepsiburada, Shopify vb. entegrasyonlar; e-Ticaret
  PLUS paketinde tek ekranda sipariş yönetimi, stok takibi, kargolama ve
  faturalandırma.
- **İŞBEY:** Marketplace kataloğu ve "bağla" ekranı var ("Trendyol Mağaza
  Entegrasyonu" tohumu `server/db/storage.ts:1455`), ancak bağlantı kimlik
  bilgisini saklayıp durumu `HEALTHY` işaretlemekten ibaret; sipariş çekme,
  faturaya/stoğa dönüştürme yapan gerçek senkron bulunamadı
  (`server/services/faz9/integrationFramework.ts` içindeki sync örnek uygulaması
  `SUCCESS` dönen bir stub).
- **Etki:** E-ticaret satıcısı İŞBEY içinde siparişi işleyemez; elle aktarım gerekir.

#### E9 — Halka açık geliştirici API'si (OAuth + OpenAPI)
- **Paraşüt:** OAuth 2.0 (Authorization Code + PKCE, client_secret), v4/v5 API,
  OpenAPI 3 şeması, Postman koleksiyonu, örnek uygulama, `X-Client-Key` doğrulamalı
  webhook'lar ve sürüm geçiş rehberleri (devhub.parasut.com).
- **İŞBEY:** Geliştirici portalında API anahtarı oluşturma/listeleniyor ve webhook
  aboneliği kaydediliyor; ancak `validateApiKey` hiçbir route/middleware'de
  kullanılmıyor (yalnız servis tanımı var) — yani anahtarla dışarıdan API çağrısı
  doğrulanmıyor; OpenAPI şeması/Postman dokümanı yok.
- **Etki:** Üçüncü taraf ürün İŞBEY'e gerçek API ile entegre olamaz.

#### E10 — 12 aylık nakit akışı projeksiyonu
- **Paraşüt:** Nakit Akışı Raporu ile önümüzdeki **12 ayın** öngörüsü.
- **İŞBEY:** Nakit akış tahmini servisleri 7/30/90 gün aralığında çalışıyor
  (`server/services/ai/forecastService.ts:29`); pano zaman çizelgesi 60 gün.
- **Etki:** Yıllık/çeyreklik planlama İŞBEY'de raporlanamıyor.

#### E11 — Canlı online tahsilat sağlayıcısı
- **Paraşüt:** Kredi kartı ile online tahsilat; tutar en geç 1 haftada hesaba geçer.
- **İŞBEY:** Ödeme akışı `MockPaymentProvider` kullanıyor
  (`server/routes/v1/payments.ts:29`); Garanti sanal POS hazırlığı test ortamına
  kilitli ("Garanti BBVA sanal POS banka testleri bekleniyor. Online tahsilat henüz
  açık değil", `checkoutSafety.ts`).
- **Etki:** Müşteri kartla çevrimiçi ödeyemez; tahsilat yine elle işlenir.

### 3.2 Yarım olanlar (parça var, uçtan uca akış yok)

| # | Özellik | Paraşüt | İŞBEY durumu (kanıt) |
|---|---|---|---|
| K1 | e-İhracat faturası | Düzenleme özelliği var | `IHRACAT` fatura profili tipi ve Hizli modalinde seçenek var; gümrük/tebliğ alanları içeren uçtan uca ihracat akışı bulunamadı |
| K2 | Banka mutabakatı | Canlı bağlantı + otomatik eşleştirme | Dosya aktarımı + eşleştirme önerisi/sonuçlandırma var (`server/routes/v1/bank-matching.ts`); bağlantı yok (E1) |
| K3 | e-SMM şablon/görünüm | Belge türü | Şablon tipi ve XSLT kolu var (`xsltEngineService`), üretim/gönderim yok (E2) |
| K4 | Kontör modeli | Paket + 12 ay süre + hediye kontörler | Kredi cüzdanı ve paket satın alma uçları var (`server/routes/v1/credits.ts`); süre/paket yapısı Paraşüt'teki gibi ürünleştirilmemiş |

## 4. İŞBEY'de olup Paraşüt'ün ön muhasebe kapsamında yer almayanlar

Eksik listesi değildir; konum farkının diğer yüzüdür: tam muhasebe defteri
(yevmiye, mizan, bilanço, dönem kilidi, hesap planı), e-defter berat gönderimi,
POS ve mali cihazlar, seri/lot takibi, üretim emri ve reçete, belge onay akışları,
otomasyon stüdyosu, bayi (dealer) ağı ve merkezi, white-label, platform/SaaS
yönetimi (plan, kullanım, destek, mesajlaşma, görevler), mali müşavir portalı ve
belge talep akışı, saha tahsilat/ziyaret, belge yapay zekâsı ve döküm okuma.
Bunlar Paraşüt'ün ürün sayfalarında anlatılan kapsamda bulunmaz.

## 5. Fiyatlandırma karşılaştırması (bilgi amaçlı)

- **Paraşüt** (resmî fiyat sayfası, kontrol tarihi 31.12.2026): e-Fatura Programı
  tek seferlik 1.800 ₺+KDV (120 kontör hediye); e-Fatura + Ön Muhasebe 940 ₺+KDV/ay
  (yıllık 11.280 ₺+KDV; ilk abonelere 02.11–31.12.2026 arası yıllık %20 indirimle
  9.024 ₺+KDV; aylık ödemede 1.450 ₺+KDV); e-kontör 50'li 210 ₺+KDV'den başlayan
  paketler, 12 ay geçerli; kayıt limitleri (100.000 ürün/cari) aşılınca XL paketi;
  e-Ticaret PLUS 10.680 ₺+KDV.
- **İŞBEY:** Modül bazlı hizmet kataloğu (`server/db/seed.ts` içinde srv-1..srv-14:
  ön muhasebe, cari, stok, fatura, e-fatura, e-arşiv, e-irsaliye, e-defter…) ve
  abonelik planları üzerinden fiyatlanıyor; kontör kredi cüzdanıyla alınıyor.
  Birebir paket karşılaştırması yapılmamıştır; İŞBEY plan tutarları katalogdan
  ayrıca çıkarılmalıdır.

## 6. Önerilen öncelik sırası (etki × çaba)

1. **E5 Tekrarlayan gider/maaş şablonları** — küçük şema eklemesi + görev; her
   firmada her ay elle girilen işi kaldırır.
2. **E6 Vade e-postası** — mevcut borç takibi + e-posta altyapısı üzerine küçük
   zamanlanmış akış.
3. **E2 e-SMM/müstahsil uçları** — `sendCreditNote` zaten var; ürün ekranı ve
   model bağlama işi orta büyüklükte.
4. **E7 Müşteri ekranı** — cari portalı için sınırlı kapsamlı salt-okunur sayfa.
5. **E3 Mobil PWA** — manifest + service worker; native uygulamadan önce ucuz adım.
6. **E1 Canlı banka bağlantısı** — en yüksek fayda, en yüksek çaba ve lisans/
   sözleşme gerektirir; tek banka ile pilotlanmalı.
7. **E8 Pazaryeri senkronu** — tek pazar yeri ile pilot; genişletme ayrı faz.
8. **E9 Geliştirici API zorlaması** — mevcut anahtar altyapısını middleware'e
   bağlamak küçük, OpenAPI dokümanı orta iş.
9. **E10 12 aylık projeksiyon** — mevcut tahmin servisini aylık kovalarla genişletmek.
10. **E4 Kameralı barkod** — `BarcodeDetector` ile tek bileşenlik iş.
11. **E11 Canlı ödeme sağlayıcısı** — Garanti hazırlığı testten canlıya alma işi;
    ürün/sözleşme onayı gerekir.

## 7. Kaynaklar

Paraşüt:
- Ürün sayfası: https://www.parasut.com/on-muhasebe-programi
- Fiyatlar: https://www.parasut.com/on-muhasebe-fiyatlari
- Özellikler kılavuzu: https://www.parasut.com/kullanim-kilavuzu/parasut-on-muhasebe-programi-ozellikleri
- Nedir kılavuzu: https://www.parasut.com/kullanim-kilavuzu/parasut-nedir-parasut-ne-ise-yarar
- DevHub kaynaklar: https://devhub.parasut.com/kaynaklar
- OAuth rehberi: https://devhub.parasut.com/oauth-rehberi
- Fatura/irsaliye rehberi: https://devhub.parasut.com/fatura-irsaliye-rehberi
- Webhook rehberi: https://devhub.parasut.com/webhook-rehberi

İŞBEY kanıtları (kod): bu rapordaki her maddede belirtilen dosyalar;
`server/services/autoTransferService.ts` son durumu: 22 hazır belgede üst sınır
düzeltmesi `1817af4` ile canlıya hazırlık aşamasında.
