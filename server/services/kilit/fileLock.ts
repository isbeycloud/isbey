import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * SÜREÇLER ARASI KİLİT — TEK KAYITLI, BAĞLANTI (LINK) TABANLI DEVRALMA
 * =====================================================================
 *
 * ── NEDEN DEĞİŞTİ (2026-12-02) ────────────────────────────────────────────
 * Önceki tasarım "sahip ölüyse `rename` ile devral" idi ve karşılıklı
 * dışlamayı BOZUYORDU: iki süreç aynı ölü kaydı okuyup ikisi de devralıyordu.
 * Ölçüm: 12 süreçli, önceden hazırlanmış tek ölü kilit senaryosunda 16 turun
 * 11'inde AYNI ANDA 2 süreç kritik bölgede. `unlink` EPERM verdiğinde
 * `pid:0` yazma yolu da aynı yarışı açıyordu (eşzamanlı 4/4 tur FAIL).
 *
 * ── DOSYA SİSTEMİ GERÇEKLERİ (bu ortamda ÖLÇÜLDÜ) ────────────────────────
 *   write / rename / link / mkdir / ftruncate / fsync  → OK
 *   **unlink / rmdir → EPERM**
 *
 * Yani "bırakma = silme" bu ortamda ÇALIŞMAZ. Bırakma, kaydı `rename` ile
 * `atil.*` adına taşıyarak yapılır: silme gerekmez, atomiktir.
 *
 * ── TASARIM ──────────────────────────────────────────────────────────────
 * Tek bir sahiplik kaydı vardır: `<veri>.lock/current`
 *
 *   AL (kilidiAlSenkron) — TEK TUR, TEK KARAR:
 *     1. İçeriği TAM yazılmış BENZERSİZ geçici dosya (`tmp.<token>`) hazırla.
 *     2. `linkSync(gecici, current)`:
 *          BAŞARILI → kilit bizim (current yoktu veya bayattı ve atıldı).
 *          EEXIST   → `current` dolu; sahibine bak.
 *     3. EEXIST ise `metaOku(current)`:
 *          CANLI sahip  → bekle (dokunma).
 *          ÖLÜ/boş     → `renameSync(current, atil.<eski>)` ile AT, sonra
 *                        ADIM 2'yi TEKRAR dene. `rename` atomiktir; aynı eski
 *                        kaydı iki süreç atamaz — biri başarılı olur, diğeri
 *                        ENOENT alır ve turu kaybeder.
 *
 *   Neden bu güvenli: devralma, "oku → karşılaştır → koşulsuz yaz" DEĞİL,
 *   "oku → ATOMİK olarak kaldır → ATOMİK olarak yeniden oluştur"dur.
 *   `rename` ve `link` çekirdek tarafında atomiktir; aynı ada iki süreç aynı
 *   anda sahip olamaz. Kaybeden süreç bir sonraki turda yeniden dener.
 *
 *   BIRAK: `renameSync(current, atil.<token>)`. Yalnız kendi token'ımız
 *   yazılıysa. Silme yok → EPERM yok.
 *
 * ÖLÜ SAHİP: `pid` canlı mı diye bakılır (`kill(pid,0)`). CANLI sahip asla
 * devralınmaz. Boş/okunamayan kayıt, `BOS_KAYIT_MS` içinde "yazılıyor"
 * sayılır (yoksa yeni yazılmış kayıt yanlışlıkla ölü görülür).
 *
 * BEKLEME: asenkron `setTimeout`; olay döngüsü BLOKE OLMAZ. Her turda zaman
 * aşımı kontrol edilir, hiçbir yol sonsuz döngüye girmez.
 *
 * SINIR: tek makine. `link`/`rename` paylaşımlı dosya sistemlerinde de
 * atomiktir. PID denetimi makine dışında anlamsızdır; farklı host'ta yalnız
 * yaşa bakılır. Yatay ölçeklemede dağıtık kilit servisi gerekir.
 */

const LOCK_TIMEOUT_MS = 5000;     // kilidi bekleyen isteğin toplam sabrı
const LOCK_STALE_MS = 30000;      // farklı host'ta sahibin bayat sayılma yaşı
const BOS_KAYIT_MS = 2000;        // boş/bozuk kaydın "yazılıyor" penceresi

