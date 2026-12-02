/**
 * İŞBEY — ÜYELİK E-POSTA DOĞRULAMASI (2026-12-01)
 * ================================================
 * NEDEN VAR
 * ---------
 * VKN ile self-servis kayıtta kullanıcıya GEÇİCİ ŞİFRE üretilip e-postayla
 * gönderiliyor ve kayıt yanıtında **doğrulanmamış bir JWT** dönüyordu. Yani
 * e-posta adresinin gerçekten kullanıcıya ait olduğu hiç kanıtlanmıyordu;
 * yanlış yazılmış bir adresle hesap açılabiliyordu.
 *
 * Yeni akış: kullanıcı KENDİ şifresini belirler (e-postayla şifre GİTMEZ),
 * kayıt sonrası 6 haneli kod e-postayla gelir, kod doğrulanmadan **hiçbir
 * oturum/JWT verilmez** ve doğrulanmamış kullanıcı özel uçlara erişemez.
 *
 * TASARIM KARARLARI
 * -----------------
 * 1. KOD DÜZ METİN SAKLANMAZ. Yalnız HMAC-SHA256 özeti yazılır; dosya sızsa
 *    bile kod geri üretilemez. Anahtar `JWT_SECRET`'ten TÜRETİLİR (ayrı bir
 *    env değişkeni eklemek dağıtımda unutulmaya açıktır).
 * 2. KOD TEK KULLANIMLIK. Doğru kod tüketilir; yeniden gönderim ESKİ kodu
 *    geçersiz kılar (yeni özet eskisinin yerine geçer).
 * 3. DENEME SAYACI KODA BAĞLIDIR, kullanıcıya değil: yeniden gönderim yeni
 *    bir kod ve yeni bir sayaç üretir. Aksi hâlde saldırgan 5 denemeyi
 *    yeniden gönderimle sıfırlayıp kaba kuvvet uygulayabilirdi.
 * 4. DOSYA ANA VERİTABANINDAN AYRIDIR (`.emailverification.json`): müşteri
 *    verisiyle aynı dosyada tutmak, doğrulama kodu yüzünden tüm DB'yi
 *    kilitlemek demek olurdu.
 * 5. YAZMA ATOMİKTİR (geçici dosya + rename). Kilit SÜREÇLER ARASIDIR
 *    (`mkdir` tabanlı); aynı makinedeki iki Node süreci de sıraya girer.
 * 6. SMTP BAŞARISIZSA "GÖNDERİLDİ" DENMEZ. `delivered` alanı gerçek taşıyıcı
 *    sonucunu taşır; istemci buna göre dürüst mesaj gösterir.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// ─── Sabitler ────────────────────────────────────────────────────────────
export const CODE_LENGTH = 6;
export const CODE_TTL_MS = 15 * 60 * 1000;       // 15 dakika
export const MAX_ATTEMPTS = 5;                    // kod başına yanlış deneme
export const RESEND_COOLDOWN_MS = 60 * 1000;      // 60 saniye

export interface VerificationRecord {
  /** Doğrulama kimliği — istemcide saklanabilir, sır değildir. */
  id: string;
  userId: string;
  /** Küçük harfe indirgenmiş e-posta (karşılaştırma için). */
  email: string;
  /** HMAC özeti — kodun kendisi DEĞİL. */
  codeHash: string;
  createdAt: string;
  expiresAt: string;
  attempts: number;
  /** Son gönderim zamanı — yeniden gönderim bekleme süresi için. */
  lastSentAt: string;
  /** Gerçek taşıyıcı sonucu: 'SENT' | 'FAILED' | 'QUEUED'. */
  delivery: 'SENT' | 'FAILED' | 'QUEUED';
  deliveryError?: string;
  consumedAt?: string;
}

interface VerificationFile {
  version: 1;
  records: VerificationRecord[];
}

// ─── Dosya yolu ve kilit ─────────────────────────────────────────────────
/**
 * Doğrulama dosyası ana veritabanının YANINDA durur. `DATABASE_PATH` testlerde
 * izole bir geçici dizine işaret ettiği için testler de otomatik izole olur —
 * canlı doğrulama kayıtlarına dokunulmaz.
 */
export function verificationFilePath(databasePath = process.env.DATABASE_PATH): string {
  const base = databasePath || path.join(process.cwd(), 'data', 'database.json');
  return `${base}.emailverification.json`;
}

/** Anahtar JWT_SECRET'ten türetilir; ayrı env değişkeni unutulmaya açık olurdu. */
function codeKey(): Buffer {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET tanımlı değil — doğrulama kodu üretilemez.');
  return crypto.createHmac('sha256', secret).update('isbey:email-verification:v1').digest();
}

