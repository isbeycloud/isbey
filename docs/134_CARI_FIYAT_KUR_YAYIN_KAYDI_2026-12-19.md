# Cari fiyatları, virman ve döviz dönüşümü — 19 Aralık 2026

GitHub üzerindeki `main` dalı `58b20da` sürümünden [a498d55](https://github.com/isbeycloud/isbey/commit/a498d5537bbf4d65fa268643df5c333c4d505d56) sürümüne ilerledi. Kullanıcı, testler ve sunucu yedeği doğrulandıktan sonra canlıya alınmasını onayladı. Gönderime 23 ilgisiz yerel dosya dahil edilmedi.

| Commit | İçerik |
|---|---|
| `311a6b6` | Önceki şifre e-postası yayınının kaydı |
| `04e15fb` | Cari kartlarda fiyat tipi ve para birimi, cari karttan virman, günlük kurla fiyat dönüşümü |
| `a498d55` | Cari değişimi, elle girilen kur, fiyat seçici, irsaliye ve birden çok kaynak döviz için düzeltmeler ve testler |

## Kullanım

Cari kartında fiyat tipi ile TRY, USD, EUR veya GBP seçilebilir. Yeni faturada belgeye elle girilmiş para birimi ve kur korunur. TL irsaliyede dövizli birim fiyat dönüştürülür. Farklı dövizlerde kaynak kur alınamazsa ilgili fiyat seçeneği kullanılamaz. Cari karttan **Virman Yap** seçildiğinde ilk hesap ve para birimi hazır gelir.

## Test sonuçları

- İlk tam çalışmada iki stok grubu, yerel HTTP bağlantı noktası hatası nedeniyle durdu. İkisi de tek başına geçti. Ardından 131 grubun tamamı hem tam tekrar çalışmasında hem de gönderim sırasında başarıyla tamamlandı. İki çalışmada da yedi yayın adımı geçti.
- Seçili 11 Playwright senaryosu geçti. Bunlar cari üzerinden virmanı, varsayılan fiyat tipine dönüşü, cari değişimini, geciken kur yanıtını, fiyat seçiciyi ve TL irsaliyeyi kapsadı. USD virmanında karşılıklı iki cari hareket oluştu, kasa bakiyesi değişmedi.
- Kur testlerinde izole değerler kullanıldı. 100 USD, test kuru 40 ile 4.000 TL oldu. 100 EUR, 45 ve 40 test kurlarıyla 112,50 USD oldu. Elle girilen 50 kurunu geç gelen 40 yanıtı değiştirmedi. Kur sağlanamadığında fiyat teklifi 422 ve `RATE_UNAVAILABLE` döndürdü.
- TypeScript ve üretim derlemesi geçti. Oxlint 0 hata ve 908 uyarı bildirdi. Bağımlılık denetimi açık bildirmedi.

## Yedek ve canlı doğrulama

Özel sunucu dizininde `database.prod.json.bak-20261219-121804Z` oluşturuldu. JSON okuma kontrolü geçti. Python ve sha256sum ile kaynak ve kopya için aynı SHA256 özeti elde edildi. Veritabanı sunucudan çıkarılmadı.

`c6db5f595b89e2dbc21c5a354c3a38141185c1706e69a9380d2f2cad515e6d38`

Saat 15.23’te (İstanbul) `/api/health` 200, `healthy` ve `2.0.0` döndürdü. İki JavaScript paketi yerel üretim derlemesiyle, sekiz sunucu dosyası ve paylaşılan cari doğrulama dosyası Git ile eşleşti.

| Aşama | Dosya | SHA256 |
|---|---|---|
| Önce | `index-CM8TjOWd.js` | `7cd479e0a2891b3158b9c31b50a5fd52b9a44c8b3ed8d799c6b3c169c9163a42` |
| Sonra | `index-BACijThs.js` | `afb3bdd91a92da8ba2a87bf9aaa87bb222c591d976fbec3cac256363d7918d5a` |
| Önce | `App-BeWSONuh.js` | `2eb2ced14451e8177674b434d7327782fb81b51d9266d39e6436e80d5b889497` |
| Sonra | `App-f9l3R5Pb.js` | `0aad2260ae61dec94a920e3f36f3854bf5fa7fa97ff39d9a37e9f420ea56e247` |

Oturumsuz günlük kur, mesaj, görev, reçete, mutabakat ve dönem kilidi istekleri 401 döndürdü. Geçersiz mutabakat API bağlantısı 404 döndürdü. Canlıda oturum açılarak gerçek kur alınmadı, finansal işlem yapılmadı veya belge gönderilmedi.
