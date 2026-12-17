# İŞBEY CLOUD — SATIŞ STRATEJİSİ (2026-12-17)

> Dayanak: `docs/128_RAKIP_ANALIZI_2026-12-17.md` (rakip fiyat/özellik ölçümü 17.12.2026), `docs/126_LOGO_CLOUD_UYARLAMA_RAPORU_2026-12-16.md` (§4–§8 ile kapatılan özellikler), `docs/05_MUSTERI_TANITIMI_VE_SATIS_SUNUMU.md`, `docs/06_PAZARLAMA_VE_SOSYAL_MEDYA_KITI.md`, `server/db/seed.ts` (paket fiyatları).
> **Sınır:** Bu bir strateji dokümanıdır; fiyatlar ve kampanyalar **uygulama öncesi doğrulanmalıdır**. Gerçek müşteri görüşmesi, satış verisi veya dönüşüm ölçümü yapılmamıştır; sayısal hedefler **hipotez**dir, taahhüt değildir.

---

## 1. TEK CÜMLELİK KONUM

**"Logo Cloud'un yaptığını yapan, ama sabah 9'da sahadan fatura kesebilen, mali müşavirini tek ekrana çağıran ve fiyatı Logo'nun üçte biri olan bulut ön muhasebe."**

Kanıt şeriti (hepsi bu depoda mevcut):
- 15/15 Logo Cloud Lite özelliği + 11 alanda üstünlük (`docs/128` §2)
- Fiyat: Başlangıç 390 ₺/ay vs Logo Cloud Lite 1.245 ₺/ay (`docs/128` §3)
- e-Dönüşüm: kendi entegratör akışı + e-Fatura/e-Arşiv/e-İrsaliye/e-SMM/e-Defter
- Saha/mobil POS/barkodlu satış, AI asistan, B2B portal + ödeme linki, mali müşavir portföyü

---

## 2. HEDEF SEGMENTLER (öncelik sırası)

| Sıra | Segment | Neden İŞBEY | Giriş teklifi | Beklenen engel |
|---|---|---|---|---|
| **1** | **Toptan / dağıtım KOBİ** (5–50 kullanıcı, saha satışı) | Saha sipariş → irsaliye → fatura → cari tek akış; cari bakiye kapama + çek kısmi tahsil | Profesyonel 790 ₺/ay (5 kullanıcı) | "Logo'da alışkınız" |
| **2** | **Perakende / mağaza** (POS + barkod) | Barkodlu hızlı satış, çoklu ödeme, termal fiş; Logo Lite'ta POS zayıf | Premium 1.290 ₺/ay (15 kullanıcı) | Kasa donanımı uyumu |
| **3** | **Mali müşavirler** (portföy yönetimi) | Muhasebeci erişimi, portföy, e-Defter; kendi müşterilerine satar | Kurumsal 2.490 ₺/ay (100 kullanıcı) | "Müşterilerimi bırakır mı?" |
| **4** | **e-Fatura'ya yeni geçen KOBİ** | 14 gün deneme + 100 hediye kontör; kurulum yok | Başlangıç 390 ₺/ay (2 kullanıcı) | Eğitim/onboarding |
| **5** | **İhracat yapan küçük üretici** | Döviz + kur farkı dekontu (602/656), çok döviz cari | Profesyonel 790 ₺/ay | 5 kademe iskonto/ÖTV alanları eksik (Z2) |

