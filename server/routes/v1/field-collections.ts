import { Router } from 'express';
import { storage } from '../../db/storage';
import { FieldCollectionService } from '../../services/fieldCollectionService';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../../middleware/authGuards';
// FAZ 25.2-C: tenantId yalnızca token'dan çözümlenir (query/body/header kaynağı yasak)
import { resolveRequestTenantId } from '../../security/policies';

const router = Router();
router.use(requireAuth, resolveTenant);

/**
 * GET /api/v1/field-collections
 * Saha tahsilatlarını listeler
 */
router.get('/', (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const { status, userId, startDate, endDate, customerId } = req.query;

  const db = storage.getState();
  let list = (db.fieldCollections || []).filter(
    c => c.tenantId === tenantId || (!c.tenantId && tenantId === 'tnt-isbey')
  );

  if (status) list = list.filter(c => c.status === status);
  if (userId) list = list.filter(c => c.userId === userId);
  if (customerId) list = list.filter(c => c.customerId === customerId);
  if (startDate) list = list.filter(c => c.collectionDate >= (startDate as string));
  if (endDate) list = list.filter(c => c.collectionDate <= (endDate as string));

  // Yeniden eskiye sırala
  list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return res.json({ success: true, count: list.length, collections: list });
});

/**
 * POST /api/v1/field-collections
 * Yeni saha tahsilatı oluşturur (Cari + Kasa/Banka + Makbuz atomik yansır)
 */
router.post('/', async (req, res) => {
  try {
    const tenantId = resolveRequestTenantId(req);
    const user = req.user!;
    const result = await FieldCollectionService.createCollection({
      ...req.body,
      tenantId,
      userId: user.id,
      userName: user.fullName || user.username,
    });

    return res.status(201).json({
      success: true,
      message: `${result.collection.collectionNumber} numaralı tahsilat başarıyla oluşturuldu.`,
      collection: result.collection,
      receipt: result.receipt,
    });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err.message || 'Tahsilat kaydedilemedi.' });
  }
});

/**
 * POST /api/v1/field-collections/:id/approve
 * Onay bekleyen yüksek tutarlı tahsilatı onaylar
 */
router.post('/:id/approve', requirePermission(PERMISSIONS.CASH_UPDATE), async (req, res) => {
  try {
    const tenantId = resolveRequestTenantId(req);
    const user = req.user!;
    const col = await FieldCollectionService.approveCollection(String(req.params.id), tenantId, user.id, user.fullName || user.username);

    return res.json({
      success: true,
      message: `${col.collectionNumber} numaralı tahsilat onaylandı ve cari hesaba yansıtıldı.`,
      collection: col,
    });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err.message || 'Tahsilat onaylanamadı.' });
  }
});

/**
 * POST /api/v1/field-collections/:id/cancel
 * Saha tahsilatını iptal eder ve ters kayıt oluşturur
 */
router.post('/:id/cancel', requirePermission(PERMISSIONS.COLLECTIONS_CANCEL, PERMISSIONS.CASH_DELETE), async (req, res) => {
  try {
    const tenantId = resolveRequestTenantId(req);
    const user = req.user!;
    const reason = typeof req.body?.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim().slice(0, 300) : 'Hatalı tutar girişi';
    const col = await FieldCollectionService.cancelCollection(String(req.params.id), tenantId, reason, user.id, user.fullName || user.username);

    return res.json({
      success: true,
      message: `${col.collectionNumber} numaralı tahsilat iptal edildi.`,
      collection: col,
    });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err.message || 'Tahsilat iptal edilemedi.' });
  }
});

/**
 * GET /api/v1/field-collections/:id/receipt
 * Tahsilat makbuzu dökümü
 */
router.get('/:id/receipt', (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const receipt = (db.fieldCollectionReceipts || []).find(
    r => r.collectionId === req.params.id && (r.tenantId === tenantId || (!r.tenantId && tenantId === 'tnt-isbey'))
  );

  if (!receipt) return res.status(404).json({ success: false, message: 'Makbuz bulunamadı.' });
  return res.json({ success: true, receipt });
});

export default router;