export interface LockMeta {
  pid: number; at: number; host: string; token: string;
  /**
   * Süreç BAŞLANGIÇ zamanı (çekirdek `ps` alanı, saniye).
   * ⚠️ 2026-12-02'DE ÖLÇÜLEN KUSUR — PID YENİDEN KULLANIMI.
   * Kritik bölümde öldürülen sürecin PID'i kısa süre sonra YENİ bir sürece
   * verilebiliyor. `kill(pid,0)` bu yeni süreci "canlı" görüyor ve ESKİ
   * kilidi sonsuza kadar canlı sanıyordu (ölçüldü: 12 süreçli kurtarma
   * senaryosunda turun birinde sayaç 11/12 kaldı, ihlal 1).
   * DÜZELTME: PID canlı olsa bile sürecin BAŞLANGIÇ ZAMANI kayıttakinden
   * farklıysa bu BAŞKA bir süreçtir → sahip ölü sayılır.
   */
  baslangic?: number;
}

export interface FileLockOptions {
  /** Bu süre içinde kilit alınamazsa hata verilir. */
  timeoutMs?: number;
  /** Testler için: sahte saat. */
  now?: () => number;
}

function uyu(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/** Çekirdekten süreç başlangıç zamanını okur (Linux: /proc/<pid>/stat alan 22, saat tik'i). */
function surecBaslangici(pid: number): number | undefined {
  try {
    const ham = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    // Format: `pid (comm) state ...`; comm parantez içinde ve boşluk içerebilir.
    const kapanis = ham.lastIndexOf(')');
    if (kapanis < 0) return undefined;
    const alanlar = ham.slice(kapanis + 2).split(' ');
    const baslangicTik = Number(alanlar[19]);          // 22. alan (state=3'ten sonra)
    return Number.isFinite(baslangicTik) ? baslangicTik : undefined;
  } catch { return undefined; }
}

function yeniToken(): string {
  return `${process.pid.toString(36)}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Sahip kaydı CANLI mı? `pid <= 0`, boş veya bozuk kayıt = sahip yok. */
export function sahipCanli(meta: LockMeta | null, now = Date.now()): boolean {
  if (!meta) return false;
  if (!Number.isInteger(meta.pid) || meta.pid <= 0) return false;
  if (meta.host !== os.hostname()) {
    // Paylaşımlı disk: PID anlamsız. Yalnız yaşa bak (muhafazakâr).
    return now - meta.at < LOCK_STALE_MS;
  }
  try {
    process.kill(meta.pid, 0);
  } catch (err: any) {
    return err?.code === 'EPERM';   // süreç var, sinyal izni yok
  }
  // PID CANLI — ama AYNI süreç mi? PID yeniden kullanımını başlangıç zamanıyla ayır.
  const simdikiBaslangic = surecBaslangici(meta.pid);
  if (meta.baslangic !== undefined && simdikiBaslangic !== undefined && meta.baslangic !== simdikiBaslangic) {
    return false;                   // PID başka bir sürece verilmiş → eski sahip ÖLÜ
  }
  return true;
}

function metaOku(yol: string): LockMeta | null {
  try {
    const ham = fs.readFileSync(yol, 'utf8').trim();
    if (!ham) return null;
    const m = JSON.parse(ham);
    if (typeof m?.pid === 'number') {
      return { pid: m.pid, at: Number(m.at) || 0, host: String(m.host || ''), token: String(m.token || ''),
        baslangic: typeof m.baslangic === 'number' ? m.baslangic : undefined };
    }
  } catch { /* yok veya bozuk */ }
  return null;
}

/** Boş/bozuk kayıt TAZE ise "yazılıyor" kabul edilir (canlı). */
function bosKayitTaze(yol: string): boolean {
  try { return Date.now() - fs.statSync(yol).mtimeMs < BOS_KAYIT_MS; }
  catch { return false; }
}

/**
 * Dosyayı AD ALANINDAN ÇIKAR — silmeye ihtiyaç duymaz.
 * Önce `unlink` denenir (Linux'ta dosya kalabalığı olmasın); EPERM alınırsa
 * `rename` ile `atil.*` adına taşınır.
 */
function kaydiBirak(yol: string): void {
  if (!fs.existsSync(yol)) return;
  const atil = path.join(path.dirname(yol), `atil.${path.basename(yol)}.${yeniToken()}`);
  try {
    // ⚠️ ÖNCE RENAME: `current` adını atomik olarak boşaltır; devralan süreç
    // bir an sonra yeni kaydı oluşturabilir. Sıra tersine çevrilirse (önce
    // unlink) arada bir pencere kalır ve iki süreç aynı anda sahiplenebilir.
    fs.renameSync(yol, atil);
  } catch (err: any) {
    if (err?.code === 'ENOENT') return;      // zaten bırakılmış
    return;
  }
  // Artık ad alanı dışında: silmek yalnız kozmetik. EPERM olursa zararsız.
  try { fs.unlinkSync(atil); } catch { /* EPERM: atil.* olarak kalır */ }
}

/**
 * İçeriği TAM yazılmış BENZERSİZ geçici dosyayı `hedef`e ATOMİK bağlar.
 * `link` hedef varsa EEXIST verir → alma atomiktir ve "boş dosya penceresi"
 * oluşmaz (içerik `link`'ten ÖNCE tamamlanmıştır).
 */
function atomikSahiplen(hedef: string, meta: LockMeta): boolean {
  const dizin = path.dirname(hedef);
  const gecici = path.join(dizin, `tmp.${meta.token}.${Math.random().toString(36).slice(2, 8)}`);
  const fd = fs.openSync(gecici, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(meta), 'utf8');
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }

  let sahiplenildi = false;
  try {
    fs.linkSync(gecici, hedef);          // ATOMİK: hedef varsa EEXIST
    sahiplenildi = true;
  } catch (err: any) {
    if (err?.code === 'EEXIST') {
      // Normal yarış: hedefi başkası almış.
      sahiplenildi = false;
    } else {
      // 2026-12-23 — WINDOWS YEDEĞİ: bazı Windows ortamlarında (ör. antivirüs
      // taranırken ya da farklı sürücü/FS'te) hard-link `linkSync` EPERM /
      // ENOTSUP / EXDEV / EACCES dönebiliyor. Eski kod bunu yutup `false`
      // dönüyordu → kilit İLK ALIMDA bile alınamıyor, tüm kilitli uçlar 503
      // veriyordu (Windows koşumunda 17 süit). Yedek: `openSync(hedef, 'wx')`
      // (O_CREAT|O_EXCL) atomiktir; hedef varsa EEXIST. Kısa "boş kayıt"
      // penceresi `bosKayitTaze` tarafından 2 sn "yazılıyor" sayıldığından
      // güvenlidir. Not: `rename` bilinçli olarak KULLANILMAZ (hedefi ezer).
      const linkKodu = err?.code || err?.message || 'bilinmeyen';
      try {
        const hd = fs.openSync(hedef, 'wx', 0o600);
        try {
          fs.writeFileSync(hd, JSON.stringify(meta), 'utf8');
          fs.fsyncSync(hd);
        } finally { fs.closeSync(hd); }
        sahiplenildi = true;
        console.warn(`[KILIT] linkSync ${linkKodu}; O_EXCL yedek yoluyla sahiplenildi (${path.basename(hedef)}).`);
      } catch (err2: any) {
        if (err2?.code !== 'EEXIST') {
          console.warn(`[KILIT] sahiplenme başarısız: link=${linkKodu}, open=${err2?.code || err2?.message}.`);
        }
        sahiplenildi = false;
      }
    }
  }
  // Geçici adı temizle (başarılıysa hedefle aynı inode; başarısızsa artık).
  kaydiBirak(gecici);
  return sahiplenildi;
}

export interface Kilit {
  birak: () => void;
}

/**
 * Kilidi tek turda almaya çalışır. Başarısızsa `null` (çağıran bekleyip
 * yeniden dener; sonsuz döngü yoktur).
 */
/**
 * Tek turda kilidi almayı dener. `beklemeMs > 0` ise SENKRON olarak (kısa,
 * sınırlı) bekler — yalnız senkron API'ler (dosya deposu yazıcıları) içindir;
 * HTTP isteklerinde ASENKRON `kilidiAl` kullanılmalıdır.
 */
export function kilidiAlSenkron(kilitDizini: string, now: () => number = Date.now, beklemeMs = 0): Kilit | null {
  if (beklemeMs > 0) {
    const bitis = Date.now() + beklemeMs;
    for (;;) {
      const k = kilidiAlTekTur(kilitDizini, now);
      if (k) return k;
      if (Date.now() > bitis) return null;
      // Senkron bekleme: yalnız dosya deposu yazıcıları için, çok kısa.
      const hedef = Date.now() + 5;
      while (Date.now() < hedef) { /* kısa dönüş */ }
    }
  }
  return kilidiAlTekTur(kilitDizini, now);
}

function kilidiAlTekTur(kilitDizini: string, now: () => number): Kilit | null {
  fs.mkdirSync(kilitDizini, { recursive: true, mode: 0o700 });
  const current = path.join(kilitDizini, 'current');
  const benimToken = yeniToken();
  const meta: LockMeta = { pid: process.pid, at: now(), host: os.hostname(), token: benimToken, baslangic: surecBaslangici(process.pid) };

  const kilidiKur = (): Kilit => {
    let birakildi = false;
    return {
      birak: () => {
        if (birakildi) return;
        birakildi = true;
        // Yalnız KENDİ kaydımızı bırak; başkasının kaydına dokunma.
        const anki = metaOku(current);
        if (anki && anki.token !== benimToken) return;
        kaydiBirak(current);
      },
    };
  };

  // ── 1. Doğrudan sahiplen ────────────────────────────────────────────
  if (atomikSahiplen(current, meta)) return kilidiKur();

  // ── 2. Dolu: sahibine bak ───────────────────────────────────────────
  const mevcut = metaOku(current);
  const canli = mevcut ? sahipCanli(mevcut, now()) : bosKayitTaze(current);
  if (canli) return null;                       // CANLI sahip → bekle

  // ── 3. DEVRALMA — kısa süreli `guard` altında ───────────────────────
  /**
   * ⚠️ 2026-12-03'TE ÖLÇÜLEN YARIŞ (SIGKILL senaryosu, ~1/6 tur):
   * Guard'sız devralmada iki süreç aynı ÖLÜ kaydı okuyup sırayla
   * `rename(current → atil)` yapıyordu. İkinci sürecin `rename`'i, birincinin
   * AZ ÖNCE oluşturduğu CANLI kaydı taşıyordu → ikisi de kendini sahip sandı
   * (aynı anda 2 süreç kritik bölgede, sayaç 11/12).
   *
   * DÜZELTME: devralma kararı ve eylemi `guard` altında, kayıt YENİDEN
   * okunarak yapılır. Guard `link` ile atomik alınır (içeriği önceden yazılır),
   * `rename` ile bırakılır. Guard yalnız ÖLÜ sahip durumunda kullanılır;
   * normal yol (adım 1) guard'sızdır, dolayısıyla ek maliyet yoktur.
   */
  const guardYolu = path.join(kilitDizini, 'guard');
  const guardMeta: LockMeta = { pid: process.pid, at: now(), host: os.hostname(),
    token: `guard-${benimToken}`, baslangic: surecBaslangici(process.pid) };
  if (!atomikSahiplen(guardYolu, guardMeta)) return null;   // başkası devralıyor

  try {
    // Guard altında YENİDEN oku: bu arada sahiplik değişmiş olabilir.
    const guncel = metaOku(current);
    const halaCanli = guncel ? sahipCanli(guncel, now()) : bosKayitTaze(current);
    if (halaCanli) return null;                 // canlı sahip → bekle

    const atil = path.join(kilitDizini, `atil.current.${yeniToken()}`);
    try {
      fs.renameSync(current, atil);
    } catch (err: any) {
      if (err?.code === 'ENOENT') return null;
      return null;
    }
    return atomikSahiplen(current, meta) ? kilidiKur() : null;
  } finally {
    // Guard'ı bırak — yalnız kendi guard'ımızsa.
    const g = metaOku(guardYolu);
    if (!g || g.token === guardMeta.token) kaydiBirak(guardYolu);
  }
}

/**
 * Kilidi alır; zaman aşımına kadar ASENKRON bekler (olay döngüsü bloke olmaz).
 */
export async function kilidiAl(kilitDizini: string, options: FileLockOptions = {}): Promise<Kilit> {
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? LOCK_TIMEOUT_MS;
  const baslangic = now();
  for (;;) {
    const kilit = kilidiAlSenkron(kilitDizini, now);
    if (kilit) return kilit;
    if (now() - baslangic > timeoutMs) {
      const mevcut = metaOku(path.join(kilitDizini, 'current'));
      const sahip = mevcut && sahipCanli(mevcut, now()) ? ` (pid ${mevcut.pid})` : '';
      throw new Error(
        `Doğrulama kilidi alınamadı${sahip}. ` +
        `Başka bir işlem sürüyor olabilir; sürdüğünden eminseniz ` +
        `${path.basename(kilitDizini)} dizinini silin.`,
      );
    }
    await uyu(5 + Math.floor(Math.random() * 10));
  }
}