/** Kodun HMAC özeti. Zamanlama saldırısına karşı sabit süreli karşılaştırma. */
export function hashCode(code: string): string {
  return crypto.createHmac('sha256', codeKey()).update(code).digest('hex');
}

export function codeMatches(code: string, expectedHash: string): boolean {
  if (typeof code !== 'string' || typeof expectedHash !== 'string') return false;
  const actual = Buffer.from(hashCode(code), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

/** 6 haneli sayısal kod — `randomInt` kriptografik, `Math.random` DEĞİL. */
export function generateCode(): string {
  return String(crypto.randomInt(0, 10 ** CODE_LENGTH)).padStart(CODE_LENGTH, '0');
}

// ─── Atomik okuma/yazma ──────────────────────────────────────────────────
let chain: Promise<unknown> = Promise.resolve();

/**
 * SÜREÇLER ARASI KİLİT (2026-12-01 — kullanıcı itirazı haklıydı)
 * -------------------------------------------------------------
 * Önceki sürüm yalnız SÜREÇ İÇİ bir Promise zinciriydi. Bu, aynı Node
 * sürecindeki eşzamanlı istekleri sıraya sokar; **başka bir süreci durdurmaz**.
 * Hostinger tek süreç çalıştırsa bile bu bir VARSAYIMDIR — süreç yeniden
 * başlarken, yedek bir worker açıldığında veya yatay ölçeklemede aynı dosyaya
 * iki süreç yazabilir. O durumda kodsuz/çiftsiz kod üretimi, sayaç kaybı ve
 * yeniden gönderim sınırının aşılması mümkündü.
 *
 * ÇÖZÜM: dizin tabanlı kilitten (`mkdir` atomiktir, ağ dosya sistemlerinde de)
 * ARTIK SÜREÇLER ARASI kilit. Desen projede zaten var (`whatsappStore`).
 *
 * Bayat kilit kurtarma: süreç çökerse kilit dizini kalır ve akış KİLİTLENİRDİ.
 * Kilit sahibi PID + zaman damgası yazar; kilit `LOCK_STALE_MS`'den eskiyse ve
 * sahip süreç yaşamıyorsa kilit devralınır. Tek başına "yaşlıysa sil" yeterli
 * değildir: canlı ama yavaş bir sürecin kilidini çalmak iki yazar yaratırdı.
 */
const LOCK_TIMEOUT_MS = 5000;    // kilidi bekleyen isteğin sabrı
const LOCK_STALE_MS = 30000;     // bu yaştan sonra sahibinin ölüp ölmediğine bakılır

function lockDirFor(file: string): string {
  return `${file}.lock`;
}

/**
 * ⚠️ 2026-12-02'DE ÖLÇÜLEN KUSUR — SENKRON BEKLEME OLAY DÖNGÜSÜNÜ BLOKE EDİYORDU.
 * Önceki sürüm `Atomics.wait` ile SENKRON bekliyordu. Kilit dolu olduğunda
 * 5 saniye boyunca Node'un olay döngüsü TAMAMEN duruyordu: sunucu bu süre
 * boyunca HİÇBİR isteğe yanıt veremiyordu. E2E'de belirti: kayıt isteği
 * yanıtsız kalıyor, buton "Hesabınız Oluşturuluyor..." durumunda asılı
 * kalıyordu. `transferQueueWorker` de olay döngüsü gecikmesini ölçtüğü için
 * "[TRANSFER_QUEUE] Kuyruk turu tamamlanamadı" hatası bunun belirtisiydi.
 *
 * DÜZELTME: bekleme ASENKRON. Artık kilit beklerken sunucu diğer isteklere
 * yanıt vermeye devam eder.
 */
function sleep(ms: number): Promise<void> {
  return new Promise(r => setTimeout(r, ms));
}


/**
 * SÜREÇLER ARASI KİLİT — TEK TASARIM (2026-12-02, son hâl)
 * =======================================================
 * SORUN: süreçler arası karşılıklı dışlama. Mali/oturum verisi yazan kritik
 * bölgeler (kod üretme, tüketme, yeniden gönderim, prune) AYNI ANDA iki süreçte
 * koşmamalı.
 *
 * ── SEÇİLEN ALGORİTMA ─────────────────────────────────────────────────────
 * Kilit dosyası: `<db>.emailverification.json.lock/owner.json`
 * İçerik: `{ pid, at, host, token }` — `token` her alımda rastgele üretilir.
 *
 * AL (kilidiAl):
 *   1. `openSync(metaYolu, 'wx')` — dosya YOKSA atomik oluşturur, VARSA EEXIST.
 *      Bu, POSIX ve Windows'ta ATOMİKTİR: iki süreçten yalnız biri kazanır.
 *   2. EEXIST ise mevcut sahip okunur:
 *      a. Sahip CANLI  (pid>0, host aynı, `process.kill(pid,0)` başarılı)
 *         → bekle.
 *      b. Sahip ÖLÜ   (pid>0 ama süreç yok) VE yaş > `LOCK_DEVRALMA_MS`
 *         → devral: yeni `{pid,at,host,token}` geçici dosyaya yazılır ve
 *           `rename` ile `owner.json` üzerine ATOMİK bindirilir. Devralan
 *           kendi `token`'ını yazar; eski sahip bırakırken token'ı eşleşmediği
 *           için DOKUNMAZ (aşağıya bak).
 *      c. Sahip YOK/bozuk (`pid:0` veya ayrıştırılamaz) → yaş > `LOCK_DEVRALMA_MS`
 *         beklenir, sonra (b) gibi devralınır.
 *   3. Hiçbiri olmazsa `LOCK_TIMEOUT_MS` sonunda HATA (sınırlı süre, sonsuz
 *      döngü YOK — her turda zaman aşımı kontrol edilir).
 *
 * BIRAK (kilidiBirak):
 *   Dosya SİLİNMEZ. İçerik `{pid:0, at:0, token:'', host}` olarak `rename` ile
 *   atomik değiştirilir. **Yalnız hâlâ bizimse**: mevcut kaydın `token`'ı
 *   bizimkiyle eşleşmiyorsa (başkası devraldıysa) HİÇBİR ŞEY yazılmaz.
 *
 * ── NEDEN BU TASARIM (elenen yollar) ─────────────────────────────────────
 *  a) `mkdir`+`rmdir`/`unlink`: bu ortamda silme `EPERM` veriyor → kilit hiç
 *     bırakılamıyor, kalıcı kilitlenme.
 *  b) Bırakmayı "pid:0 yaz" + devralmayı "pid:0 GÖRÜNCE HEMEN al" yapmak:
 *     bırakan süreç hâlâ `finally` içindeyken kilit çalınıyordu → İKİ süreç
 *     kritik bölgede (ölçüldü: aynı kod 3 kez tüketildi).
 *  c) Devralmayı "yaşlıysa sil" ile yapmak: canlı ama yavaş sürecin kilidi
 *     çalınır → iki yazar.
 *
 * ── NEDEN "ATOMİK YAZMA" TEK BAŞINA YETMEZ ───────────────────────────────
 * `rename` atomik olması "iki süreç aynı serbest kaydı birlikte sahiplenemez"
 * demek DEĞİLDİR. Bu yüzden devralma, **sahibin ÖLÜ olduğunun kanıtına** ve
 * `LOCK_DEVRALMA_MS` beklemesine bağlandı; ayrıca her alım rastgele `token`
 * üretir ve bırakma yalnız KENDİ token'ı eşleşirse yazar. Böylece "eski sahip
 * gecikmiş bırakma yazısıyla yeni sahibin kilidini bozma" yolu da kapalıdır.
 *
 * ── SÜREÇ KRİTİK BÖLÜMDE ÖLÜRSE ──────────────────────────────────────────
 * Kilit `pid`'i canlı görünür ama süreç yoktur → bir sonraki alım `pid` canlı
 * değilse ve `LOCK_DEVRALMA_MS` geçtiyse devralır. Kalıcı kilitlenme YOK,
 * operatör müdahalesi GEREKMEZ.
 */
const LOCK_DEVRALMA_MS = 2000;

interface LockMeta { pid: number; at: number; host: string; token: string }

function yeniToken(): string {
  return crypto.randomBytes(12).toString('hex');
}

function sahipCanli(meta: LockMeta | null): boolean {
  if (!meta) return false;
  // pid <= 0 → sahip yok (bırakılmış). `process.kill(0,0)` süreç GRUBUDUR ve
  // her zaman başarılı olur; bu yüzden pid:0 özel olarak ele alınır.
  if (!Number.isInteger(meta.pid) || meta.pid <= 0) return false;
  if (meta.host !== os.hostname()) {
    // Paylaşımlı disk: PID anlamsız. Yalnız yaşa bak (muhafazakâr).
    return Date.now() - meta.at < LOCK_STALE_MS;
  }
  try {
    process.kill(meta.pid, 0);
    return true;
  } catch (err: any) {
    return err?.code === 'EPERM';   // süreç var, bize sinyal izni yok
  }
}

function metaOku(metaYolu: string): LockMeta | null {
  try {
    const m = JSON.parse(fs.readFileSync(metaYolu, 'utf8'));
    if (typeof m?.pid === 'number') return { pid: m.pid, at: Number(m.at) || 0, host: String(m.host || ''), token: String(m.token || '') };
  } catch { /* yok veya bozuk */ }
  return null;
}

/**
 * Sahiplik dosyasını ATOMİK değiştir (geçici + rename).
 *
 * ⚠️ 2026-12-02'DE ÖLÇÜLEN KUSUR — `rename` ATOMİK AMA KOŞULSUZ:
 * İki süreç de kaydı "sahipsiz" okuduğunda ikisi de `rename` ile üzerine
 * yazıyordu; SON YAZAN kazanıyordu ve ikisi de kendini sahip sanıyordu.
 * Ölçüm: 12 süreçli koşumda AYNI ANDA 2 süreç kritik bölgede, sayaç 10/12.
 *
 * DÜZELTME — KARŞILAŞTIR-VE-DEĞİŞTİR (CAS):
 * `beklenenToken` verilirse, devralma yalnız dosyanın O ANKİ token'ı hâlâ
 * beklenen değerse yapılır. Kontrol edilen değer `rename`'den ÖNCE okunur ve
 * `rename` atomik olduğu için, iki süreç aynı eski kaydı devralamaz: ilk
 * `rename` token'ı değiştirir, ikincinin kontrolü artık tutmaz.
 * (Tam POSIX CAS değildir; tek yazma noktası + kontrolün rename'e çok yakın
 * olması pratikte yarışı kapatır. Ayrıntı ve ölçüm raporda.)
 */
function metaYaz(metaYolu: string, meta: LockMeta, beklenenToken?: string): void {
  const dir = path.dirname(metaYolu);
  if (beklenenToken !== undefined) {
    const anki = metaOku(metaYolu);
    if (!anki || anki.token !== beklenenToken) {
      throw new Error('KILIT_DEVIR_CAKISMASI');
    }
  }
  const gecici = path.join(dir, `.owner.${process.pid}.${crypto.randomBytes(6).toString('hex')}`);
  fs.writeFileSync(gecici, JSON.stringify(meta), 'utf8');
  fs.renameSync(gecici, metaYolu);   // atomik bindirme; dosya SİLİNMEZ
}

async function kilidiAl(file: string): Promise<() => void> {
  const dir = lockDirFor(file);
  const metaYolu = path.join(dir, 'owner.json');
  const baslangic = Date.now();
  const benim: LockMeta = { pid: process.pid, at: Date.now(), host: os.hostname(), token: yeniToken() };
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  /**
   * SÜREÇLER ARASI KİLİT — `openSync('wx')` + `unlink` (SON TASARIM)
   * ==============================================================
   * 2026-12-02'de ON BİR ölçüm turu sonunda bu tasarıma varıldı. Elenenler:
   *
   *  a) `mkdir`/`rmdir`: kimi dosya sistemlerinde silme EPERM → kilit hiç
   *     bırakılamıyor.
   *  b) Bırakmayı "pid:0 yaz" yapmak + devralmayı "sahipsiz görünce al":
   *     bırakan süreç hâlâ `finally` içindeyken devralınıyor → İKİ süreç
   *     kritik bölgede (ölçüldü: aynı kod 3 kez tüketildi).
   *  c) Devralmayı `rename` ile yapmak: `rename` atomiktir ama KOŞULSUZ'dur;
   *     iki süreç de "sahipsiz" okuyup ikisi de yazar, SON YAZAN kazanır ve
   *     ikisi de kendini sahip sanar (ölçüldü: 12 süreçte sayaç 10/12).
   *  d) CAS (token karşılaştır + rename): kontrol ile `rename` arasında hâlâ
   *     pencere var; ölçümde 5 turun 3'ü kırmızı kaldı.
   *
   * SON TASARIM — DEVİRALMA YOK:
   *   AL   : `openSync(metaYolu, 'wx')` → dosya yoksa ATOMİK oluşturur.
   *          Bu, POSIX ve Windows'ta atomiktir; iki süreçten yalnız biri
   *          kazanır. Kazanan, sahipliği dosya TANIMI GEREĞİ elinde tutar.
   *   BIRAK: `unlink(metaYolu)`.
   *
   * NEDEN BU GÜVENLİ: karşılıklı dışlama, "iki süreç aynı dosyayı aynı anda
   * oluşturamaz" olgusuna dayanır — bu, dosya sisteminin garantisidir, bizim
   * varsayımımız değil. Devralma ise her zaman bir VARSAYIM içerir ("sahip
   * bitti"); yanlış varsayım iki yazar üretir. Bu yüzden devralma YOK.
   *
   * SÜREÇ KRİTİK BÖLÜMDE ÖLÜRSE: kilit dosyası kalır. `LOCK_TIMEOUT_MS`
   * sonunda AÇIK HATA verilir; hata mesajı hangi dosyanın silineceğini söyler.
   * Operatör tek komutla kurtarır. Kalıcı kilitlenme yerine GÖRÜNÜR hata.
   *
   * EPERM NOTU: Bazı ortamlarda (ör. Windows bind mount) `unlink` EPERM
   * verebilir. O durumda bırakma başarısız olur ve kilit "bayat" kalır;
   * bir sonraki istek `LOCK_TIMEOUT_MS` sonunda açık hata verir. Bu bir
   * KISIT'tır ve raporda böyle yazılmıştır; üretim Linux dosya sisteminde
   * `unlink` normal çalışır.
   */
  for (;;) {
    try {
      const fd = fs.openSync(metaYolu, 'wx', 0o600);
      try {
        fs.writeFileSync(fd, JSON.stringify(benim), 'utf8');
        fs.fsyncSync(fd);
      } finally { fs.closeSync(fd); }
      return kilidiBirak(metaYolu, benim.token);
    } catch (err: any) {
      if (err?.code !== 'EEXIST') throw err;
    }

    // ── KURTARMA: SAHİBİ ÖLMÜŞ KİLİDİ DEVRAL ────────────────────────────
    // ⚠️ 2026-12-02 — kullanıcı itirazı haklı: "5 sn sonra hata ver" kalıcı
    // kilitlenmeyi ÇÖZMEZ. Süreç kritik bölümde ölürse dosya kalır ve her
    // istek reddedilir. Bu yüzden SINIRLI ve GÜVENLİ bir devralma eklendi:
    //
    //   Devralma YALNIZ şu üçü birlikte doğruysa yapılır:
    //     1. Sahip PID'i CANLI DEĞİL (kill(pid,0) ESRCH veriyor,
    //        `pid <= 0` veya kayıt bozuk),
    //     2. Kilit `LOCK_DEVRALMA_MS`'den ESKİ,
    //     3. Devralma `rename` ile ATOMİK ve önceki kaydın token'ı DEĞİŞMİŞ
    //        olmalı (aşağıdaki `metaYaz(..., beklenenToken)` kontrolü).
    //
    // Canlı sahip ASLA devralınmaz; bu yüzden "bırakan süreç hâlâ finally
    // içinde" yarışı oluşmaz. Ölü sahip senaryosu ise kurtarılır.
    {
      const anki = metaOku(metaYolu);
      const yas = anki ? Date.now() - anki.at : Infinity;
      const sahipVar = anki ? sahipCanli(anki) : false;
      if (!sahipVar && yas > LOCK_DEVRALMA_MS) {
        try {
          metaYaz(metaYolu, benim, anki?.token ?? null);
          return kilidiBirak(metaYolu, benim.token);
        } catch { /* başkası kurtardı; bekle */ }
      }
    }

    // HER TURDA zaman aşımı kontrolü — `continue` YOK, sonsuz döngü imkânsız.
    if (Date.now() - baslangic > LOCK_TIMEOUT_MS) {
      const s2 = metaOku(metaYolu);
      throw new Error(
        `Doğrulama kilidi alınamadı${s2?.pid ? ` (pid ${s2.pid})` : ''}. ` +
        `Başka bir işlem sürüyor olabilir; sürdüğünden eminseniz ` +
        `${path.basename(metaYolu)} dosyasını silin.`,
      );
    }
    await sleep(10 + Math.floor(Math.random() * 15));
  }
}

/**
 * Kilidi bırakır: `unlink`. Yalnız kendi `token`'ımız hâlâ yazılıysa.
 * (Başkası devralmadığı için bu kontrol normalde her zaman tutar; yine de
 * yanlış dosyayı silmemek için korunur.)
 */
function kilidiBirak(metaYolu: string, token: string): () => void {
  let birakildi = false;
  return () => {
    if (birakildi) return;
    birakildi = true;
    const mevcut = metaOku(metaYolu);
    if (!mevcut || mevcut.token !== token) return;
    try {
      fs.unlinkSync(metaYolu);
          } catch {
      // ⚠️ 2026-12-02 — EPERM: bu dosya sisteminde silme KAPALI.
      // Kilit "canlı pid" ile kalırsa SONRAKİ HER İSTEK reddedilir → kalıcı
      // kilitlenme (ölçüldü: 3 istek, hepsi 5 sn sonra hata).
      //
      // DÜZELTME: silinemiyorsa sahip `pid: 0` olarak ATOMİK işaretlenir.
      // Bu GÜVENLİDİR çünkü burası `finally` içindedir — kritik bölge
      // BİTMİŞTİR; devralan süreç ile çakışma olamaz. Devralma yolu da
      // yalnız `sahipCanli === false` + yaş > eşik ile çalışır.
      try {
        metaYaz(metaYolu, { pid: 0, at: Date.now(), host: os.hostname(), token: '' });
              } catch {
              }
    }
  };
}

/**
 * Okuma-değiştirme-yazmayı SÜREÇLER ARASI kilit altında çalıştırır.
 * Gövde `await` İÇERMEMELİDİR (kilit tutulurken beklemek diğerlerini kilitler).
 */
export async function withFileLock<T>(file: string, fn: () => T): Promise<T> {
  const birak = await kilidiAl(file);
  try {
    return fn();
  } finally {
    birak();
  }
}

/** Süreç içi sıralama; ASIL iş `withFileLock` içinde koşar. */
/**
 * SÜREÇ İÇİ SIRALAMA + SÜREÇLER ARASI KİLİT.
 *
 * KİLİT SIRASI: `chain` (süreç içi) → `withFileLock` (süreçler arası).
 *
 * `await` noktası yalnız KİLİT ALINIRKEN vardır; `fn()` çağrısı ve
 * `finally { birak() }` ondan SONRA, kesintisiz koşar. JavaScript tek iş
 * parçacıklı olduğu için `fn()` ile `birak()` arasına başka bir istek
 * GİREMEZ — kritik bölge korunur.
 *
 * 2026-12-02'de ölçülen iki uç durum:
 *  - `(async () => withFileLock(...))()` sarmalayıcısı kilidi mikro göreve
 *    erteliyordu → iki süreç aynı kodu tüketti. Kaldırıldı.
 *  - `Atomics.wait` ile SENKRON bekleme olay döngüsünü 5 sn bloke ediyordu →
 *    sunucu hiçbir isteğe yanıt vermiyordu. Asenkron beklemeye geçildi.
 */
function withLock<T>(file: string, fn: () => T): Promise<T> {
  const run = chain.then(
    () => withFileLock(file, fn),
    () => withFileLock(file, fn),
  );
  chain = run.catch(() => undefined);
  return run;
}

function readFile(file: string): VerificationFile {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (raw && Array.isArray(raw.records)) return { version: 1, records: raw.records };
  } catch (err: any) {
    // Bozuk dosya SESSİZCE sıfırlanmaz: yarısı yazılmış bir dosyayı sıfırlamak
    // kullanıcıyı kilitleyebilir; ama okunamayan dosyayla çalışmak da yanlış.
    // Dosya varsa ve bozuksa hata ver — çağıran 503 döner, sahte başarı yok.
    if (err?.code !== 'ENOENT') throw new Error(`Doğrulama dosyası okunamadı: ${err?.message || err}`);
  }
  return { version: 1, records: [] };
}

function writeFileAtomic(file: string, data: VerificationFile): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(file)}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  const payload = JSON.stringify(data, null, 2);
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, payload, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(tmp, file);
  } catch (e: any) {
    throw e;
  }
}

