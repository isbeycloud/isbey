/**
 * DOSYA ERİŞİM DENETİMİ — PLATFORM UYUMLU (2026-12-05)
 * ====================================================
 * NEDEN: Önbellek dosyası VKN/TCKN içerir. Bu dosyanın yalnız süreci çalıştıran
 * hesap tarafından okunabilmesi gerekir. Ancak "erişim güvenliği" PLATFORMA
 * GÖRE FARKLI MEKANİZMAYLA sağlanır:
 *
 *   • POSIX (Linux/macOS): `chmod 0600` — sahip okur/yazar, grup ve diğerleri
 *     HİÇBİR ŞEY yapamaz. `mode & 0o777 === 0o600` bu platformda GERÇEK bir
 *     erişim kanıtıdır.
 *
 *   • Windows: `fs.stat().mode` alanı POSIX izinlerini YANSITMAZ; NTFS erişimi
 *     ACL ile yönetilir. `mode` orada çoğunlukla `0666` görünür ve bu bir
 *     GÜVENLİK AÇIĞI DEĞİLDİR. Windows'ta doğru kanıt, dosyanın ACL'inde
 *     `Everyone`/`Users` gibi geniş gruplara izin OLMAMASIDIR.
 *
 * YANLIŞ ÇÖZÜM (bilinçli olarak YAPILMADI): beklenen değeri `0666` yapmak.
 * Bu, testi yeşile boyar ama erişim güvenliğini hiç ölçmez.
 *
 * Bu modül, hem üretim kodunun dosyayı doğru izinle oluşturduğunu hem de
 * testin platforma uygun kanıtı aradığını tek yerde tutar.
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

export type AccessCheck =
  | { ok: true; platform: 'posix' | 'win32'; detail: string }
  | { ok: false; platform: 'posix' | 'win32'; detail: string };

/**
 * `icacls` ÇIKTISINI yorumlar — SAF fonksiyon (platformdan bağımsız test edilir).
 *
 * Örnek çıktı (Windows 11, Türkçe/İngilizce karışık olabilir):
 *   C:\data\tax-profile-cache.json DESKTOP\kullanici:(F)
 *                                    BUILTIN\Users:(RX)
 *                                    Everyone:(R)
 *   Successfully processed 1 files; Failed processing 0 files
 *
 * KURAL: Geniş grup (Everyone / Users / Authenticated Users / SID eşdeğerleri)
 * için HERHANGİ bir izin satırı varsa dosya GEVŞEKTİR. Kendi kullanıcımıza
 * verilen (F) izni sorun değildir.
 *
 * DİKKAT: "Successfully processed" gibi ÖZET satırları izin satırı değildir;
 * bunları elemek için satırda `(izin)` kalıbı aranır.
 */
export function parseIcaclsOutput(cikti: string): { ok: boolean; detail: string } {
  const satirlar = String(cikti || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  // Geniş gruplar: Everyone (S-1-1-0), Users (S-1-5-32-545),
  // Authenticated Users (S-1-5-11). Türkçe Windows'ta "Everyone" yerine
  // "Herkes" görünebilir.
  const genisGrup = /(Everyone|Herkes|BUILTIN\\Users|Authenticated Users|Kimliği Doğrulanmış Kullanıcılar|S-1-1-0|S-1-5-32-545|S-1-5-11)/i;
  const izinKalibi = /\((F|M|RX|R|W|D|FO|AD|WD|RD|REA|WEA)\)/i;
  const sizan = satirlar.filter(s => genisGrup.test(s) && izinKalibi.test(s));
  if (sizan.length) {
    return { ok: false, detail: `geniş gruba izin: ${sizan.slice(0, 3).join(' | ')}` };
  }
  return { ok: true, detail: 'ACL: geniş grup izni yok' };
}

/**
 * Dosyanın erişim kısıtını PLATFORMA UYGUN biçimde denetler.
 *
 * POSIX: `mode & 0o777 === 0o600`.
 * Windows: `icacls` çıktısında geniş grup izni OLMAMALI (`parseIcaclsOutput`).
 */
export function checkFileAccess(file: string): AccessCheck {
  if (process.platform === 'win32') {
    let cikti: string;
    try {
      cikti = execFileSync('icacls', [file], { encoding: 'utf8' });
    } catch (err: any) {
      return { ok: false, platform: 'win32', detail: `icacls çalıştırılamadı: ${err?.message || 'bilinmeyen'}` };
    }
    const sonuc = parseIcaclsOutput(cikti);
    return { ok: sonuc.ok, platform: 'win32', detail: sonuc.detail };
  }

  const mod = fs.statSync(file).mode & 0o777;
  if (mod === 0o600) return { ok: true, platform: 'posix', detail: `mode=${mod.toString(8)}` };
  return { ok: false, platform: 'posix', detail: `mode=${mod.toString(8)} (0600 beklenir)` };
}

/**
 * Dosya izinlerini platforma uygun biçimde SIKILAŞTIRIR.
 * POSIX'te `chmod 0600`; Windows'ta yalnız geçerli kullanıcıya tam denetim
 * verip devralmayı kapatır (`icacls /inheritance:r /grant:r`).
 *
 * NOT: Windows'ta bu çağrı başarısız olursa hata YUTULMAZ; çağıran bilir.
 */
export function hardenFileAccess(file: string): void {
  if (process.platform === 'win32') {
    const kullanici = process.env.USERNAME || process.env.USER || '';
    if (!kullanici) return;
    execFileSync('icacls', [file, '/inheritance:r', '/grant:r', `${kullanici}:(F)`], { stdio: 'ignore' });
    return;
  }
  fs.chmodSync(file, 0o600);
}
