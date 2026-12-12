# Garanti BBVA paket satın alma hazırlığı

Başvuru yapıldı. 18 Kasım 2026 itibarıyla paket ödemesi ekranı, belgeler ve banka TEST akışı kodda hazır. Banka kabul testi ve canlı tahsilat bekliyor.

## Tamamlanan hazırlık

- **Platform Ayarları → Sanal POS** ekranı test ortamının durumunu ve banka ayarlarının tanımlanıp tanımlanmadığını gösterir.
- **Faturalandırma → Paketler** seçilen dönem için aktif kataloğu kullanır. Test etkinse işlem `/paket-odeme` sayfasında devam eder. Aylık ve yıllık katalog fiyatı ilgili dönemin toplamıdır. Sipariş bedeli kuruş olarak sunucuda hesaplanır.
- Ön bilgilendirme ve sözleşme onayı, sipariş tutarı ve belge kopyalarıyla birlikte saklanır. Sonuç ekranında belgeler indirilebilir. Ana sayfanın altından `/on-bilgilendirme`, `/mesafeli-satis-sozlesmesi`, `/iptal-iade` ve `/odeme-gizlilik` sayfalarına ulaşılabilir.
- Banka, `/api/v1/package-checkout/garanti/callback` adresine form verisi gönderir. Uygulama imzayı, sipariş ve terminal bilgilerini, 3D sonucunu ve tutarı doğrular. Sunucu, `orderinq` ile tutarı ve onay kodunu teyit ettikten sonra test işlemini doğrulanmış gösterir.
- Test işlemleri faturalandırma veya paket aktivasyonu yapmaz.

## Banka testini çalıştırma

Dağıtım şablonunda (`deploy/production.env.example`) banka test alanları kapalı ve boş olarak bulunur. Mevcut özel sunucu ortamına yalnız eksik alanları ekleyin; `.env` dosyasını şablonla değiştirmeyin. Yönetim ekranı banka anahtarlarından ayrı olarak test etkinleştirmesi, vergi dahil fiyat teyidi ve hizmet sağlayıcı bilgilerinin eksikliğini gösterir. Bu göstergeler banka bağlantı testi yerine geçmez.

Uygulamanın bu sürümünde gerçek tahsilat kapalıdır: `PROD` seçimi canlı ödeme başlatmaz. Test hesabıyla banka kabulü, canlı terminal yetkileri ve doğrulanmış ödemenin faturalama/paket aktivasyonuna bağlanması tamamlanmadan gerçek para alınmaz. API kataloğundan terminal, parola veya StoreKey otomatik alınamaz; bunları banka üye işyerine tahsis eder.

1. Ayrı bir HTTPS test ortamında `PUBLIC_APP_URL` veya `APP_PUBLIC_URL` değerini kök adrese ayarlayın. Ödeme başlangıcı, dönüş ve sonuç okuma istekleri aynı uygulama örneğine ulaşmalı.
2. `.env.example` içindeki `GARANTI_*` alanlarına test terminalini ve `PACKAGE_SELLER_*` alanlarına hizmet sağlayıcının bilgilerini girin. CSP'de `form-action` kullanılıyorsa test bankası alan adını izin listesine ekleyin.
3. Katalogdaki dönem toplamlarını ve vergi dahil fiyatları teyit edin. `GARANTI_MODE=TEST`, `PACKAGE_CATALOG_TAX_INCLUDED=true` ve `GARANTI_CHECKOUT_TEST_ENABLED=true` ile test akışını açın.
4. Test kartıyla işlem başlatın. Başarılı dönüşte sonuç ekranını ve test provizyonunu bankanın panelinden karşılaştırın. İmza, tutar, kesinti ve tekrar gönderim senaryolarını da deneyin.

## Bankadan istenecek bilgiler

1. Üye işyeri ve 8 haneli terminal numarası; terminal için **3D_OOS_PAY / ortak ödeme peşin satış** modelinin açık olduğuna dair teyit.
2. Bankanın ilgili modele uygun provizyon kullanıcı adı, terminal kullanıcı adı, provizyon parolası ve 3D StoreKey. Kullanıcı adları tahmin edilmez.
3. Test hesabı, bankanın test kartları ve modelin test/kabul senaryoları. Gerçek kart kullanılmaz.
4. Sonraki canlı geçiş için terminal/model/alan adı/IP kısıtları, dönüş adresleri, taksit ve para birimi yetkileri. İlk kapsam TL, tek çekimdir; otomatik karttan yenileme kapsam dışıdır.

Bilgiler sohbete, kaynak koda veya yönetim ekranına yazılmaz. Sunucunun özel `.env` dosyasında `.env.example` içindeki `GARANTI_*` alanlarına kaydedilir. Test ve canlı kimlik bilgileri karıştırılmaz. Mevcut `APP_PUBLIC_URL` HTTPS ve kök alan adı olmalıdır.

## Sonraki uygulama / kabul kapısı

- Canlı ticari koşullar ve hizmet sağlayıcı bilgileriyle belge metinleri kesinleştirilir.
- Banka kabul testi, canlı terminal ve dönüş adresi tanımları tamamlanır.
- Doğrulanmış canlı tahsilat, faturalama ve paket aktivasyonuna bağlanır. Çok süreçli ortamda sipariş ve aktivasyon ortak bir depoda atomik olarak işlenir.

## Kaynaklar

- [Garanti BBVA 3D’li peşin satış](https://dev.garantibbva.com.tr/sanalpos-satis-pesin-3dli)
- [Garanti BBVA Ortak Ödeme peşin satış](https://dev.garantibbva.com.tr/sanal-pos-ortak-odeme-pesin)
- [Garanti BBVA sipariş sorgulama](https://dev.garantibbva.com.tr/sanalpos-sorgulama-siparis-sorgulama)
- [Ticaret Bakanlığı Mesafeli Sözleşmeler Rehberi](https://tuketici.ticaret.gov.tr/yayinlar/tuketici-bilgi-rehberi/mesafeli-sozlesmeler-hakkinda-bilgilendirme)
- [KVKK Aydınlatma Yükümlülüğü](https://www.kvkk.gov.tr/Icerik/2033/Aydinlatma-Yukumlulugu-)
