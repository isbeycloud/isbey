# İŞBEY CLOUD — CODEX YÜKLEME (PUSH / YAYIN) PLANI (2026-12-17)

> **Durum** — `bc54dd7` canlıda doğrulandı. Ölçümler §8’de. Önceki bölümler yayın öncesi planı belgeliyor.
> **Ölçüm:** 2026-12-17 21:59 İstanbul · `docs/130` §7'nin devamıdır; genel runbook: `docs/86-yayin-runbook.md`.

---

## 0. ÖLÇÜLEN DURUM (2026-12-17 21:59)

| Ölçüm | Değer |
|---|---|
| Yerel `HEAD` | §1'deki 7 + plan commit'leri (Codex başlangıçta ölçsün) |
| `origin/main` (`1ffde44…`) | `1ffde44dd9198ea4736a2b947e19b401b4f3040e` |
| Fark | **0 behind**; ahead sayısı = §1 tablosu + plan commit'leri (fast-forward, force gerekmez) |
| Tracked çalışma ağacı | temiz (değişiklik yok) |
| İzlenmeyen dosya | 23 (örn. `debug-log-upl…` artıkları, `pw-local.config.ts`, `tools/dogrulama-117/`, `oldur.mjs`) — **commit'e GİRMEZ** |
| `core.hooksPath` | `.githooks` (pre-push kapısı aktif) |
| Remote | `https://github.com/isbeycloud/isbey.git` |
| Credential helper | YOK — push kimliği Windows'ta tanımlı olmalı (§5) |
| `tools/test-local.mjs` süit sayısı | **129** |

> `.git/index.lock` bu VM'de kalıntılı olabiliyor; süreç yoksa kilidi silme — `mv .git/index.lock .git/index.lock.eski` (EPERM).

---

## 1. PUSH EDİLECEK 7 COMMIT (`origin/main..HEAD`)

| # | Hash | Konu |
|---|---|---|
| 1 | `a1f2322` | Seri/lot + fiyat kaynağı genişletmesi |
| 2 | `7e319ab` | Niş belge türleri + dönem kilidi |
| 3 | `38e8fb6` | Reçete / ürün ağacı (BOM) |
| 4 | `2731b7b` | e-Mutabakat (cari mutabakat beyanı) |
| 5 | `60bda68` | Onay akışı (kural CRUD + kapı) |
| 6 | `48130c1` | Dönem kilidi sekmesi + docs/130 |
| 7 | `9ce694e` | Mail gönderici kimliği sabiti (`"İŞBEY CLOUD" <noreply@isbey.com.tr>`) |

`git --no-pager diff --stat origin/main..HEAD` → 51 dosya, +4129/−90 (bu plan dosyası hariç; planla birlikte 52 dosya). Gizli bilgi taraması: diff'te token/şifre deseni YOK.

---

## 2. YAYIN KAPISI — `npm run release:gate` (8 adım)

`node tools/release-gate.mjs --list` çıktısı (sıra BAĞLAYICIDIR):

| # | Adım | Komut | Beklenen |
|---|---|---|---|
| 1 | Typecheck | `npm run typecheck` | 0 hata |
| 2 | Lint | `npm run lint` | 0 hata (uyarılar kabul) |
| 3 | Production build | `npm run build` | PASS (tsc + vite + prerender) |
| 4 | Bağımlılık denetimi | `npm run security-audit` | 0 açık |
| 5 | Yerel süitler | `npm run test` (`tools/test-local.mjs`, 129 süit) | 129 PASS |
| 6 | Cari tutarlılık sözleşmesi | `npm run test:cari` | TÜMÜ PASS |
| 7 | Mali düzeltme sözleşmesi | `npm run test:mali` | TÜMÜ PASS |
| 8 | (isteğe bağlı) Playwright E2E | `npm run release:gate -- --with-e2e` | PASS |

**VM uyarısı:** Bu Linux VM'de tek seferde tam kapı ~178 saniye sınırına takılır. Ya Windows'ta `npm run release:gate` koş, ya da adımları ayrı ayrı koşup her çıktıyı göster (hiçbirini atlama). `tools/test-local.mjs --filter=<anahtar>` ile parçalı süit koşulabilir.

**Kapı yeşil değilse DUR.** FAIL'i PASS gösterme; bilinen kırık varsa raporda yaz.

