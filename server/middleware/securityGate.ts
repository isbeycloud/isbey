/**
 * İŞBEY CLOUD — FAZ 25.1 SECURITY GATE
 * =====================================
 * DEFAULT DENY: Allowlist'te olmayan HER /api/* isteği en azından
 * kimlik doğrulamasından (requireAuth) geçmek zorundadır.
 *
 * Tasarım kararları (FAZ 25 planı §25.2, onaylandı):
 *  - Allowlist YOL bazlıdır (dosya bazlı değil): yeni route dosyası
 *    ekleyen geliştirici otomatik korunur; public endpoint eklemek için
 *    bu listeyi güncellemek + code review gerekir.
 *  - Bu middleware index.ts'te TÜM router mount'larından ÖNCE
 *    app.use('/api', defaultDeny) olarak bağlanır.
 *  - JWT'deki tenantId her zaman yetki kaynağıdır; x-tenant-id gibi
 *    başlıklar yalnızca yardımcı bilgidir, asla yetki kaynağı olamaz.
 */

import { Request, Response, NextFunction } from 'express';
import { requireAuth } from './authGuards';

// ─── Public Endpoint Allowlist (FAZ 25 planı §25.3 — onaylı liste) ─────────

interface PublicRoute {
  method: string;
  /** Tam yol veya regex (parametreli yollar için) */
  pattern: string | RegExp;
}

const PUBLIC_ROUTES: PublicRoute[] = [
  // Meta verification + signed raw-body notifications; no JWT is sent by Meta.
  { method: 'GET', pattern: '/api/webhooks/whatsapp' },
  { method: 'POST', pattern: '/api/webhooks/whatsapp' },
  { method: 'POST', pattern: '/api/account-password-reset' },
  // P1-P2: Kimlik doğrulama giriş noktaları
  { method: 'POST', pattern: '/api/auth/login' },
  { method: 'POST', pattern: '/api/auth/two-factor/verify' },
  { method: 'POST', pattern: '/api/auth/two-factor/resend' },
  // 2026-12-01: `/api/auth/register` PUBLIC LİSTEDEN ÇIKARILDI.
  // NEDEN: bu yol `/register-by-vkn`'nin e-posta doğrulamasını ATLIYORDU
  // (ölçüldü: JWT dönüyordu, `emailVerified` yazılmıyordu). Artık uç yalnız
  // `requireAuth` ile erişilebilir — yani oturumu olan biri çağırabilir, yeni
  // müşteri buradan hesap açamaz. Self-servis kayıt TEK yol: `/register-by-vkn`.
  // (Uç silinmedi: mevcut testler ve olası iç kullanım için duruyor; kapı
  // doğrulamayı zorunlu kılıyor.)
  // 2026-10-15: VKN ile self-servis kayıt. Public'tir çünkü henüz hesabı
  // olmayan müşteri buradan başlar; hız sınırı (registerRateLimit) ve zorunlu
  // Hızlı Bilişim mükellef doğrulaması ile korunur.
  { method: 'POST', pattern: '/api/auth/register-by-vkn' },
  // 2026-12-01: ÜYELİK E-POSTA DOĞRULAMASI. Bu üç uç PUBLIC olmak ZORUNDA:
  // kullanıcının henüz oturumu YOKTUR — oturum, kod doğrulandıktan sonra
  // bu uçların içinde açılır. Kimlik doğrulaması gerektirselerdi akış
  // kilitlenirdi (klasik "tavuk-yumurta").
  // Kötüye kullanım: `registerRateLimit` + `issueCode` içindeki 60 sn yeniden
  // gönderim bekleme süresi + kod başına 5 deneme sınırı ile karşılanır.
  { method: 'POST', pattern: '/api/auth/email-verification/verify' },
  { method: 'POST', pattern: '/api/auth/email-verification/resend' },
  { method: 'GET', pattern: '/api/auth/email-verification/status' },

  // P3: Sağlık kontrolü (LB/monitör)
  { method: 'GET', pattern: '/api/health' },

  // P4: Fiyat listesi (read-only, static)
  { method: 'GET', pattern: '/api/v1/plans' },
  { method: 'GET', pattern: /^\/api\/v1\/plans\/[^/]+$/ },

  // P5: Mobil cihaz girişi (rate limit Sprint 25.4'te eklenecek)
  { method: 'POST', pattern: '/api/v1/mobile/auth/login' },

  // P6: Yardım makaleleri (read-only, public içerik — firma/tenant verisi İÇERMEZ)
  { method: 'GET', pattern: '/api/v1/support-faz8/knowledge' },

  // W1-W2: Webhook'lar (imza doğrulaması Sprint 25.3'te zorunlu hale gelir)
  { method: 'POST', pattern: /^\/api\/v1\/payments\/webhook$/ },
  { method: 'POST', pattern: '/api/e-services/payment-callback' },
  { method: 'POST', pattern: '/api/v1/package-checkout/garanti/callback' },
  { method: 'GET', pattern: '/api/v1/package-checkout/documents' },
  { method: 'POST', pattern: /^\/api\/v1\/integrations\/[^/]+\/webhook$/ },

  // T1-T3: İmzalı token ile erişilen uçlar (token doğrulama handler içinde)
  { method: 'GET', pattern: /^\/api\/v1\/documents\/public-share\/[^/]+$/ },
  { method: 'POST', pattern: /^\/api\/v1\/documents\/public-share\/[^/]+$/ },
  { method: 'GET', pattern: /^\/api\/v1\/payment-links\/resolve\/[^/]+$/ },
  { method: 'POST', pattern: '/api/v1/payment-links/pay' },
  // 2026-12-17: e-Mutabakat karşı-taraf uçları — oturum YOK, yalnız 192-bit
  // rastgele `publicToken` bilen erişir (documents/public-share ile aynı desen).
  // Yalnız SENT durumundaki beyan görünür; DRAFT/CANCELLED 404.
  { method: 'GET', pattern: /^\/api\/v1\/reconciliation-public\/[^/]+$/ },
  { method: 'POST', pattern: /^\/api\/v1\/reconciliation-public\/[^/]+\/respond$/ },
];

/**
 * Yol eşleştirme: string tam eşleşme, RegExp partial match.
 */
function matches(pattern: string | RegExp, path: string): boolean {
  if (typeof pattern === 'string') return pattern === path;
  return pattern.test(path);
}

/**
 * Mount-bağımsız tam yol: app.use('/api', ...) içinde req.path öneksiz gelir
 * (/health gibi); allowlist ise /api/health gibi TAM yol tanımlar.
 * Bu nedenle eşleştirme originalUrl üzerinden yapılır (query string atılır).
 */
function fullPath(req: Request): string {
  return (req.originalUrl || req.url).split('?')[0];
}

/**
 * DEFAULT DENY gate — /api altındaki tüm isteklere uygulanır.
 * Allowlist'te yoksa requireAuth devreye girer (401).
 */
export const defaultDeny = (req: Request, res: Response, next: NextFunction) => {
  const path = fullPath(req);
  const isPublic = PUBLIC_ROUTES.some(
    r => r.method === req.method && matches(r.pattern, path)
  );

  if (isPublic) {
    return next();
  }

  // Allowlist dışındaki her şey en azından AUTH — 401 döner
  return requireAuth(req, res, next);
};

// Sprint 25.1 kapsamında allowlist'e SONRADAN eklenmeyecek; yeni public
// endpoint ihtiyacı ayrı onay konusudur (FAZ 25 planı §25.3 notu).
