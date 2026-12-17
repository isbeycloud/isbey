import { Router } from 'express';
import { storage } from '../../db/storage';
import { ApprovalEngine } from '../../services/faz8/approvalEngine';
// FAZ 25.2-C: tenantId yalnızca token'dan çözümlenir (query/body/header kaynağı yasak)
import { resolveRequestTenantId } from '../../security/policies';
import { requirePermission, PERMISSIONS } from '../../middleware/authGuards';
import { validateApprovalRuleInput, matchApprovalRules, APPROVAL_DOCUMENT_TYPES, type ApprovalDocumentType } from '../../services/approvalFlow';
import type { ApprovalRule } from '../../db/schema';

const router = Router();

/**
 * 2026-12-17 GÜVENLİK: onay İSTEĞİ oluşturmak ve KARAR vermek artık izne bağlı.
 * Eski hâlde yalnız defaultDeny (oturum) vardı: herhangi bir oturumlu kullanıcı
 * onay talebi açıp kendi talebine APPROVE verebiliyordu. Karar, mali işlemin
 * statüsünü değiştirdiği için `cash.create` (finansal işlem yetkisi) istiyoruz.
 * Okuma (listeler) oturumla açık kalır; karar/oluşturma yazma sayılır.
 */
const approvalWrite = requirePermission(PERMISSIONS.CASH_CREATE);

/**
 * GET /api/v1/approvals/requests
 * Bekleyen ve tamamlanan onay talepleri
 */
router.get('/requests', (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const status = req.query.status as string;
  const db = storage.getState();

  let list = (db.approvalRequests || []).filter(
    r => r.tenantId === tenantId || (!r.tenantId && tenantId === 'tnt-isbey')
  );

  if (status) list = list.filter(r => r.status === status);

  return res.json({ success: true, count: list.length, requests: list });
});

/**
 * GET /api/v1/approvals/rules
 * Onay kuralları
 */
router.get('/rules', (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const rules = (db.approvalRules || []).filter(
    r => r.tenantId === tenantId || (!r.tenantId && tenantId === 'tnt-isbey')
  );
  return res.json({ success: true, count: rules.length, rules });
});

