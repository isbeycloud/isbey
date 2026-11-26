import { Router } from 'express';
import { PlatformAdminService } from '../../services/faz9/platformAdminService';
import { storage } from '../../db/storage';
import { requireAuth, requireRole } from '../../middleware/authGuards';
import { redactSecretsDeep } from '../../security/credentialMask';
import { noticeRecipient } from '../platformNotices';

const router = Router();
router.use(requireAuth, requireRole('SUPER_ADMIN', 'ADMIN'));

/**
 * GET /api/v1/platform-admin/metrics
 * Super Admin SaaS Metrikleri (MRR, ARR, ARPU, Churn, Sağlık)
 */
router.get('/metrics', (req, res) => {
  const metrics = PlatformAdminService.getPlatformMetrics();
  return res.json({ success: true, ...metrics });
});

/**
 * GET /api/v1/platform-admin/tenants
 * Tüm tenantların SaaS abonelik ve plan listesi
 */
router.get('/tenants', (req, res) => {
  const db = storage.getState();
  const tenants = db.tenants || [];
  const subs = db.subscriptions || [];

  const list = tenants.map(t => {
    const sub = subs.find(s => s.tenantId === t.id);
    return {
      ...t,
      subscriptionStatus: sub?.status || (t.status === 'ACTIVE' ? 'active' : 'trial'),
      currentPlanSlug: sub?.planSlug || (t.plan || 'pro').toLowerCase(),
      nextBillingDate: sub?.nextBillingDate || t.expiresAt,
    };
  });

  return res.json({ success: true, count: list.length, tenants: redactSecretsDeep(list) });
});

/**
 * POST /api/v1/platform-admin/impersonate
 * Güvenli müşteri hesabına geçiş
 */
router.post('/impersonate', async (req, res) => {
  try {
    const { targetTenantId, reason } = req.body;
    if (typeof targetTenantId !== 'string' || typeof reason !== 'string' || !reason.trim()) {
      return res.status(400).json({ success: false, message: 'Hedef tenant ID ve geçiş gerekçesi zorunludur.' });
    }

    const session = await PlatformAdminService.startImpersonation({
      adminUserId: req.user.id,
      adminUserName: req.user.username,
      targetTenantId,
      reason: reason.trim(),
    });

    return res.json({ success: true, message: 'İmleç ve yetki hedef firmaya aktarıldı.', ...session });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

/**
 * POST /api/v1/platform-admin/announcements
 * Sistem duyurusu yayınla
 */
router.get('/announcement-recipients', (_req, res) => {
  const tenants = storage.getState().tenants.filter(noticeRecipient)
    .map(({ id, name, companyCode }) => ({ id, name, companyCode }))
    .sort((a, b) => a.name.localeCompare(b.name, 'tr'));
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({ success: true, tenants });
});

router.post('/announcements', async (req, res) => {
  try {
    if (req.body?.kind !== undefined) {
      const { kind, requestId, tenantIds } = req.body;
      const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
      const content = typeof req.body.content === 'string' ? req.body.content.trim() : '';
      if (!['WELCOME', 'ANNOUNCEMENT'].includes(kind) || typeof requestId !== 'string'
        || !/^[\da-f-]{36}$/i.test(requestId) || !title || title.length > 120 || !content || content.length > 3000
        || !Array.isArray(tenantIds) || tenantIds.length === 0 || tenantIds.length > 10000
        || tenantIds.some(id => typeof id !== 'string' || !id || id.length > 160)) {
        return res.status(400).json({ success: false, message: 'Tür, başlık, mesaj ve hedef firmaları kontrol edin.' });
      }
      const targets = [...new Set<string>(tenantIds)].sort();
      const id = `notice-${requestId.toLowerCase()}`;
      const db = storage.getState();
      const existing = db.platformAnnouncements?.find(notice => notice.id === id);
      if (existing) {
        if (existing.createdBy !== req.user.id || existing.title !== title || existing.content !== content
          || existing.delivery !== kind || JSON.stringify(existing.targetTenantIds) !== JSON.stringify(targets)) {
          return res.status(409).json({ success: false, message: 'Gönderim bilgileri değişti. Mesajı yeniden önizleyin.' });
        }
        return res.json({ success: true, id, recipientCount: targets.length });
      }
      const eligible = new Set(db.tenants.filter(noticeRecipient).map(tenant => tenant.id));
      if (!targets.every(target => eligible.has(target))) {
        return res.status(409).json({ success: false, message: 'Seçilen firmalardan biri artık bildirim alamıyor. Firma listesini yenileyin.' });
      }
      storage.update(draft => {
        const createdAt = new Date().toISOString();
        (draft.platformAnnouncements ??= []).unshift({
          id, title, content, delivery: kind, targetAudience: 'ALL', targetTenantIds: targets, createdBy: req.user.id,
          priority: 'NORMAL', isActive: true, createdAt,
        });
        draft.auditLogs.unshift({ id: `audit-${id}`, userId: req.user.id, action: 'CREATE', module: 'PLATFORM_NOTICE',
          ipAddress: req.ip || '', documentNo: id, details: `${targets.length} firmaya uygulama içi bildirim gönderildi.`, timestamp: createdAt });
      });
      return res.status(201).json({ success: true, id, recipientCount: targets.length });
    }
    const { title, content, targetAudience = 'ALL', priority = 'NORMAL' } = req.body;
    const ann = await PlatformAdminService.createAnnouncement({
      title,
      content,
      targetAudience,
      priority,
      isActive: true,
    });
    return res.status(201).json({ success: true, announcement: ann });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err.message });
  }
});

export default router;
