# Müşteri iletişim asistanı

Cari listesindeki müşteri satırında mesaj simgesiyle açılır. WhatsApp veya e-posta için gelen mesaja yanıt, görüşme takibi ve tanışma taslağı hazırlar. Kurumsal, samimi veya kısa üslup seçilebilir. Üretilen metin düzenlenebilir, kopyalanabilir veya kullanıcının mesaj uygulamasında açılabilir. Uygulama otomatik mesaj göndermez; geçmiş veya taslakları veritabanına yazmaz.

## Gerçek yapay zekâ bağlantısı

Sunucunun gizli ortamına `OPENAI_API_KEY` ve hesaba erişimi olan model kimliği olarak `OPENAI_COMMUNICATION_MODEL` tanımlanmalıdır. Anahtar arayüze, Git'e veya mesajlara yazılmamalıdır. Uygulamayı mevcut dağıtım yöntemiyle yeniden başlatın. Bağlantı bulunmazsa durum ekranı ve taslak ucu açıkça bağlantı kurulmadığını bildirir; örnek yanıtla başarılı sonuç taklit edilmez. Hazır bilgisi ayarların varlığını belirtir; hesabın erişimi ve kotası ilk gerçek istekte doğrulanır.

Bağlantı OpenAI Responses API üzerinden yapılır. Sunucu yalnız seçilmiş müşteri/yetkili adı, firma adı, amaç/kanal/üslup ve kullanıcının yazdığı açıklama/gelen mesajı gönderir. Cari karttan telefon, e-posta, TCKN/VKN, adres, not, bakiye, fatura veya başka müşterilerin kayıtları eklenmez. Kullanıcının metne kendisinin eklediği bilgiler de gönderileceğinden bu kapsam arayüzde belirtilir. `store: false` ayarlanır; bu seçenek tüm hizmet kayıtlarının veya saklama politikalarının ortadan kalktığı anlamına gelmez.

API: `GET /api/customers/:id/communication/status`, `POST /api/customers/:id/communication/draft`. Mevcut cari router'ının doğrulanmış oturum, firma, hizmet/menü ve `customers.view` kontrollerini kullanır. Başka firmaya ait veya firmasız müşteri 404 ile reddedilir. İstek gövdesindeki firma/kullanıcı/müşteri verileri yetki kaynağı değildir. Girdi sınırları, 30 saniye zaman aşımı, sunucu süreci başına firma/kullanıcı için bir dakikada 5 deneme ve eşzamanlı istek engeli vardır. Çoklu sunucular için ortak bir kota deposu eklenmeden bu sınırlama küresel kota olarak değerlendirilmemelidir. Sağlayıcı hataları ve anahtarlar yanıta/loglara aktarılmaz. Başarısız üretimden taslak oluşturulmaz.

## Doğrulama

`server/tests/customerCommunicationTest.ts` gerçek HTTP router'ında yetki, IDOR, istek doğrulama, veri minimizasyonu, yanıt çıkarma, sağlayıcı hataları/zaman aşımı/ret/eksik yanıt, hız ve eşzamanlılık limitleri ile değişmeyen veritabanını sınar. OpenAI isteği testte taklit edilir, dış hizmete bağlanılmaz ve ücret oluşmaz. `tests/25-customer-communication.spec.ts` düzenleme, e-posta/WhatsApp bağlantıları, bağlantı yokluğu, yeniden deneme, mobil ve eski taslağın temizlenmesini sınar. Gerçek model kalitesi, anahtar ve model tanımlandıktan sonra ayrıca doğrulanmalıdır.

İsteğe bağlı WhatsApp API paneli, elle gönderim ve gelen mesaj geçmişi için ayrıca [113_WHATSAPP_CLOUD_API.md](113_WHATSAPP_CLOUD_API.md) içinde açıklanır. AI taslağı üretmek kendiliğinden mesaj göndermez.

Uygulama kaynakları yerel projede hazırlanmıştır; bu değişiklikle canlı dağıtım veya sağlayıcı etkinleştirmesi yapılmış sayılmaz.

Kaynak: [OpenAI Docs — Responses API](https://developers.openai.com/api/reference/typescript/resources/responses/methods/create).
