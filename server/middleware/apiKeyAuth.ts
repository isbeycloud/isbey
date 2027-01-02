import { NextFunction, Request, Response } from 'express';
import { ApiPlatformService } from '../services/faz9/apiPlatformService';
import { sanitizeRequestUrl } from '../services/monitoringService';
import { storage } from '../db/storage';

/**
 * DIŞ API ANAHTARI ZORLAMASI (2026-12-31, E9)
 * ============================================================================
 * Üçüncü taraf entegratörler JWT kullanamaz; bu ara katman `X-Api-Key` veya
 * `Authorization: Bearer isb_...` başlığındaki anahtarı doğrular, scope
 * denetimi yapar ve tenant kimliğini YALNIZCA anahtardan çözer.
 * Anahtar yoksa/geçersizse 401, scope yetersizse 403 — sahte kabul yoktur.
 */
declare global {
  namespace Express {
    interface Request {
      apiKeyTenantId?: string;
      apiKeyApplicationId?: string;
      apiKeyCredentialId?: string;
      apiKeyScopes?: string[];
    }
  }
}

export function extractApiKey(req: Request): string | null {
  const headerKey = req.header('x-api-key')?.trim();
  if (headerKey) return headerKey;
  const auth = req.header('authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  return bearer.startsWith('isb_') ? bearer : null;
}

export function requireApiKey(requiredScope?: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const plainKey = extractApiKey(req);
    if (!plainKey) {
      return res.status(401).json({ success: false, code: 'API_KEY_REQUIRED', message: 'API anahtarı gereklidir (X-Api-Key başlığı veya Bearer isb_...).' });
    }
    const result = ApiPlatformService.validateApiKey(plainKey, requiredScope);
    if (!result.valid || !result.tenantId) {
      const status = result.errorCode === 'SCOPE_REQUIRED' ? 403 : 401;
      return res.status(status).json({ success: false, code: result.errorCode || 'INVALID_KEY', message: result.error || 'Geçersiz API anahtarı.' });
    }
    req.apiKeyTenantId = result.tenantId;
    req.apiKeyApplicationId = result.applicationId;
    req.apiKeyCredentialId = result.credentialId;
    req.apiKeyScopes = result.scopes;
    // Son kullanım + kullanım kaydı (başarısızlık isteği engellemez).
    if (result.credentialId) {
      void storage.runTransaction(draft => {
        const cred = (draft.apiKeyCredentials || []).find(k => k.id === result.credentialId);
        if (cred) cred.lastUsedAt = new Date().toISOString();
      }).catch(() => undefined);
    }
    try {
      ApiPlatformService.logApiRequest({
        tenantId: result.tenantId,
        applicationId: result.applicationId,
        endpoint: sanitizeRequestUrl(req.originalUrl),
        method: req.method,
        statusCode: 200,
        requiredScope: requiredScope || '',
      } as any);
    } catch { /* log yazılamazsa istek sürer; doğrulama kararı bundan bağımsızdır */ }
    return next();
  };
}
