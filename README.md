# İŞBEY CLOUD ERP

React + TypeScript arayüz ve Express API. Node.js 24 kullanın.

## Geliştirme

```sh
npm ci
npm run dev
```

`.env.example` geliştirme ortamı içindir. Gerçek anahtarları kaynak koduna eklemeyin.

## Cari kartta GİB sorgusu

[GİB User List](https://github.com/mersel-os/gib-user-list#h%C4%B1zl%C4%B1-ba%C5%9Flang%C4%B1%C3%A7) servisini kendi ağınızda çalıştırıp GİB listelerini senkronize edin. İŞBEY sunucusunda `GIB_USER_LIST_URL` ile servisin temel adresini tanımlayın. Serviste HMAC etkinse `GIB_USER_LIST_ACCESS_KEY` ve `GIB_USER_LIST_SECRET_KEY` aynı istemciye ait olmalıdır.

Cari kartta VKN veya TCKN girip **Sorgula** seçildiğinde e-Fatura ve e-İrsaliye listelerinde arama yapılır. Eşleşen kayıt ünvanı forma aktarılır ve **Kaydet** veya **Güncelle** ile cari karta işlenir.

## Test ve sürüm paketi

```sh
npx playwright install chromium
npm run release:check
npm run release:package
```

`npm test` izole veritabanlarıyla yerel regresyon süitlerini çalıştırır. `npm run test:e2e` derlenmiş uygulamayı geçici veritabanıyla 4317 portunda açar; HTTP yetkilendirmesi, giriş/çıkış, oturum ve hız sınırını doğrular. Öncesinde `npm run build` çalışmış olmalıdır.

## Production

[Dağıtım kılavuzu](docs/57_DAGITIM_KILAVUZU.md) ve `deploy/production.env.example` dosyasını kullanın. Hedef sunucuda `npm ci --omit=dev`, `npm run preflight`, `npm start` sırasını izleyin. Production veritabanı, benzersiz hesap parolaları, alan adı ve anahtarlar ayrıca hazırlanır. Eksik veritabanı geliştirme verisine dönmez; demo parolalar production başlangıcında reddedilir.

JSON veritabanı nedeniyle tek uygulama süreci ve kalıcı disk gerekir. Canlı e-belge etkinleştirmesi ayrı sağlayıcı kabul ve geçiş prosedürüne tabidir.