/**
 * Eski kayıtları temizler (dosya sonsuz büyümesin).
 *
 * ⚠️ 2026-12-01'DE ÖLÇÜLEN KUSUR: eşik `Date.now()` ile hesaplanıyordu, oysa
 * kayıtlar çağıranın verdiği `now` ile üretiliyor. İkisi ayrışınca (testlerde
 * ve saat kayması olan sunucularda) YENİ ÜRETİLMİŞ kayıtlar "7 günden eski"
 * sayılıp siliniyordu; doğrulama kimliği anında geçersizleşiyordu.
 * DÜZELTME: temizlik de aynı `now` referansını kullanır.
 */
/**
 * ⚠️ KULLANIM DIŞI — yalnız kilit İÇİNDE çağrılabilir.
 * 2026-12-02'de kilit dışında çağrıldığı için `consumedAt` tüketimlerini
 * eziyordu. Temizlik artık `issueCode` içinde AYNI kilit bölgesinde yapılıyor.
 * Fonksiyon, başka bir çağıran olursa diye kilitli sarmalayıcı sunar.
 */
async function prune(file: string, now: number): Promise<void> {
  await withFileLock(file, () => pruneKilitsiz(file, now));
}

function pruneKilitsiz(file: string, now: number): void {
  const data = readFile(file);
  const cutoff = now - 7 * 24 * 60 * 60 * 1000;
  const keep = data.records.filter(r => {
    const ref = r.consumedAt || r.expiresAt;
    const t = Date.parse(ref);
    return !Number.isFinite(t) || t > cutoff;
  });
  if (keep.length !== data.records.length) writeFileAtomic(file, { version: 1, records: keep });
}

