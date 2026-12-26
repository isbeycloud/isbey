# 138 — İŞBEY CLOUD tanıtım sayfası ve yönetici hesabı

25 Aralık 2026 · Yayın öncesi inceleme

Tanıtım sayfası, ürünün beş ekranını örnek kayıtlarla gösteriyor. Ana sayfa görseli ilk bölümde yer alıyor. Cari hesaplar, satış faturaları, stok ve raporlar galeride bulunuyor. Altı kısa açıklama ön muhasebenin işletmedeki kullanımını örnekliyor.

## Medya ve mobil görünüm

Yerel üretim derlemesini Chrome’da 900 piksel yükseklikte sınadım. Görsellerin çözümlendiğini, sayfanın yatay kaydırma gerektirmediğini ve video oynatıcının zaman sayacının ilerlediğini ölçtüm.

| Genişlik | Ekran görselleri | Yatay taşma | Video |
|---|---|---|---|
| 320 px | 5/5 | 0 px | Başladı |
| 390 px | 5/5 | 0 px | Başladı |
| 768 px | 5/5 | 0 px | Başladı |
| 1440 px | 5/5 | 0 px | Başladı |

Beş WebP dosyası 1440 × 900 piksel ve toplam 344.330 bayt. Video ile poster 1280 × 800 piksel. Yedi medya dosyası toplam 1.022.100 bayt tutuyor. Bu değer dosyaların toplam boyutudur. Sayfa, galeriyi gecikmeli yükleyecek ve kullanıcı başlatana kadar videoyu önceden indirmeyecek şekilde ayarlandı.

Oynatıcı dört genişlikte de duraklatılmış hâlde açıldı ve kontroller görünürdü. Ayrıca 1280 × 800 pencerede sessiz oynatma 24,2 saniyede hatasız tamamlandı. Sayfadaki 24 saniye ifadesi yuvarlanmış süredir.

## Arama motorlarına sunulan içerik

Üretim sayfasının yapılandırılmış verisinde 21 soru ve yanıt, beş ekran görüntüsü ve tanıtım videosu var. Ana adres https://isbey.com.tr/ ve video adresi https://isbey.com.tr/ekranlar/tanitim.mp4 olarak ölçüldü. Bu kontrol arama sonuçlarındaki sıralamayı ölçmez.

## Yönetici kullanıcı adı

Hızlı Bilişim havuzundan firma açıldığında yönetici kullanıcı adı için önce e-postanın @ öncesindeki bölümü kullanılıyor. Kullanılabilir karakter kalmazsa firma adı, o da uygun değilse yetkili adı seçiliyor. Önizleme ve sunucu ortak yardımcı işlevi kullanıyor. Mevcut hesapların adları topluca değiştirilmedi.

## Test kapsamı ve yayın öncesi yedek

Yedi yayın kontrolü geçti. 141 yerel süitte hata çıkmadı. Bağımlılık denetimi sıfır bulgu bildirdi.

Playwright ilk koşumda 225 başarılı ve 6 başarısız sonuç verdi. Dört istek HTTP 429 aldı ve iki senaryo zaman aşımına uğradı. Aynı altı senaryo temiz yerel sunucularda testler ve istek sınırları değiştirilmeden geçti. İki günlükteki başarılı sonuçlar proje, dosya, satır ve senaryo adına göre sayıldığında 53 dosyada 231 benzersiz test doğrulandı. Bunlara 13 tanıtım ve SEO senaryosu ile yönetici kullanıcı adı önizlemesi dahil.

Yayın öncesinde canlı ana paket index-DZhm-Qa8.js ve uygulama paketi App-BDfu4dxJ.js idi. Çalışan uygulamanın veri yolu doğrulandı. Sunucuda 9.634.050 baytlık database.prod.json.bak-20261225-200034Z yedeği oluşturuldu. JSON okundu. Kaynak ve kopya için PHP ve sha256sum aynı SHA256 değerini verdi.

ddb05424ee2657756afccece11c9b3ceb8399bf4d423d70585717fd9f542fd23

## Canlı doğrulama · 25 Aralık 2026

GitHub main dalı fb3bba6 sürümünden [2c82901](https://github.com/isbeycloud/isbey/commit/2c829016c2c69898b65a26e152d6b303af3fab21) sürümüne ilerledi. Gönderimde 7/7 kontrol ve 141/141 süit tekrar geçti. /api/health 200 healthy (2.0.0) döndürdü. Dokuz oturumsuz API isteği 401 döndürdü. Üç sunucu dosyası ve ortak kullanıcı adı yardımcı dosyası Git ile eşleşti.

| Canlı paket | Yerel derlemeyle eşleşen SHA256 |
|---|---|
| index-AVl0f90R.js | 8ff6ba9d6d500de6782b6f81ce1a0a943bfc1c5b7fe354ad3a4476632be5a933 |
| App-KAngxbq1.js | 160128450233345666d2f01a62bd7220690f35ead4212f5b75cc276517c6fc36 |

https://isbey.com.tr/ üzerinde dört genişlikte de görseller ve poster yüklendi, yatay taşma ölçülmedi. 24,2 saniyelik tur Chrome’da sonuna kadar oynadı. İlk 100 bayt isteği HTTP 206 döndürdü. Beş WebP, MP4, llms.txt ve sitemap.xml dosyalarının SHA256 değerleri yerel derlemeyle eşleşti.

JPEG posterin sunucudaki iki kopyası da yerel dosyayla aynıydı. HTTP üzerinden alınan kopya 123.805 yerine 117.944 bayttı. Çözünürlük 1280 × 800 kaldı. RGB kanallarında ortalama mutlak fark 255 üzerinden sırasıyla 0,54, 0,48 ve 0,50 olarak ölçüldü.