// ─── 2026-12-17: KURAL CRUD (Logo Cloud "Bildirim ve Onay Yönetimi") ────────
// Mevcut GET /rules korunur. Aşağıdaki uçlar kural ekler/düzenler/siler.
// Yetki: `cash.create` (mevcut yazma kapısıyla aynı). Tenant: token'dan.
router.post('/rules', approvalWrite, async (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const v = validateApprovalRuleInput(req.body || {});
  if (!v.ok || !v.normalized) return res.status(400).json({ success: false, message: v.message || 'Geçersiz onay kuralı.' });
  try {
    const created = await storage.runTransaction(draft => {
      const now = new Date().toISOString();
      const rule: ApprovalRule = { id: `app-rule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, tenantId, ...v.normalized!, createdAt: now };
      draft.approvalRules = [...(draft.approvalRules || []), rule];
      storage.addAuditLog({ userId: req.user?.id || 'admin', username: req.user?.username || 'admin', companyId: tenantId,
        action: 'CREATE', module: 'APPROVALS', documentNo: rule.id, ipAddress: req.ip || '127.0.0.1',
        details: `Onay kuralı eklendi: ${rule.documentType} ${rule.minAmount}-${rule.maxAmount} → ${rule.approverRole}` });
      return rule;
    });
    return res.status(201).json({ success: true, rule: created, message: 'Onay kuralı eklendi.' });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err?.message || 'Kural eklenemedi.' });
  }
});

router.put('/rules/:id', approvalWrite, async (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const id = Array.isArray(req.params.id) ? req.params.id[0] : String(req.params.id || '');
  const v = validateApprovalRuleInput(req.body || {});
  if (!v.ok || !v.normalized) return res.status(400).json({ success: false, message: v.message || 'Geçersiz onay kuralı.' });
  try {
    const updated = await storage.runTransaction(draft => {
      const existing = (draft.approvalRules || []).find(r => r.id === id && (r.tenantId === tenantId || (!r.tenantId && tenantId === 'tnt-isbey')));
      if (!existing) throw Object.assign(new Error('Onay kuralı bulunamadı.'), { statusCode: 404 });
      const next: ApprovalRule = { ...existing, ...v.normalized! };
      draft.approvalRules = (draft.approvalRules || []).map(r => r.id === id ? next : r);
      return next;
    });
    return res.json({ success: true, rule: updated, message: 'Onay kuralı güncellendi.' });
  } catch (err: any) {
    return res.status(err?.statusCode || 400).json({ success: false, message: err?.message || 'Kural güncellenemedi.' });
  }
});

router.delete('/rules/:id', approvalWrite, async (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const id = Array.isArray(req.params.id) ? req.params.id[0] : String(req.params.id || '');
  try {
    await storage.runTransaction(draft => {
      const existing = (draft.approvalRules || []).find(r => r.id === id && (r.tenantId === tenantId || (!r.tenantId && tenantId === 'tnt-isbey')));
      if (!existing) throw Object.assign(new Error('Onay kuralı bulunamadı.'), { statusCode: 404 });
      draft.approvalRules = (draft.approvalRules || []).filter(r => r.id !== id);
    });
    return res.json({ success: true, message: 'Onay kuralı silindi.' });
  } catch (err: any) {
    return res.status(err?.statusCode || 400).json({ success: false, message: err?.message || 'Kural silinemedi.' });
  }
});

/**
 * GET /api/v1/approvals/check?documentType=INVOICE&amount=1000
 * Kural eşleşmesi (belge için onay gerekiyor mu?) — salt okunur.
 */
router.get('/check', (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const q = req.query as Record<string, string>;
  if (!APPROVAL_DOCUMENT_TYPES.includes(q.documentType as ApprovalDocumentType)) {
    return res.status(400).json({ success: false, message: 'Geçerli bir belge türü girin.' });
  }
  const amount = Number(q.amount);
  if (!Number.isFinite(amount)) return res.status(400).json({ success: false, message: 'Geçerli bir tutar girin.' });
  const match = matchApprovalRules(storage.getState(), tenantId, q.documentType, amount);
  return res.json({ success: true, ...match });
});

/**
 * POST /api/v1/approvals/requests
 * Yeni onay talebi oluşturur
 */
router.post('/requests', approvalWrite, async (req, res) => {
  try {
    const tenantId = resolveRequestTenantId(req);
    const { entityType = 'EXPENSE', entityId, documentNo, title, amount, currency, requestedByUserId = 'usr-user', requestedByName = 'Personel' } = req.body;

    if (!documentNo || !amount) {
      return res.status(400).json({ success: false, message: 'Belge no ve tutar zorunludur.' });
    }

    const request = await ApprovalEngine.requestApproval({
      tenantId,
      entityType,
      entityId: entityId || `ent-${Date.now()}`,
      documentNo,
      title: title || `${documentNo} Onay Talebi`,
      amount: Number(amount),
      currency,
      requestedByUserId,
      requestedByName,
    });

    return res.status(201).json({ success: true, message: 'Onay talebi iletildi.', request });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err.message || 'Onay talebi oluşturulamadı.' });
  }
});

/**
 * POST /api/v1/approvals/requests/:id/decision
 * Onay veya Red işlemi
 */
router.post('/requests/:id/decision', approvalWrite, async (req, res) => {
  try {
    const tenantId = resolveRequestTenantId(req);
    const { decision, approverUserId = 'usr-admin', approverName = 'Yönetici', rejectReason } = req.body;

    if (!decision || !['APPROVE', 'REJECT'].includes(decision)) {
      return res.status(400).json({ success: false, message: 'Geçersiz karar (APPROVE veya REJECT olmalı).' });
    }

    const request = await ApprovalEngine.processApproval({
      tenantId,
      requestId: Array.isArray(req.params.id) ? req.params.id[0] : String(req.params.id || ''),
      decision,
      approverUserId,
      approverName,
      rejectReason,
    });

    return res.json({ success: true, message: `İşlem başarıyla kaydedildi (${decision}).`, request });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err.message || 'Karar işlenemedi.' });
  }
});

export default router;