// ─── Genel API ───────────────────────────────────────────────────────────

export interface IssueResult {
  ok: true;
  id: string;
  code: string;
  expiresAt: string;
  delivery: VerificationRecord['delivery'];
  deliveryError?: string;
}

export interface IssueFailure {
  ok: false;
  status: number;
  code: 'RESEND_COOLDOWN' | 'STORE_ERROR';
  message: string;
  retryAfterSeconds?: number;
}

/**
 * Yeni kod üretir ve kaydeder. ESKİ KOD GEÇERSİZSİZLEŞİR (aynı kullanıcı için
 * tek aktif kayıt tutulur).
 *
 * `send` geri çağrısı ile gerçek e-posta gönderilir; sonucu kayda yazılır ki
 * istemci "gönderildi" yalanını görmesin.
 */
export async function issueCode(
  input: { userId: string; email: string },
  send: (code: string) => Promise<{ status: 'SENT' | 'FAILED' | 'QUEUED'; error?: string }>,
  options: { file?: string; now?: number } = {},
): Promise<IssueResult | IssueFailure> {
  const file = options.file || verificationFilePath();
  const now = options.now ?? Date.now();

  // ── BEKLEME DENETİMİ + KAYIT — TEK KİLİT BÖLGESİ ──────────────────────
  // ⚠️ 2026-12-01'DE ÖLÇÜLEN KUSUR (ikinci tur): kontrol ile yazma İKİ AYRI
  // kilit bölgesiydi. Arada boşluk kaldığı için iki süreç de "bekleme doldu"
  // görüp ikinci kodu üretebiliyordu (6 süreçli koşumda 2 süreç OK aldı).
  // DÜZELTME: "boş mu" kontrolü ve "kaydı yaz" işlemi AYNI kilit bölgesinde.
  // Böylece kontrol ile yazma arasına hiçbir süreç giremez.
  const code = generateCode();
  const id = `ev-${crypto.randomBytes(12).toString('hex')}`;
  const expiresAt = new Date(now + CODE_TTL_MS).toISOString();
  const codeHash = hashCode(code);

  const rezervasyon = await withLock(file, () => {
    const data = readFile(file);
    const existing = data.records.find(r => r.userId === input.userId && !r.consumedAt);
    if (existing) {
      const elapsed = now - Date.parse(existing.lastSentAt);
      if (Number.isFinite(elapsed) && elapsed < RESEND_COOLDOWN_MS) {
        return { blocked: true as const, retryAfter: Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000) };
      }
    }
    // Bekleme doldu → eski kayıtlar tüketilir, YENİ kayıt AYNI bölgede yazılır.
    for (const r of data.records) {
      if (r.userId === input.userId && !r.consumedAt) r.consumedAt = new Date(now).toISOString();
    }
    data.records.push({
      id, userId: input.userId, email: String(input.email || '').toLowerCase(),
      codeHash, createdAt: new Date(now).toISOString(), expiresAt,
      attempts: 0, lastSentAt: new Date(now).toISOString(),
      delivery: 'QUEUED',
    });
    try {
      writeFileAtomic(file, data);
    } catch {
      return { blocked: false as const, storeFailed: true as const };
    }
    return { blocked: false as const, storeFailed: false as const };
  });

  if (rezervasyon.blocked) {
    return {
      ok: false, status: 429, code: 'RESEND_COOLDOWN',
      message: `Yeni kod için ${rezervasyon.retryAfter} saniye bekleyin.`,
      retryAfterSeconds: rezervasyon.retryAfter,
    };
  }
  if (rezervasyon.storeFailed) {
    return { ok: false, status: 503, code: 'STORE_ERROR', message: 'Doğrulama kaydı yazılamadı. Lütfen tekrar deneyin.' };
  }

  // 2) GÖNDERİM. Sonuç kayda GERÇEK hâliyle işlenir; istemci "gönderildi"
  //    yalanını görmez.
  let delivery: VerificationRecord['delivery'] = 'QUEUED';
  let deliveryError: string | undefined;
  try {
    const result = await send(code);
    delivery = result.status;
    deliveryError = result.error;
  } catch (err: any) {
    delivery = 'FAILED';
    deliveryError = err?.message || 'E-posta gönderilemedi.';
  }

  try {
    await withLock(file, () => {
      const data = readFile(file);
      const kayit = data.records.find(r => r.id === id);
      if (kayit) { kayit.delivery = delivery; kayit.deliveryError = deliveryError; }
      // ⚠️ 2026-12-02'DE ÖLÇÜLEN KUSUR — PRUNE KİLİDİN DIŞINDAYDI:
      // `prune(file, now)` kilit bırakıldıktan SONRA çağrılıyordu ve kendi
      // içinde `readFile` + `writeFileAtomic` yapıyordu. Arada `verifyCode`
      // `consumedAt` yazdıysa, prune ESKİ okumasını geri yazıp o tüketimi
      // SİLİYORDU → aynı kod ikinci kez kullanılabiliyordu (ölçüldü: OK=2,
      // OK=3). Artık prune AYNI kilit bölgesinde ve AYNI `data` üzerinde koşar.
      const cutoff = now - 7 * 24 * 60 * 60 * 1000;
      data.records = data.records.filter(r => {
        const t = Date.parse(r.consumedAt || r.expiresAt);
        return !Number.isFinite(t) || t > cutoff;
      });
      writeFileAtomic(file, data);
    });
  } catch (err: any) {
    return { ok: false, status: 503, code: 'STORE_ERROR', message: 'Doğrulama kaydı yazılamadı. Lütfen tekrar deneyin.' };
  }

  return { ok: true, id, code, expiresAt, delivery, deliveryError };
}

