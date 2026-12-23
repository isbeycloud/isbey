# İŞBEY CLOUD — RAKİP ANALİZİ VE PAZAR KONUMU (2026-12-17)

> **Kaynak:** Rakip fiyat ve özellik verileri 17 Aralık 2026'da sağlayıcıların kendi fiyat sayfalarından ve bağımsız karşılaştırma sitelerinden okundu; her satırın kaynağı sonda listelenir. İŞBEY verisi bu depodaki kod/`server/db/seed.ts`/`docs/11`–`docs/126`'dan okundu. Rakip fiyatları **KDV hariç** olarak karşılaştırıldı; KDV dahil olanlar ayrıca not edildi.

---

## 1. PAZAR HARİTASI — TÜRKİYE KOBİ ÖN MUHASEBE / BULUT ERP (2026)

| Segment | Temsilci ürünler | Aylık giriş fiyatı (KDV hariç) | Model |
|---|---|---|---|
| **Bulut ERP (tam)** | Logo Cloud Lite/Basic/Standard, Mikro Jump, Logo Netsis Wings | Logo Cloud Lite 1.245 ₺ | Kullanıcı başına, aylık/yıllık |
| **Bulut ön muhasebe + e-Fatura** | Paraşüt, BizimHesap, KolayBi Ofis | 870–1.450 ₺ | Abonelik + kontör |
| **e-Fatura odaklı hafif** | KolayBi Jet, Paraşüt e-Fatura programı | 150–333 ₺ (ya da tek seferlik) | Kontör paketi |
| **Masaüstü / kurumsal-lisans** | Mikro Jump lisans, Logo İşbaşı, Netsis Wings | ilk yıl 52.650–145.200 ₺ (tek seferlik) | Lisans + yenileme + modül |
| **İŞBEY (ücretsiz deneme 14 gün + 100 kontör hediyeli)** | — | **390 ₺ (Başlangıç)** | Abonelik + kontör |

### 1.1 Yayımlanan fiyatlar (17.12.2026 ölçümü)

**Logo Cloud (Logo Yazılım) — kullanıcı/firma başına, KDV hariç:**
| Paket | Aylık | Yıllık | Kullanıcı | Not |
|---|---|---|---|---|
| Logo Cloud Lite | 1.245 ₺ | 12.450 ₺ | 2 dahil | 15 özellik; e-Fatura/e-Arşiv/e-İrsaliye/e-SMM ücretsiz (entegratör + kontör ayrı); yıllıkta 1.500 kontör + e-İmza hediye |
| Logo Cloud Basic | 2.470 ₺ | 24.700 ₺ | 1 dahil | 20 özellik (Genel Muhasebe: hesap planı, yansıtma, anlık muhasebeleşme, kur farkı dahil) |
| Logo Cloud Standard | 4.390 ₺ | 43.900 ₺ | 1 dahil | Basic + tüm eklentiler (İleri Malzeme, Sabit Kıymet, Üretim, Teklif/Sözleşme, Bildirim/Onay, Satış Konsolu, İleri Finans, Bütçe, Fırsat) |
| Eklentiler (ör.) | İleri Malzeme 270 ₺ · Sabit Kıymet 475 ₺ · Hızlı Üretim 1.220 ₺ · Dış Ticaret 1.560 ₺ · İleri Finans 1.600 ₺ · Bütçe 2.050 ₺ | | | API paketleri 1.500–2.800 ₺/ay; ek kullanıcı 990 ₺/ay |

**Diğer sağlayıcılar:**
| Ürün | Aylık (KDV hariç) | Yıllık (aylık karşılığı) | Not |
|---|---|---|---|
| Paraşüt e-Fatura + Ön Muhasebe | 940 ₺ (kampanyalı; normal 1.450 ₺ aylıkta) | 11.280 ₺ (940 ₺/ay) | 14 gün deneme; yıllıkta 300 hediye kontör; e-Fatura ayrı program 150 ₺/ay + 1.800 ₺ giriş |
| BizimHesap Temel Ticaret | 1.250 ₺ | 10.440 ₺ (870 ₺/ay) | Şubat kampanyası %20: 696 ₺/ay yıllıkta; 14 gün deneme; kontör ayrı (200 kontör 490 ₺) |
| BizimHesap Tam Ticaret (+e-ticaret) | 1.500 ₺ | 13.200 ₺ (1.100 ₺/ay) | 80+ pazaryeri entegrasyonu |
| KolayBi Ofis Standart | 1.550 ₺ | 10.800 ₺ (900 ₺/ay) | KDV dahil; yıllıkta 5.000 kontör; 14 gün deneme |
| KolayBi Ofis PLUS | — | 12.000 ₺ (1.000 ₺/ay) | Sınırsız e-Fatura kontörü + 1 yıllık e-İmza + banka entegrasyonu |
| Mikro Jump ana paket (kiralık model) | — | 52.650 ₺ ilk yıl (+ 21.950 ₺ yenileme) | 1 kullanıcı; e-Fatura 51.900 ₺, e-Defter 33.450 ₺, Üretim 41.800 ₺ ayrı |
| Logo İşbaşı Ön Muhasebe | 620 ₺ | 5.550 ₺ (463 ₺/ay) | e-Fatura yok (e-Dönüşüm ayrı paket: 8.850 ₺/yıl) |

