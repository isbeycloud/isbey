/**
 * MÜKELLEF PROFİLİ ÖNBELLEĞİ — KALICI, SÜREÇLER ARASI GÜVENLİ (2026-12-05)
 * =======================================================================
 * NEDEN: Mükellef (VKN/TCKN) sorgusu ÜCRETLİDİR — sağlayıcının kendi kaydı:
 *   "Her Türmob mükellef sorgusu için 1 adet kontör düşümü yapılmıştır."
 * Süreç içi önbellek sunucu yeniden başlayınca BOŞALIYOR ve aynı VKN'ler
 * yeniden ücretli sorgulanıyordu. Bu depo önbelleği DİSKE yazar.
 *
 * TASARIM
 * -------
 *  • Dosya: `<veri dizini>/tax-profile-cache.json` (`.env` gibi gizli değil
 *    ama VKN içerdiği için 0o600 izinle yazılır).
 *  • SÜREÇ İÇİ sıra (`chain`) → SÜREÇLER ARASI kilit (`kilidiAl`) →
 *    oku-değiştir-yaz. Bu sıra `registrationEmailVerification` ile aynıdır ve
 *    orada yarışa karşı ölçülmüştür.
 *  • TTL: 30 gün. Süresi dolan kayıtlar OKURKEN elenir, ayrıca `purge()`
 *    ile diskten de silinir (saklama süresi uygulanır).
 *  • VKN LOGLARA YAZILMAZ: bu modül hiçbir yere kayıt anahtarı basmaz;
 *    hata mesajları da maskeli üretilir.
 *  • Bozuk dosya SESSİZCE sıfırlanmaz: yarısı yazılmış dosyayı sıfırlamak
 *    "önbellek boş" demektir ve yalnız fazladan ÜCRET doğurur; bu yüzden
 *    bozuk dosya yeniden adlandırılıp boş bir depo ile devam edilir ve
 *    olay raporlanır (veri kaybı yok, sessizlik yok).
 */
import fs from 'node:fs';
import path from 'node:path';
import { kilidiAl } from './kilit/fileLock';
import { getDataDirectory } from '../config/environment';
import { hardenFileAccess } from './fileAccessControl';
import type { CustomerTaxProfile, CustomerTaxLookupResult, TaxProfileCache, TaxProfileCacheEntry } from './customerTaxIdResolver';

/** Önbellek ömrü: 30 gün. Mükellefiyet nadiren değişir. */
export const TAX_PROFILE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const KILIT_TIMEOUT_MS = 5000;

interface CacheFile {
  version: 1;
  entries: Record<string, { profile: CustomerTaxProfile; source: CustomerTaxLookupResult['source']; fetchedAt: number }>;
}

const chainByFile = new Map<string, Promise<unknown>>();

export function taxProfileCachePath(): string {
  // Testler `TAX_PROFILE_CACHE_PATH` ile izole eder; üretimde veri dizini.
  return process.env.TAX_PROFILE_CACHE_PATH?.trim() || path.join(getDataDirectory(), 'tax-profile-cache.json');
}

function readFileSafe(file: string): CacheFile {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (raw && raw.version === 1 && raw.entries && typeof raw.entries === 'object') {
      return raw as CacheFile;
    }
    throw new Error('beklenmeyen biçim');
  } catch (err: any) {
    if (err?.code === 'ENOENT') return { version: 1, entries: {} };
    // Bozuk dosya: SİLME, kenara al. Sessiz sıfırlama yalnız ücret doğurur.
    try { fs.renameSync(file, `${file}.bozuk-${Date.now()}`); } catch { /* EPERM: yoksay */ }
    console.warn('[TAX_CACHE] Önbellek dosyası okunamadı; kenara alındı ve boş depo ile devam edildi.');
    return { version: 1, entries: {} };
  }
}

function writeFileSafe(file: string, data: CacheFile): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const gecici = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  const fd = fs.openSync(gecici, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(data), 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(gecici, file);
  // 2026-12-05: ERİŞİM KISITI PLATFORMA GÖRE.
  // POSIX'te `open(..., 0o600)` zaten doğru izni verir; Windows'ta mode bitleri
  // NTFS ACL'ini YANSITMAZ, bu yüzden ACL açıkça sıkılaştırılır.
  // Hata YUTULMAZ: dosya VKN içeriyor, sessiz gevşek izin kabul edilemez.
  hardenFileAccess(file);
}