---

## 3. KAPI SONRASI — CANLI DB YEDEĞİ (runbook §4)

Push'tan **ÖNCE** sunucuda (SSH):

```
cp data/database.prod.json data/database.prod.json.bak-$(date +%Y%m%d-%H%M%S)
sha256sum data/database.prod.json data/database.prod.json.bak-*
```

Yere indir, özetleri karşılaştır; eşit değilse DEVAM ETME. Bu dağıtımın şema notu:

- Yeni koleksiyonlar **opsiyonel/eklemeli**: `accountingPeriodLocks`, `productRecipes`, `reconciliationStatements` (+ kayıt tipinde `Invoice.invoiceSubType`, `StockMovement.productionDate`, `WaybillItem.productionDate`, ürün `shelfLifeDays`). Storage merge'de `|| []` ile korunur; eski canlı DB sorunsuz açılır, migration BACKFILL GEREKTİRMEZ.
- Onay kapısı: prod DB'de `approvalRules` seed'i yalnız non-prod'da üretilir (`isProduction()` → erken return); canlı firmada kural yoksa kapı devre dışıdır (eski davranış). Firmaya kural tanımlanırsa kapı türe/tutara göre çalışır — yanlış kural canlı faturayı **409** ile bloklar.
- Dönem kilidi: koleksiyon boşsa hiçbir dönem kilitli değildir.

---

## 4. PUSH (§5'teki uygulama sırası)

```
git config core.hooksPath .githooks   # bir kez; bu depoda zaten .githooks
git push origin main                  # pre-push kapıyı koşar; force YASAK
```

- Pre-push kapısı kırmızıysa push REDDEDİLİR. `--no-verify` / `ISBEY_SKIP_RELEASE_GATE=1` yalnız **kullanıcı onayıyla ve iz bırakarak** (docs/130 §6.2 deseni).
- Push kimliği bu VM'de YOK (credential helper boş). Windows'ta kimliği yapılandır ya da `hostinger.txt` satırındaki GitHub token'ını `GIT_ASKPASS` ile kullan — **token asla yazdırılmaz/commit'e girmez** (`hostinger.txt` zaten gitignored ve tracked değildir; doğrulanması: `git check-ignore hostinger.txt`).

---

## 5. DAĞITIM SONRASI DOĞRULAMA (runbook §9)

Kayıt altına alınacak ölçümler (dağıtım ÖNCESİ taban = 1218fe3 dağıtımı):

| Ölçüm | Beklenen |
|---|---|
| `GET /api/health` | 200 · `version 2.0.0` |
| Ana sayfa bundle adı | `assets/index-Cq7ewQ1i.js` DEĞİŞMELİ (değişmezse istemci kodu dağıtılmamış demektir) |
| Yeni uçlar oturumsuz | `GET /api/v1/recipes`, `GET /api/v1/reconciliation`, `GET /api/v1/accounting/period-locks` → 401 |
| Public mutabakat | sahte token → 404 |

> Bundle adı **değişmeden** "yayınlandı" DENMEZ. Önce/sonra bundle adı + sha256 yazılır.

---

## 6. GERİ ALMA

- Kod: önceki sürümü (1218fe3) geri koy / `git revert` + yeni push.
- Veri: §3'teki yedekten geri yükle (`tools/db-restore.mjs` — yalnız geliştirme veritabanı içindir; prod için yedek dosyayı `DATABASE_PATH` konumuna koyup sunucuyu yeniden başlat: `touch ~/domains/isbey.com.tr/hbuilds/current/nodejs/tmp/restart.txt`).
- Bu dağıtım veri YAZMAZ (yeni koleksiyonlar boş başlar); geri alma veri kaybı riski taşımaz.

---

## 7. UYGULAMA SIRASI (Codex)

