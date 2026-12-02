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

interface LockMeta { pid: number; at: number; host: string }

function lockDirFor(file: string): string {
  return `${file}.lock`;
}

function sleepSync(ms: number): void {
  const sablon = new Int32Array(new SharedArrayBuffer(4));
  Atomics.wait(sablon, 0, 0, ms);
}

/** Sahip süreç yaşıyor mu? Aynı makinede PID ile, değilse yalnız yaşla karar verilir. */
function sahipYasiyorMu(meta: LockMeta | null): boolean {
  if (!meta) return false;
  // ⚠️ 2026-12-02'DE ÖLÇÜLEN KUSUR — `pid: 0` "SÜREÇ VAR" SANILIYORDU:
  // `process.kill(0, 0)` sinyal GÖNDERMEZ ama 0 PID'i "çağıranın süreç
  // grubu" anlamına gelir ve **her zaman başarılı olur**. Kilidi bırakırken
  // sahibi `pid: 0` ile işaretlediğimiz için o kilit SONSUZA KADAR "sahibi
  // yaşıyor" görünüyordu ve bayat devralma hiç çalışmıyordu.
  // Belirti: kayıt isteği 5 sn bekleyip hata veriyordu (E2E'de "yanıt yok").
  //
  // DÜZELTME: PID 0 ve negatif PID'ler "sahip yok" sayılır.
  if (!Number.isInteger(meta.pid) || meta.pid <= 0) return false;
  // Farklı makine (paylaşımlı disk): PID anlamsız → yalnız yaşa bak.
  if (meta.host !== os.hostname()) return Date.now() - meta.at < LOCK_STALE_MS * 2;
  try {
    process.kill(meta.pid, 0);   // sinyal göndermez, yalnız varlığını sınar
    return true;
  } catch (err: any) {
    return err?.code === 'EPERM';  // süreç var ama bize izin vermiyor
  }
}

function kilidiAl(file: string): () => void {
  const dir = lockDirFor(file);
  const metaYolu = path.join(dir, 'owner.json');
  const baslangic = Date.now();

  for (;;) {
    try {
      fs.mkdirSync(dir, { mode: 0o700 });   // ATOMİK: iki süreçten yalnız biri kazanır
      fs.writeFileSync(metaYolu, JSON.stringify({ pid: process.pid, at: Date.now(), host: os.hostname() }), 'utf8');
      let birakildi = false;
      return () => {
        if (birakildi) return;
        birakildi = true;
        // ⚠️ 2026-12-02'DE ÖLÇÜLEN KUSUR — KİLİT HİÇ BIRAKILAMIYORDU:
        // Bu ortamda (Windows bind mount) dosya/dizin SİLME `EPERM` veriyor.
        // `rmSync` sessizce yutulduğu için kilit dizini KALICI olarak kalıyordu;
        // sonraki her istek "bayat kilit" görüp silemiyor ve 5 sn bekleyip
        // hata veriyordu. E2E'de belirti: "kayıt yanıtı gelmiyor".
        //
        // DÜZELTME: kilidi bırakmak için SİLME GEREKMEZ. Sahiplik dosyası
        // boşaltılamıyorsa (EPERM) sahip PID'i ÖLÜ işaretlenir (`at: 0`).
        // Bir sonraki istek bunu bayat görür ve devralır. Böylece kilit
        // davranışı dosya sistemi izinlerine BAĞIMLI OLMAZ.
        try {
          fs.rmSync(dir, { recursive: true, force: true });
        } catch {
          try {
            // Silinemiyorsa sahibi "ölü + çok eski" olarak işaretle.
            fs.writeFileSync(metaYolu, JSON.stringify({ pid: 0, at: 0, host: os.hostname() }), 'utf8');
          } catch { /* son çare: kilit bayat kalır, devralma yolu çalışır */ }
        }
      };
    } catch (err: any) {
      if (err?.code !== 'EEXIST') throw err;
      // Kilit dolu: bayat mı?
      let meta: LockMeta | null = null;
      try { meta = JSON.parse(fs.readFileSync(metaYolu, 'utf8')); } catch { meta = null; }
      // `pid: 0` = bırakılmış ama silinememiş kilit → KESİN bayat.
      const yas = meta ? Date.now() - meta.at : Infinity;
      const kesinBayat = !meta || meta.pid === 0 || yas > LOCK_STALE_MS;

      // ⚠️ 2026-12-02 — DİZİN SİLİNEMİYORSA SAHİPLİĞİ DEVRAL.
      // Bu ortamda `rmdir` EPERM veriyor; kilit dizini HİÇ silinemiyor.
      // Bu yüzden devralma, dizini silmeye BAĞIMLI OLMAZ: sahiplik dosyası
      // atomik olarak `rename` ile ele geçirilir. `rename` aynı dosya
      // sisteminde atomiktir ve iki süreçten YALNIZ biri kazanır.
      if (kesinBayat && !sahipYasiyorMu(meta)) {
        const benim = { pid: process.pid, at: Date.now(), host: os.hostname() };
        // Önce sahipliği ele geçirmeyi dene (atomik rename).
        const gecici = path.join(dir, `.owner.${process.pid}.${crypto.randomBytes(4).toString('hex')}`);
        try {
          fs.writeFileSync(gecici, JSON.stringify(benim), 'utf8');
          fs.renameSync(gecici, metaYolu);     // ATOMİK devralma
          let birakildi = false;
          return () => {
            if (birakildi) return;
            birakildi = true;
            try { fs.rmSync(dir, { recursive: true, force: true }); }
            catch { try { fs.writeFileSync(metaYolu, JSON.stringify({ pid: 0, at: 0, host: os.hostname() }), 'utf8'); } catch { /* kilit bayat kalır */ } }
          };
        } catch { /* devralma yarışı kaybedildi → bekle ve tekrar dene */ }
      }
      if (Date.now() - baslangic > LOCK_TIMEOUT_MS) {
        throw new Error('Doğrulama kilidi alınamadı (başka bir işlem sürüyor).');
      }
      sleepSync(15 + Math.floor(Math.random() * 20));
    }
  }
}

