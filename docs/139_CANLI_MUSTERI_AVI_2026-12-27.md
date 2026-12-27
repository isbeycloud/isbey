# 139 — Canlı Müşteri Avı: Reachly Kurulumu ve İlk Kampanya Hazırlığı (2026-12-27)

## Seçilen repo

Adaylar (Reachly, ProspectFinder, OpenExplee, ai-lead-generation-crm) lisans, kurulum
kolaylığı ve onay kapılı gönderim açısından karşılaştırıldı. Seçim: **Reachly**
(`maximally0/reachly`, MIT). Gerekçe: Python 3.13 + Node 22 ile yerel çalışıyor;
keşif → araştırma → zenginleştirme → doğrulama adımları yerleşik; gönderim taslak
onayı ve kampanya ön-kontrolü olmadan açılmıyor. Docker kullanılmadı (bu ortamda yok).

- Kalıcı kurulum: `D:\İŞBEY\reachly` (`.gitignore`'da `/reachly/` — İŞBEY gitine girmez)
- Çalışma kopyası: `/tmp/reachly-run` (hızlı disk), veri kalıcı kopyası: `reachly/data-isbey/`
  (`reachly.sqlite3`, `vault.key`, `leads-export.csv`, `final-check.json`)
- Çalışma alanı: slug `isbey` (parola bu rapora yazılmaz; parola Reachly vault'undadır)

## Keşif sonuçları (ölçülen)

Kaynak: mevcut Sellbird kaydı `sellbird/data/exports/company-register-2026-12-25.csv`
(1.236 işletme; 105'inde web sitesi, tekil domain sayısı 105).

- İçe aktarım: **105 eklendi, 0 mükerrer**
- Araştırılan: **67/105** (kalanlarda web sitesi okunamadı/hata)
- Uygulanmış e-posta: **34** işletme (iletişim listesinden ayrıca gelenler dahil)
- Doğrulama: `unknown` 14 (MX var, posta kutusu kanıtı yok), `risky` 19 (çoğu rol
  adresi: info@/iletisim@ vb.), `invalid` 1, `unchecked` 71

Not: `unknown` durumundaki 14 adres kampanyada `allow_unknown=True` ile girildi;
`risky` adresler (rol adresleri dahil) kampanya dışı bırakıldı.

## Kampanya taslağı

- Kampanya: `376a848defd477d07e929780` — "İŞBEY CLOUD — Türkiye KOBİ ilk gönderim (sınırlı)"
- Durum: **draft** (canlı gönderim BAŞLATILMADI), limit: günde 5
- Alıcılar (4, onaylı taslak): Cem Erol Polikliniği, Tanrıverdi Hukuk, I Can Advisory,
  Vaillant Net Isı Mühendislik
- `kvkk@mudo.com.tr` satış hedefi olmadığı için **bastırıldı** (suppression kaydı var)
- Ön-kontrol (`ready=false`): gönderen/posta adresi ✓, her alıcıya tek mesaj ✓;
  eksik: **Tested sending account** ve **Incoming mail (IMAP)** kapıları.

## Neden canlı gönderim başlatılmadı?

Posta hesabı (`@isbey.com.tr`, Hostinger 465) bu çalışma ortamından `test_account`
işinde "Could not connect" aldı; 465/587/993 portları bu ortamdan zaman aşımına
uğruyor. Reachly bu durumda kampanyayı kilitliyor — bu bilinçli bir güvenlik
davranışıdır ve atlanmadı. Ayrıca kök `.env`'de IMAP bilgileri yoktur.

## Windows'ta canlıya alma adımları

1. Reachly'yi başlatın: `reachly` klasöründe `uv run --locked python scripts/start.py`
2. `http://127.0.0.1:7788/app/` adresinde `isbey` çalışma alanına giriş yapın.
3. Mailboxes bölümünde IMAP host/kullanıcı/parolasını ekleyip **Test** çalıştırın
   (SMTP testi ve IMAP akışı birlikte geçmeli).
4. Kampanya ön-kontrolünün `ready=true` olduğunu doğrulayın; taslak metinlerini
   son kez gözden geçirin.
5. Başlatırken onay metni: `SEND 4` (günlük limit 5).

Veri kaybı uyarısı: parolayı unutursanız Reachly'nin barındırılan parola sıfırlaması
yoktur; `reachly/data-isbey/vault.key` dosyasını ayrıca yedekleyin.
