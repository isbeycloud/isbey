# Dövizli ürün fiyatı, resmi TL fatura, Merkez Depo ve cari virman

## Ürün ve fiyat kaynağı
Ürün kartında **Tarihli ve dövizli fiyat tanımları** alanına alış, satış veya elle tanımlı fiziksel maliyet girilir. Tutarın para birimi TRY/USD/EUR/GBP ve geçerlilik başlangıç tarihi saklanır. Aynı tür, para birimi ve tarihte tek tanım olabilir. Mevcut TL taban ve fiyat listesi alanları değiştirilmez. Yalnız dövizli satış tanımı bulunan ürün için sıfır TL tabanı sahte bir TL fiyatına dönüştürülmez.

Satış/alış faturasında kalem eklemeden önce belge para birimi ve geçerli kur seçilir. Yeni ürünlerin fiyat kaynağı seçimi mevcut kalemleri sessizce değiştirmez. Miktar değişiminden sonra maliyet fiyatını tekrar hesaplamak için satırdaki **Fiyatı güncelle** kullanılabilir. Elle değiştirilen fiyatın kaynak izi temizlenir.

- Tanımlı alış/satış: belge tarihine kadar geçerli en yeni aynı döviz tanımı; yoksa mevcut taban fiyatı. TL tabanı, dövizli belgede girilen kurla çevrilebilir. Tanımlı yabancı dövizler arasında bilinmeyen çapraz kur tahmin edilmez.
- Son alış/satış: geçerli, iptal edilmemiş gerçek fatura satırı; net seçeneğinde iskonto sonrası KDV hariç satır tutarı/miktar.
- Ortalama: uygun fatura satırlarının miktar ağırlıklı birim fiyatı. Dönemsel ortalama belge tarihinin ay başından belge tarihine kadardır.
- Giriş ortalaması ve eldeki ortalama: erişilebilir depodaki kayıtlı stok girişleri ve çıkışları.
- FIFO/LIFO: kalan giriş katmanları ve seçilen miktar üzerinden fiyat önerisi. Muhasebe/stok hareketleri bu seçenekle yeniden değerlenmez.
- Fiziksel maliyet: ürün kartındaki tarihli gerçek maliyet tanımıdır; parti/seri hareketi uydurulmaz.
- Tarihsel fiyat: seçilen belge tarihi için geçerli tanım.

Eksik/çelişkili maliyet geçmişi ve para birimi uyuşmazlığı fiyat üretmez. Dövizli fiyat tanımlarının otomatik kullanımı satış/alış fatura akışına bağlanmıştır; diğer belgelerin mevcut TL taban/listeleri korunur.

## USD kayıt, TL resmi belge
Örnek: 100 USD mal + %20 KDV = **120 USD cari borç**. Kayıt kuru 40 ise resmi belge kopyası **4.000 TL matrah + 800 TL KDV = 4.800 TL** olur.

Satış faturası, cari hareket ve stok hareketi döviz cinsiyle saklanır. Resmi XML/UBL, Hızlı Bilişim gönderim modeli ve yazdırma/PDF görünümü ayrı bir çıktı kopyasından TL hazırlanır. Kullanılan kur sonradan canlı kurdan yeniden alınmaz. Satır/vergi yuvarlaması aynı ortak hesaplayıcıyı kullanır. Eksik/geçersiz kurda gönderim/kontör rezervasyonu başlamaz. Eski, zaten düzenlenmiş belgelerin para birimleri geriye dönük değiştirilmez. Gelen alış belgesinin özgün para birimi korunur.

Cari bakiyeler ve ekstre satırları para birimine göre ayrı tutulur. USD ve TL aynı toplama eklenmez; liste, hesap penceresi ve ekstre/PDF her tutarın para birimini gösterir.

## Merkez Depo
Yeni firmalarda **Merkez Depo** oluşturulur ve varsayılan olur. Açılışta mevcut firmalar atomik işlemle kontrol edilir. Sistemce açılmış eski merkez depo kimliği korunarak adı düzenlenir; özel depolar, ürün bağları ve stok hareketleri taşınmaz/silinmez. Gerçek bir değişiklikten önce veritabanı yedeği `backups/warehouse-defaults` altında kısıtlı dosya izinleriyle oluşturulur. Tekrar çalıştırma mükerrer depo üretmez.

Ürün, fatura, irsaliye, sipariş karşılama, stok hareketi ve aktarım ekranlarında erişilebilir varsayılan depo varsa seçilir. Açıkça yapılmış geçerli seçim ve taslak deposu korunur. Kullanıcı yalnız izin verilen depoları görür; firma üyeliğindeki **Depo erişimi** kısıtlamaları genişletilmez.

## Kasadan müşteriler arası virman
**Nakit / POS → Kasa Hareketleri → Müşteriler Arası Virman**. Önce ödemenin bulunduğu müşteri, sonra karşı müşteri ve para birimi seçilir.

Ödemenin etkisini A'dan B'ye taşımak için A'ya borç, B'ye eşit alacak yazılır. İki kayıt aynı belge numarasını ve aynı para birimini taşır. Eski ödeme kaydı silinmez; etkisi izlenebilir cari virmanla aktarılır. Kasa/banka bakiyesi ve nakit hareket sayısı değişmez. Bu bir döviz alım/satımı değildir. Cari görüntüleme/güncelleme yetkileri, firma sınırı, pozitif tutar ve tekrarlı istek koruması uygulanır.