/**
 * Okuma-değiştirme-yazmayı SÜREÇLER ARASI kilit altında çalıştırır.
 * Kilit dosya tabanlıdır; bu işlevin gövdesi `await` İÇERMEMELİDİR
 * (kilit tutulurken beklemek diğer süreçleri kilitler).
 */
export function withFileLock<T>(file: string, fn: () => T): T {
  const birak = kilidiAl(file);
  try {
    return fn();
  } finally {
    birak();
  }
}

/** Süreç içi sıralama (kilit zaten dosya tabanlı; bu yalnız sırayı korur). */
/**
 * ⚠️ 2026-12-01'DE ÖLÇÜLEN KUSUR — BU FONKSİYON DOSYA KİLİDİNİ ÇAĞIRMIYORDU.
 * Bir negatif kontrol sırasında `withFileLock` geçici olarak devre dışı
 * bırakılmış, geri yükleme sırasında buradaki `chain.then(...)` sarmalayıcısı
 * eski hâline dönmüş ve **süreçler arası kilit fiilen devre dışı kalmıştı**.
 * Belirti: 6 ayrı süreç aynı kullanıcı için aynı anda kod üretti (6 × OK).
 *
 * DÜZELTME: süreç içi sıralama (`chain`) korunur, ama ASIL iş
 * `withFileLock` içinde koşar — yani dosya kilidi HER ZAMAN alınır.
 * Bu iki katman birlikte gerekir: `chain` aynı süreçteki Promise'leri,
 * `withFileLock` farklı süreçleri serileştirir.
 */
function withLock<T>(file: string, fn: () => Promise<T> | T): Promise<T> {
  const run = chain.then(
    () => (async () => withFileLock(file, fn))(),
    () => (async () => withFileLock(file, fn))(),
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
  fs.renameSync(tmp, file);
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
function prune(file: string, now: number): void {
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
      writeFileAtomic(file, data);
    });
    prune(file, now);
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
