# Şifre e-postası gönderimi — 18 Aralık 2026

Kullanıcı test ve yedek doğrulamasından sonra canlıya almayı onayladı. GitHub üzerinde `main` dalı `b4b12a7` sürümünden `58b20da9cef84d835ad1001977e2efaf570a39dc` sürümüne ilerledi.

## Neden ve çözüm

SMTP oturumu açılabiliyordu. Sunucu, teknik gönderici olarak kullanılan `noreply@isbey.com.tr` adresini MAIL FROM adımında 553 ile reddetti. Aynı alan adındaki yetkili posta kutusunu 250 ile kabul etti. Şifre bağlantısı ve ortak posta servisi artık SMTP zarfında yetkili İŞBEY hesabını kullanıyor. Görünen From başlığı `"İŞBEY CLOUD" <noreply@isbey.com.tr>` olarak kaldı. Teknik adres iletinin iade adresinde görünebilir.

Açık SMTP retlerinde başarısız bağlantı iptal edilir ve yönetici yeni istekle tekrar gönderebilir. Kesin yanıt alınamayan işlemlerde aynı istek ikinci bir gönderim yapmaz. Önceki belirsiz istekler otomatik tekrarlanmadı.

## Doğrulama

- 7/7 yayın kontrolü, 130/130 sunucu test grubu, ayrıca 14/14 seçilmiş tarayıcı senaryosu geçti. Hesap testlerinde 59 HTTP kontrolü çalıştı. Oxlint 0 hata ve önceki sürümle aynı 914 uyarı bildirdi. Bağımlılık denetimi 0 açık buldu.
- İzole testlerde 553 reddi, reddedilen bağlantının iptali, aynı isteğin tekrarı ve yeni istekle başarı doğrulandı. Nodemailer ile çevrimdışı üretilen MIME iletisinde görünen gönderici ve teknik iade adresi ayrı ayrı kontrol edildi.
- Sunucunun özel dizinindeki iki yedeğin JSON içeriği okundu. Her birinin SHA256 özeti hem Python hem de sha256sum ile kendi kaynağıyla eşleşti. Dosyalar sunucu dışına çıkarılmadı.

| Sunucudaki yedek | SHA256 |
|---|---|
| `database.prod.json.bak-20261218-121947Z` | `c6db5f595b89e2dbc21c5a354c3a38141185c1706e69a9380d2f2cad515e6d38` |
| `database.prod.json.user-accounts.json.bak-20261218-121947Z` | `6f9b827427974da6c33dd6f0ce719b55543f68a43065793fd70ef1c61646af88` |

## Canlı sonuç

Saat 15.26’da (İstanbul) `/api/health` 200, `healthy` ve `2.0.0` döndürdü. Üç sunucu dosyası Git ile, iki istemci paketi yerel üretim derlemesiyle eşleşti. Oturumsuz beş korumalı uç 401 ve geçersiz mutabakat API bağlantısı 404 döndürdü.

| Aşama | Dosya | SHA256 |
|---|---|---|
| Önce | `index-6iTetTLr.js` | `39c1bbd14eaf7129b408d2acb9b003e2929d2819fdd3defda3daabbb9f88709b` |
| Sonra | `index-CM8TjOWd.js` | `7cd479e0a2891b3158b9c31b50a5fd52b9a44c8b3ed8d799c6b3c169c9163a42` |
| Önce | `App-Cl0Xt2LS.js` | `c3057d12d0c1a93c94e79d3d00cace2168c2fcf1fddc55df567ce654ef84c7d1` |
| Sonra | `App-BeWSONuh.js` | `2eb2ced14451e8177674b434d7327782fb81b51d9266d39e6436e80d5b889497` |

Dağıtılan kodun seçtiği gönderici için SMTP sunucusu MAIL FROM adımında 250 döndürdü. İşlem RSET ile sonlandırıldı. Gerçek alıcı belirtilmedi, e-posta gönderilmedi ve gelen kutusuna teslim sınanmadı.