/**
 * Oku-değiştir-yaz'ı süreç içi sıra + süreçler arası kilit altında koşturur.
 * Gövde `await` İÇERMEMELİDİR (kilit tutulurken beklemek diğerlerini kilitler).
 */
async function kilitAltinda<T>(file: string, fn: () => T): Promise<T> {
  const onceki = chainByFile.get(file) || Promise.resolve();
  const run = onceki.then(async () => {
    const kilit = await kilidiAl(`${file}.lock`, { timeoutMs: KILIT_TIMEOUT_MS });
    try {
      return fn();
    } finally {
      kilit.birak();
    }
  });
  chainByFile.set(file, run.catch(() => undefined));
  return run;
}

/**
 * Kalıcı önbellek. `TaxProfileCache` arayüzünü uygular; `resolveCustomerTaxProfile`
 * doğrudan kullanabilir.
 *
 * NOT: `get` senkron okur (çağıran akış senkron bekliyor); disk okuması
 * küçüktür. Sadece `set` kilide girer.
 */
export function createPersistentTaxProfileCache(saat: () => number = Date.now): TaxProfileCache & {
  purge: () => Promise<number>;
  file: () => string;
} {
  const file = taxProfileCachePath();
  let bellek: CacheFile | null = null;
  let bellekMtime = -1;

  /**
   * ⚠️ 2026-12-05'TE ÖLÇÜLEN KUSUR: bellek kopyası bir kez okunup SONSUZA
   * KADAR kullanılıyordu. Başka bir SÜREÇ (veya aynı süreçteki başka bir
   * örnek) dosyaya yazınca bu örnek görmüyordu → "önbellekte yok" sanıp
   * ÜCRETLİ SORGU tekrar yapılıyordu. Düzeltme: dosyanın `mtime`'ı
   * değiştiyse bellek kopyası YENİDEN okunur.
   */
  const oku = (): CacheFile => {
    let mtime = -1;
    try { mtime = fs.statSync(file).mtimeMs; } catch { /* dosya yok */ }
    if (!bellek || mtime !== bellekMtime) {
      bellek = readFileSafe(file);
      bellekMtime = mtime;
    }
    return bellek;
  };

  return {
    get(key: string) {
      const data = oku();
      const e = data.entries[key];
      if (!e) return undefined;
      if (saat() - e.fetchedAt > TAX_PROFILE_TTL_MS) {
        // Süresi doldu: bellekten düş; diskten temizliği `purge()` yapar.
        delete data.entries[key];
        return undefined;
      }
      return e as TaxProfileCacheEntry;
    },
    set(key: string, entry: TaxProfileCacheEntry) {
      const data = oku();
      data.entries[key] = { profile: entry.profile, source: entry.source, fetchedAt: entry.fetchedAt };
      // Disk yazımı ATOMİK ve kilit altında; yarış durumunda son yazan kazanır
      // (aynı VKN için değer aynıdır, zararsız).
      void kilitAltinda(file, () => {
        const taze = readFileSafe(file);
        taze.entries[key] = data.entries[key];
        writeFileSafe(file, taze);
        bellek = taze;
        try { bellekMtime = fs.statSync(file).mtimeMs; } catch { bellekMtime = -1; }
      }).catch(() => {
        // Disk yazılamadıysa SÜREÇ İÇİ önbellek yine çalışır; sessiz başarısızlık
        // yerine uyarı bırakılır (VKN YAZILMAZ).
        console.warn('[TAX_CACHE] Önbellek diske yazılamadı; süreç içi kopya kullanılacak.');
      });
    },
    /** Süresi dolmuş kayıtları DİSKTEN siler (saklama süresi uygulanır). */
    async purge() {
      return kilitAltinda(file, () => {
        const data = readFileSafe(file);
        const simdi = saat();
        let silinen = 0;
        for (const [k, v] of Object.entries(data.entries)) {
          if (simdi - v.fetchedAt > TAX_PROFILE_TTL_MS) { delete data.entries[k]; silinen++; }
        }
        if (silinen) writeFileSafe(file, data);
        bellek = data;
        try { bellekMtime = fs.statSync(file).mtimeMs; } catch { bellekMtime = -1; }
        return silinen;
      });
    },
    file: () => file,
  };
}

/** Süreç geneli varsayılan kalıcı önbellek (tembel kurulur). */
let varsayilan: ReturnType<typeof createPersistentTaxProfileCache> | null = null;
export function persistentTaxProfileCache() {
  varsayilan ||= createPersistentTaxProfileCache();
  return varsayilan;
}