---

## 2. ÖZELLİK KARŞILAŞTIRMA MATRİSİ (Logo Cloud Lite 15 özelliği × İŞBEY)

Logo Cloud Lite'ın resmi özellik listesi (Logo'nun fiyat sayfasındaki 15 madde + 10 eklenti) temel alındı; İŞBEY tarafı `docs/126` §4–§8'deki uygulamalarla karşılaştırıldı.

| # | Yetenek | Logo Cloud Lite | İŞBEY CLOUD | İŞBEY farkı |
|---|---|:---:|:---:|---|
| 1 | Güncel ürün maliyetlerinin takibi | ✅ | ✅ (FIFO/LIFO/AVG/Son alış) | **Daha güçlü:** 4 yöntem + negatif stok fallback'i (Logo Lite'ta tek yöntem) |
| 2 | Seri ve lotlu malzemelerin takibi ve raporlanması | ✅ | ✅ (seri/lot zorunlu doğrulama + rapor) | Eşdeğer; İŞBEY seri/lot doğrulamasını faturada zorunlu kılıyor |
| 3 | Stok envanterinin takibi | ✅ | ✅ (envanter raporu, sayım farkı, rezerve/kullanılabilir) | **Daha güçlü:** rezerve/kullanılabilir ayrımı + sayım farkı fişi |
| 4 | Ürün sınıflandırma ve raporlamada kolaylık | ✅ | ✅ (kategori hiyerarşisi CRUD, grup, marka/model/SKU) | Eşdeğer |
| 5 | Manuel ya da otomatik satınalma/satış siparişi oluşturma | ✅ | ✅ + **otomatik tedarik önerisi** | **Daha güçlü:** kritik stok → tedarikçi başına taslak sipariş |
| 6 | Satın alma/satış irsaliye ve faturalarının takibi | ✅ | ✅ | Eşdeğer |
| 7 | Yansıtma şablonlarıyla yansıtma işlemleri | ✅ (Basic+) | ✅ (firma bazlı şablon override) | Eşdeğer |
| 8 | Dövizle muhasebe işlemleri için kur farkı hesaplama | ✅ (Basic+) | ✅ (gerçekleşmiş kur farkı dekontu: 602/656) | Eşdeğer |
| 9 | Hesap planlarının tanımlanması ve takibi | ✅ (Basic+) | ✅ (Tekdüzen 33 hesap + firma hesabı ekleme) | Eşdeğer |
| 10 | Diğer modüllerdeki işlemlerin anlık muhasebeleşmesi | ✅ (Basic+) | ✅ (fatura/gider/kasa/banka/çek/cari fiş → yevmiye) | Eşdeğer |
| 11 | Cari hesap, banka, kasa, çek/senet tanımları | ✅ | ✅ + teminat mektupları | **Daha güçlü:** teminat mektubu takibi |
| 12 | Çek/senet ödeme ve tahsilat planları | ✅ | ✅ (taksit planları + çek kısmi tahsil) | **Daha güçlü:** kısmi tahsil + taksit planı |
| 13 | Çoklu döviz ile cari hesap takibi | ✅ | ✅ (cari/kasa/banka/fatura döviz + kur) | Eşdeğer |
| 14 | Borç/alacak takip işlemleri | ✅ | ✅ (borç takibi + bakiye kapama + yaşlandırma) | **Daha güçlü:** Cari Bakiye Kapama (FIFO/elle eşleştirme) |
| 15 | (Ek) Ödeme emri fişleriyle ödeme planları | ✅ | ✅ (ödeme emri fişi + taksit planı + ödeme planı bağlantısı) | Eşdeğer |
| + | e-Fatura, e-Arşiv, e-İrsaliye, e-SMM, e-Defter | ✅ (eLogo entegratör, kontör ayrı) | ✅ (Hızlı Bilişim canlı entegratör + kendi e-Dönüşüm merkezi) | **Daha güçlü:** kendi entegratörü + e-Defter + XSLT tasarım stüdyosu |
| + | Online mutabakat / e-Mutabakat | ✅ (eklenti ücretsiz) | ⚠️ **YOK** | Logo avantajı (P2) |
| + | Sabit kıymet, üretim (MRP), dış ticaret, bütçe, talep/onay, teklif-sözleşme | ✅ (Basic/Standard eklenti) | ⚠️ **Üretim/MRP, sabit kıymet, bütçe, dış ticaret, onay YOK** | Logo Basic/Standard güçlü (P2) |
| + | İleri malzeme (kategori/etiket/5 kademe iskonto, ÖTV, tevkifat oranı, cari çalışma koşulları) | ✅ (Basic eklenti) | ⚠️ **Kısmen** (5 kademe iskonto/ÖTV/tevkifat alanları yok) | Logo avantajı |
| + | Saha satış / mobil uygulama / barkodlu POS | ⚠️ (Logo Lite'ta mobil yok; Standard'da Satış Konsolu) | ✅ (saha tahsilat, mobil POS, barkodlu hızlı satış) | **İŞBEY üstün** |
| + | Yapay zeka asistanı / tahmin | ⚠️ (Logo Cloud'da yapay zekâ var; Lite kapsamı net değil) | ✅ (AI asistan, nakit akış tahmini, anomali) | **İŞBEY üstün** |
| + | B2B müşteri portalı + ödeme linki (sanal POS) | ⚠️ (Logo'da e-Mutabakat; ödeme linki net değil) | ✅ (portal, payment-link, POS, banka eşleştirme) | **İŞBEY üstün** |
| + | Çok firma / mali müşavir portföyü / bayi | ⚠️ (Logo'da Netsis müşavir var, Cloud'da sınırlı) | ✅ (mali müşavir portföyü, muhasebeci erişimi, bayi) | **İŞBEY üstün** |
| + | Paket/abonelik/kontör SaaS yönetimi | — | ✅ (kendi SaaS yönetimi) | **İŞBEY üstün** |

**Özet:** Logo Cloud Lite'ın 15 çekirdek özelliğinin tamamı İŞBEY'de mevcut (3. dalga ile kapandı). İŞBEY 11 maddede **daha güçlü** (4 maliyet yöntemi, rezerve/kullanılabilir, otomatik tedarik, teminat, kısmi tahsil, bakiye kapama, kendi entegratörü + e-Defter, saha/mobil, AI, B2B portal/ödeme linki, mali müşavir/bayi). Logo'nun avantajlı olduğu alanlar: sabit kıymet, üretim/MRP, dış ticaret, bütçe, onay/talep, e-Mutabakat, üretim ve 5 kademe iskonto/ÖTV/tevkifat alanları.

---

## 3. FİYAT KARŞILAŞTIRMASI — AYNI KAPSAMDA YILLIK MALİYET (KDV hariç)

Hesap: 3 kullanıcılı, e-Fatura dahil, ayda ~150 e-belge düzenleyen bir KOBİ.

| Sağlayıcı / paket | Yıllık abonelik | Kontör tahmini | **Yıllık toplam** |
|---|---:|---:|---:|
| **İŞBEY Başlangıç (390 ₺/ay, 2 kullanıcı)** | 4.680 ₺ | 100 hediye + 200 kontör ~? | **~4.700–5.900 ₺** |
| **İŞBEY Profesyonel (790 ₺/ay, 5 kullanıcı)** | 9.480 ₺ | dahil + hediye | **~9.500 ₺** |
| Logo Cloud Lite (1.245 ₺/ay, 2 kullanıcı) | 12.450 ₺ | yıllıkta 1.500 hediye (yeter) | ~12.450 ₺ |
| Logo Cloud Basic (2.470 ₺/ay, 1 kullanıcı) | 24.700 ₺ | + ek kullanıcı 990 ₺/ay | ~36.580 ₺ (3 kullanıcı ile) |
| Paraşüt (940 ₺/ay) | 11.280 ₺ | yıllıkta 300 hediye | ~11.280 ₺ |
| BizimHesap Temel Ticaret (870 ₺/ay) | 10.440 ₺ | 2×490 ₺ = 980 ₺ | ~11.420 ₺ |
| KolayBi Ofis Standart (900 ₺/ay, KDV dahil) | 10.800 ₺ (KDV dahil) | 5.000 kontör dahil | ~10.800 ₺ |
| Mikro Jump kiralık (1 kullanıcı) | 52.650 ₺ ilk yıl | e-Fatura +51.900 ₺ | ~104.550 ₺ |

**Konum:** İŞBEY, pazarın en ucuz giriş paketi (390 ₺/ay) ve en hızlı büyüyen eklentileri (mali müşavir, bayi, AI, saha) tek çatı altında sunan ürün. Fiyat avantajı: Başlangıç paketi **Logo Cloud Lite'ın 1/3'ü** (390 vs 1.245 ₺/ay), Profesyonel paket (790 ₺) hâlâ **Logo Cloud Lite'tan ucuz** ve 5 kullanıcı içeriyor.

> **Dikkat (dürüstlük notu):** İŞBEY'in 390/790/1290/2490 ₺ plan fiyatları `subscriptionPlans` koleksiyonundan (`/api/v1/plans`) gelir (Starter 2 kullanıcı, Pro 5, Premium 15, Enterprise 100). Ayrı eski bir `db.plans` kataloğu da var (Starter 950 ₺; `/api/services` yolu) — **iki katalogdur, çelişki değil**, ama satışta hangi fiyatın konuşulduğu netleştirilmeli (bkz. §5 Z4). Hediye kontör/deneme süresi pazarlama kiti `docs/06`'dan; gerçek faturalama akışı test edilmedi.

---

## 4. İŞBEY'İN GÜÇLÜ OLDUĞU ALANLAR (satışta kullanılacak kanıtlı farklar)

1. **Kendi entegratörü + canlı GİB akışı** (Hızlı Bilişim): Logo Cloud'da e-Fatura "eLogo entegratör hesabı + kontör" ile; İŞBEY'de kendi entegratör bağlantısı, e-Defter, e-SMM, e-İrsaliye, gelen/giden belge aktarımı tek yerde.
2. **4 maliyet yöntemi** (FIFO, LIFO, hareketli ortalama, son alış) — Logo Lite'ta tek yöntem.
3. **Rezerve / kullanılabilir stok ayrımı** + kritik stoktan **otomatik tedarik siparişi** — Logo'da yok.
4. **Teminat mektupları, çek kısmi tahsil, taksit planı, cari bakiye kapama** — Logo Lite'ta yok ya da temel.
5. **Saha satış/mobil POS/barkodlu hızlı satış** — Logo Lite'ta yok.
6. **AI asistan + nakit akış tahmini** — Logo Cloud'da yapay zekâ var; İŞBEY'de ayrıca anomali ve tahmin.
7. **Mali müşavir portföyü, bayi, paket/abonelik yönetimi** — Logo Cloud'da sınırlı.
8. **Fiyat:** Başlangıç 390 ₺/ay (Logo Lite 1.245 ₺/ay), yıllığa %20 indirim.

---

## 5. İŞBEY'İN ZAYIF / AÇIK NOKTALARI (rakip satışında saldırı yüzeyi)

| # | Zayıflık | Etki | Öneri |
|---|---|---|---|
| Z1 | **Sabit kıymet, üretim/MRP, dış ticaret, bütçe, onay akışı, talep yönetimi yok** | Logo Basic/Standard'a karşı üst segmentte yenik | P2: en az "onay akışı" (mevcut `approvals` altyapısı var) ve "sabit kıymet" basit modülü |
| Z2 | **5 kademe iskonto, ÖTV, tevkifat oranı, cari çalışma koşulları alanları yok** | İhracat/üretim yapan KOBİ'de eksik | P2: alan ekleme (eklemeli şema) |
| Z3 | **e-Mutabakat / online mutabakat yok** | Logo Cloud'da e-Mutabakat var | P2 |
| Z4 | **İki plan kataloğu:** `db.plans` (eski `/api/services` yolu, `plan-starter` 950 ₺) ve `db.subscriptionPlans` (yeni SaaS yolu `/api/v1/plans`, `plan-starter` 390 ₺) ayrı yaşıyor | Aynı "Başlangıç Paketi" adı iki farklı fiyatla görünebiliyor; pazarlama/satış hangi fiyatı söyleyeceğini netleştirmeli | `/api/v1/plans` (subscriptionPlans) tek referans; `db.plans` yolunu ya kaldır ya "eski/hizmet kataloğu" etiketle |
| Z5 | **Pazarlama kiti `docs/06`'daki "100 hediye kontör / 0850 300 00 00 / isbey.cloud" bazı yerde kodla uyuşmuyor** (canlı domain isbey.com.tr, `/api/health` 2.0.0) | Güven kaybı | Pazarlama kitini güncelle |
| Z6 | Rakip fiyatları hızla değişiyor (Logo 3 Eylül 2026, Paraşüt kampanya 31 Aralık 2026) | Fiyat karşılaştırması bayatlar | Çeyrekte bir yenile |

---

## 6. KAYNAKLAR

- Logo Cloud resmi ürün ve fiyat sayfası: https://www.logo.com.tr/urun/logo-cloud (fiyat: Lite 1.245 ₺/ay, Basic 2.470 ₺/ay, Standard 4.390 ₺/ay, KDV hariç; erişim 17.12.2026)
- Logo Cloud Lite resmi sayfası: https://www.logo.com.tr/urun/logo-cloud-lite (15 özellik, 10 eklenti, 2 kullanıcı)
- Logo Cloud tavsiye fiyat listesi (3 Eylül 2026'dan geçerli): https://cdn.logo.com.tr/Files/logocomtr/Uploads/Documents/logo-cloud-fiyat-listesi.pdf
- Paraşüt fiyatlandırma: https://www.parasut.com/on-muhasebe-fiyatlari (e-Fatura + Ön Muhasebe 940 ₺/ay kampanyalı, yıllık 11.280 ₺; e-Fatura programı 150 ₺/ay + 1.800 ₺ giriş; KDV hariç)
- BizimHesap fiyatlar: https://bizimhesap.com/fiyatlar (Temel Ticaret 1.250 ₺/ay, 10.440 ₺/yıl, %20 kampanya 696 ₺/ay; Tam Ticaret 1.500 ₺/ay)
- KolayBi fiyatlar: https://www.kolaybi.com/fiyatlar (Ofis Standart 1.550 ₺/ay, 10.800 ₺/yıl KDV dahil; PLUS 12.000 ₺/yıl; 5.000 kontör)
- Mikro Jump fiyat listesi: https://www.mikro.com.tr/fiyat-listesi/ (ana paket 52.650 ₺ ilk yıl; e-Fatura 51.900 ₺; e-Defter 33.450 ₺)
- Logo Netsis Wings fiyat listesi (7 Ocak 2026): https://cdn.logo.com.tr/files/logocomtr/Uploads/Documents/logo-netsis-wings-fiyat-listesi.pdf
- Karşılaştırma: https://ticarios.com/blog/on-muhasebe-programi-fiyatlari.html (Ekim 2026 özet; Logo İşbaşı 620 ₺/ay)
- İŞBEY iç kaynak: `server/db/seed.ts` (plan fiyatları), `docs/126_LOGO_CLOUD_UYARLAMA_RAPORU_2026-12-16.md` (§4–§8), `docs/06_PAZARLAMA_VE_SOSYAL_MEDYA_KITI.md`

---

## 7. YENİLEME TAKVİMİ (D6 KARARI, 2026-12-23)

Kullanıcı kararı (D6): **rakip fiyatları ÜÇ AYDA BİR güncellenir.**

| Alan | Değer |
|---|---|
| Son ölçüm | 2026-12-17 |
| Sonraki yenileme | **2027-03-17** (± 1 hafta) |
| Sonraki yenileme | 2027-06-17 |
| Sonraki yenileme | 2027-09-17 |
| Sonraki yenileme | 2027-12-17 |

Yenileme adımları: (1) Logo Cloud, Paraşüt, BizimHesap, KolayBi, Mikro, Logo İşbaşı fiyat sayfalarını oku; (2) fiyat/özellik değişikliklerini §1.1 ve §2 tablolarına işle; (3) İŞBEY tarafını güncelle (plan fiyatları `subscriptionPlans` kanonik — D1); (4) bu bölümün tarih satırını güncelle ve "Son ölçüm" tarihini değiştir.

Ara hatırlatma: Logo Cloud fiyat listesi Eylül ayında güncellenmişti (3 Eylül 2026); kampanya bitişleri (ör. Paraşüt 31 Aralık 2026) tarihlerinden ÖNCE kontrol edilir.

### 2026-12-23 notu — D1–D5 sonrası rekabet etkisi
- **D1 (plan kataloğu):** `subscriptionPlans` kanonik; `plans` görünümü türetildi → Z4'teki iki farklı fiyat çelişkisi giderildi (Başlangıç paketi tek fiyat: 390 ₺/ay).
- **D3 (iskonto/ÖTV/tevkifat):** Z2'deki "5 kademe iskonto, ÖTV, tevkifat yok" zayıflığı kapandı.
- **D4 (üretim emri):** Z1'deki "üretim yok" zayıflığı kısmen kapandı (reçete + üretim emri; MRP/planlama değil).
- **D5 (dönem kapanışı):** kalıcı yevmiye snapshot + dönem kilidi eklendi.
- Açık kalan zayıflıklar: dış ticaret, bütçe modülü, MRP/planlama (Z1 kalanı).