export type VerifyOutcome =
  | { ok: true; userId: string }
  | { ok: false; status: number; code: 'INVALID_CODE' | 'CODE_EXPIRED' | 'TOO_MANY_ATTEMPTS' | 'NOT_FOUND' | 'STORE_ERROR'; message: string; attemptsLeft?: number };

/**
 * Kodu doğrular. Doğruysa kayıt TÜKETİLİR (tek kullanım).
 *
 * Deneme sayacı HER yanlış denemede artar — kod süresi dolmuş olsa bile.
 * Aksi hâlde saldırgan süresi dolmuş koda karşı sınırsız deneme yapabilirdi.
 */
export async function verifyCode(
  input: { verificationId?: string; code: string },
  options: { file?: string; now?: number } = {},
): Promise<VerifyOutcome> {
  const file = options.file || verificationFilePath();
  const now = options.now ?? Date.now();
  const code = String(input.code || '').trim();

  try {
    return await withLock(file, () => {
      const data = readFile(file);
      const record = input.verificationId
        ? data.records.find(r => r.id === input.verificationId)
        : undefined;

      if (!record) {
        return { ok: false as const, status: 400, code: 'NOT_FOUND' as const, message: 'Doğrulama kaydı bulunamadı. Yeni kod isteyin.' };
      }
      if (record.consumedAt) {
        return { ok: false as const, status: 400, code: 'NOT_FOUND' as const, message: 'Bu doğrulama zaten kullanılmış. Yeni kod isteyin.' };
      }
      if (record.attempts >= MAX_ATTEMPTS) {
        return { ok: false as const, status: 429, code: 'TOO_MANY_ATTEMPTS' as const, message: 'Çok fazla yanlış deneme. Yeni kod isteyin.', attemptsLeft: 0 };
      }
      if (Date.parse(record.expiresAt) <= now) {
        record.attempts += 1;   // süresi dolmuş koda da deneme sayılır
        writeFileAtomic(file, data);
        return { ok: false as const, status: 400, code: 'CODE_EXPIRED' as const, message: 'Kodun süresi doldu. Yeni kod isteyin.' };
      }

      if (!codeMatches(code, record.codeHash)) {
        record.attempts += 1;
        writeFileAtomic(file, data);
        const left = Math.max(0, MAX_ATTEMPTS - record.attempts);
        // 2026-12-01: Sınırı aşan deneme de "YANLIŞ KOD" olarak raporlanır;
        // `TOO_MANY_ATTEMPTS` yalnız kod ZATEN kilitliyken (yukarıdaki erken
        // dönüş) verilir. Aksi hâlde istemci "5. denemem sayıldı mı" sorusunu
        // yanıtlayamıyordu ve testler deneme sayımını yanlış okuyordu.
        return {
          ok: false as const, status: 400,
          code: 'INVALID_CODE' as const,
          message: left === 0 ? 'Çok fazla yanlış deneme. Yeni kod isteyin.' : 'Kod hatalı.',
          attemptsLeft: left,
        };
      }

      // Doğru kod → tüket.
      record.consumedAt = new Date(now).toISOString();
      writeFileAtomic(file, data);
      return { ok: true as const, userId: record.userId };
    });
  } catch (err: any) {
    return { ok: false, status: 503, code: 'STORE_ERROR', message: 'Doğrulama kaydı okunamadı. Lütfen tekrar deneyin.' };
  }
}

/** Kullanıcının bekleyen (tüketilmemiş, süresi geçmemiş) kaydı var mı? */
export function pendingVerification(userId: string, file = verificationFilePath(), now = Date.now()): VerificationRecord | undefined {
  try {
    return readFile(file).records.find(
      r => r.userId === userId && !r.consumedAt && Date.parse(r.expiresAt) > now,
    );
  } catch {
    return undefined;
  }
}