1. §0'ı tekrar ölç (HEAD/origin/önde-sayı/tracked). Farklıysa **DUR ve haber ver.**
2. §2 kapısının 7 adımını KOŞ (Windows'ta `npm run release:gate`; VM'de sırayla). E2E isteğe bağlı ama önerilir.
3. §3 canlı DB yedeğini al; SHA256 karşılaştır.
4. Kullanıcı onayı al („push onayla" vb.).
5. `git push origin main` (§4). Çıktıyı kaydet.
6. §5 doğrulamasını yap; kanıtı bu dosyaya ekle (§8 KANIT).
7. Canlı Hızlı Bilişim'e belge GÖNDERME, kontör HARCAMA (CLAUDE.md md.1).

---

## 8. Yayın kanıtları — 17 Aralık 2026

GitHub `main` dalı `1ffde44` sürümünden `bc54dd7ad240c3379ac752684ab6a8e17276def6` sürümüne ilerledi. Plandaki 10 commit’e ek olarak gönderimden sonra panoya kopyalanan e-Mutabakat bağlantısının yolu düzeltildi. Regresyon testi bağlantıyı doğrudan sunucu yanıtından alarak oturum açmadan okuma ve yanıtlama akışını sınadı.

### Yayın öncesi

| Kontrol | Sonuç |
|---|---|
| Tip denetimi | Geçti |
| Kod denetimi | 0 hata, 914 uyarı |
| Üretim derlemesi | Geçti |
| Bağımlılık denetimi | 0 bulgu |
| Yalıtılmış sunucu testleri | 129 grup geçti |
| Cari tutarlılık ve mali düzeltme | İki kontrol de geçti |
| Ayrı Playwright çalışması | Seçilen 31 senaryo geçti |

Yedi aşamalı kontrol yedek öncesinde ve Git gönderiminde başarıyla tamamlandı. İzlenmeyen 23 dosya ile veritabanı yedeği gönderime dahil edilmedi.

### Yedek

Canlı uygulama, dağıtımdan önceki paket özeti ve çalışan sürecin veri dizini üzerinden doğrulandı. Özel veri klasöründe `backups/database.prod.json.bak-20261217-195743Z` oluşturuldu. Kaynak, sunucudaki yedek ve erişimi kısıtlı yerel kopya aynı SHA256 özetini verdi.

`13c261bf2261bfffc5473322351ebf0e89547dfc40252bd2c6c4d317939027dd`

### E-posta

Genel gönderim ve şifre bağlantısı için üretilen MIME başlıklarında `"İŞBEY CLOUD" <noreply@isbey.com.tr>` görüldü. SMTP oturum kimliğinin gönderici başlığından bağımsız olduğu doğrulandı. Örnek ayarlardaki `mail.hostinger.com:465` zaman aşımına uğradı. Canlı sunucunun kullandığı `smtp.hostinger.com:465` üzerinde TLS 1.3 bağlantısı kuruldu ve EHLO yanıtı 250 oldu. Testte SMTP oturumu açılmadı ve gerçek alıcıya e-posta gönderilmedi.

### Canlı doğrulama

17 Aralık 2026 saat 23.03’te (İstanbul) `/api/health` 200, `healthy` ve sürüm `2.0.0` döndürdü. Her iki canlı dosyanın SHA256 özeti de yerel üretim derlemesiyle eşleşti.

| Aşama | Dosya | SHA256 |
|---|---|---|
| Önce | `index-Cq7ewQ1i.js` | `504a9f90a0ad10074583ca9b9586e346cc57fae9c50b4f6ce63eaa3c0c2f99ea` |
| Sonra | `index-D-Y-8z-6.js` | `a34a23617862014fe31cee83bd6e8879187c0da864b6cfccc565122e14edaf98` |
| Önce | `App-Ci4Mo1qP.js` | `a8a5c02b03efac54477c168f0320aa85bd7c2c442c08480373bb123df7c6928f` |
| Sonra | `App-CYk8sVbC.js` | `bdcd36768c9581632ef5a31f680deafbf553fcc426252483bfb21aee4376eb3f` |

Oturumsuz GET isteklerinde `/api/v1/recipes`, `/api/v1/reconciliation` ve `/api/v1/accounting/period-locks` 401 döndürdü. `/api/v1/reconciliation-public/:token` adresinde geçersiz test değeriyle 404 doğrulandı. Canlı belge gönderilmedi ve kontör kullanılmadı.

## 9. Sonraki yayın — 18 Aralık 2026

`bc54dd7` → `b4b12a7` gönderiminin test sonuçları, sunucu yedeği ve canlı dosya özetleri [132 numaralı planın 6. bölümünde](132_CODEX_IS_PLANI_2026-12-18.md) kayıtlıdır.