**Öncelik gerekçesi:** 1 ve 2'de İŞBEY'in farkı en büyük (saha + POS + entegratör), rakiplerin fiyatı en yüksek (Logo Lite 1.245 ₺'den başlıyor). 3'te ağ etkisi var (her müşavir 10–100 firma getirir). 4'te fiyat kapısı. 5'te yedek.

---

## 3. PAKET VE FİYAT POLİTİKASI

Mevcut katalog (`subscriptionPlans`, `/api/v1/plans`):
| Paket | Aylık | Kullanıcı | Yıllık | Yıllık indirim |
|---|---:|---:|---:|---:|
| Başlangıç | 390 ₺ | 2 | 3.744 ₺ (%20) | 20% |
| Profesyonel | 790 ₺ | 5 | 7.584 ₺ | 20% |
| Premium | 1.290 ₺ | 15 | 12.384 ₺ | 20% |
| Kurumsal | 2.490 ₺ | 100 | 23.904 ₺ | 20% |

**Fiyat konumlandırma:**
- Başlangıç (390 ₺) = Logo Cloud Lite'ın **%31'i**, Paraşüt/BizimHesap/KolayBi'nin **%40–%45'i**.
- Profesyonel (790 ₺) = **Logo Cloud Lite'ın %63'ü** ama **5 kullanıcı** (Logo Lite 2 kullanıcı).
- "Kullanıcı başına maliyet" tablosu üret: Başlangıç 195 ₺/kullanıcı, Profesyonel 158 ₺/kullanıcı, Premium 86 ₺/kullanıcı, Kurumsal 25 ₺/kullanıcı → **ölçek arttıkça ucuzluyor** mesajı.

**Kampanya önerisi (hipotez):**
- **Yıllık geçiş:** ilk yıl %20 indirim (mevcut yapı), yıllıkta **hediye kontör** (Logo Cloud da yıllıkta 1.500 kontör veriyor → parite).
- **Logo'dan geçiş:** Logo lisans/fatura ekran görüntüsünü getirene ilk 3 ay %50 (rakip değiştirme maliyetini düşür).
- **Referans:** bir firma getirene 1 ay bedava (bayi/mali müşavir kanalı için).
- **14 gün deneme:** kredi kartı istemeyen, otomatik ücretlendirmeyen (Paraşüt/KolayBi aynı; eşdeğerlik şart).

**Uyarı:** İki plan kataloğu (`db.plans` 950 ₺ Starter + `db.subscriptionPlans` 390 ₺ Starter) satışta karışıklık yaratır — satış ekibi **yalnız `/api/v1/plans`**'ı referans almalı; `db.plans` kaldırılmalı ya da "eski katalog" diye ayrılmalı (`docs/128` §5 Z4).

---

## 4. SATIŞ KANALLARI

| Kanal | Yaklaşım | Ölçüm |
|---|---|---|
| **Doğrudan (inbound)** | `isbey.com.tr` ücretsiz deneme → 14 gün onboarding → dönüşüm | Deneme→ücretli dönüşüm oranı |
| **Mali müşavir ağı** | Müşavir her müşteri için portföy hesabı açar, kendi fiyatıyla satar | Müşavir başına firma sayısı |
| **Bayi / iş ortağı** | Bayi portföyü (`dealer`), komisyon | Bayi sayısı, kanal cirosu |
| **Logo'dan geçiş** | Logo faturası gösterene kampanya; e-Fatura/e-Defter eşleştirme | Geçiş sayısı |
| **Pazaryeri / e-ticaret satıcıları** | BizimHesap Tam Ticaret'e karşı: e-Fatura + stok + sipariş | Segment payı |
| **İçerik/SEO** | "Logo Cloud alternatifi", "Paraşüt alternatifi", "e-Fatura programı" karşılaştırma sayfaları | Organik demo |

---

## 5. SATIŞ AKIŞI (PLAYBOOK)

1. **Keşif (5 dk):** kaç kişi, kaç depo, hangi program, kaç e-belge/ay, saha satışı var mı?
2. **Demo (15 dk) — yalnız 3 ekran:** (a) e-Fatura kes + GİB'e gönder, (b) stok→sipariş→irsaliye→fatura tek akış, (c) cari ekstre + bakiye kapama.
3. **Deneme kurulumu (aynı gün):** kredi kartsız 14 gün, hediye kontör yüklenir.
4. **Onboarding (gün 1–3):** Logo/Paraşüt'ten içe aktarma (CSV/Excel, e-Fatura geçmişi) + ilk fatura birlikte kesilir.
5. **Kapanış:** paket önerisi (kullanıcı sayısına göre), yıllığa %20 indirim.
6. **Genişletme:** POS/saha modülü, AI, bayi.

**İtiraz karşılama (kanıtlı):**
| İtiraz | Karşılık |
|---|---|
| "Logo daha bilinen" | "Logo Cloud Lite 1.245 ₺/ay, 2 kullanıcı; bizde 790 ₺/ay, 5 kullanıcı + saha + POS. Aynı 15 özellik + 11 fazlası (`docs/128`)." |
| "e-Fatura'da sorun olur mu?" | "Kendi entegratör akışımız; e-Fatura/e-Arşiv/e-İrsaliye/e-SMM/e-Defter tek yerde. 14 gün deneme." |
| "Verimi taşıyabilir miyim?" | "Excel/CSV içe aktarma + e-Fatura geçmişi aktarımı var." |
| "Muhasebem ne der?" | "Mali müşavir portföy ekranı; onun da hesabı aynı yerde." |
| "Fiyatı sonra artırır mısınız?" | "Yıllık abonelikte 12 ay fiyat sabit." (sözleşmede teyit) |

---

## 6. 30–60–90 GÜN PLANI (hipotez)

**0–30 gün — temel:**
- Fiyat kataloğu tekilleştirme (Z4) ve pazarlama kitinin güncel domain/fiyatla eşitlenmesi (Z5).
- `isbey.com.tr` üzerinde karşılaştırma sayfaları: "Logo Cloud alternatifi", "Paraşüt alternatifi", "Mikro Jump alternatifi".
- Deneme→ücretli dönüşüm hunisi için ölçüm noktaları (kayıt, ilk fatura, 3. gün, 14. gün).

**31–60 gün — kanal:**
- 20 mali müşavir görüşmesi, 5 pilot müşavir; portföy ekranı demo.
- 10 toptan/dağıtım pilotu (saha sipariş → irsaliye → fatura akışı).
- Logo'dan geçiş kampanyası (fatura gösterene 3 ay %50).

**61–90 gün — genişletme ve ürün boşlukları:**
- Z1/Z2/Z3'ten en az 1'i: **onay akışı** (mevcut `approvals` altyapısı) veya **cari çalışma koşulları + 5 kademe iskonto/ÖTV/tevkifat alanları**.
- Referans programı (1 ay bedava), vaka çalışması 3 firma.
- Yıllık plana ağırlık; aylık→yıllık geçiş kampanyası.

**Ölçülecek tek metrik seti:** deneme başlatan firma sayısı, deneme→ücretli dönüşüm %, ortalama paket (₺/ay), yıllık oran %, kanal başına ciro.

---

## 7. RİSKLER

| Risk | Etki | Önlem |
|---|---|---|
| Logo Cloud fiyat kırar / kampanya yapar | Fiyat farkı kapanır | Farkı **özellikte** anlat (saha, POS, AI, mali müşavir); fiyat savaşına girme |
| Rakip fiyat bilgisi bayatlar | Yanlış karşılaştırma | Çeyrekte bir `docs/128` yenile; satışta "tarihli" kaynak göster |
| Üst segmentte (üretim/MRP, sabit kıymet) eksik | Büyük müşteri kaybı | 90 gün içinde onay akışı; üretim müşterisine "entegrasyon" vaadi verme |
| Onboarding yükü (eğitim) | Deneme dönüşmüyor | Gün 1–3 birlikte kurulum; içe aktarma araçları |
| İki plan kataloğu karışıklığı | Yanlış fiyat teklifi | Z4 hemen kapat |
| 5 kademe iskonto/ÖTV alanı eksik | İhracat/üretim segmenti | Şema eklemeli alan (P2) |
