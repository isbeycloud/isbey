import { Router, type Request, type Response } from 'express';
import { storage } from '../../db/storage';
import { DocumentCenterService } from '../../services/faz8/documentCenterService';
// FAZ 25.2-C: tenantId yalnızca token'dan çözümlenir (query/body/header kaynağı yasak)
import { resolveRequestTenantId } from '../../security/policies';
import { isOwnedBy } from '../../security/tenantOwnership';

const router = Router();

/**
 * GET /api/v1/documents
 * Belge listesi ve filtreleme
 */
router.get('/', (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const folder = req.query.folder as string;
  const category = req.query.category as string;
  const db = storage.getState();

  let list = (db.documents || []).filter(
    d => isOwnedBy(d, tenantId) && !d.isArchived
  );

  if (folder) list = list.filter(d => d.folderName === folder);
  if (category) list = list.filter(d => d.category === category);

  return res.json({ success: true, count: list.length, documents: list });
});

/**
 * POST /api/v1/documents/upload
 * Yeni belge veya versiyon yükleme
 */
router.post('/upload', (_req, res) => {
  res.status(503).json({ success: false, code: 'DOCUMENT_UPLOAD_UNAVAILABLE', message: 'Yeni dosya yükleme şu anda kapalı.' });
});

/**
 * POST /api/v1/documents/share
 * Güvenli harici paylaşım bağlantısı üretir
 */
router.post('/share', async (req, res) => {
  try {
    const tenantId = resolveRequestTenantId(req);
    const { entityType = 'DOCUMENT', entityId, title, password, expiresInHours, downloadLimit } = req.body;

    if (!entityId || !title) {
      return res.status(400).json({ success: false, message: 'Belge/Ekstre ID ve başlık zorunludur.' });
    }

    const token = await DocumentCenterService.createShareToken({
      tenantId,
      entityType,
      entityId,
      title,
      password,
      expiresInHours,
      downloadLimit,
    });

    return res.status(201).json({ success: true, message: 'Güvenli paylaşım bağlantısı oluşturuldu.', shareToken: token });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err.message || 'Paylaşım bağlantısı oluşturulamadı.' });
  }
});

/**
 * GET /api/v1/documents/public-share/:token
 * Public güvenli paylaşım çözücü
 */
async function resolveShare(req: Request<{ token: string }>, res: Response) {
  res.set('Cache-Control', 'no-store');
  try {
    const password = req.method === 'POST' ? req.body?.password : undefined;
    if (password !== undefined && (typeof password !== 'string' || password.length > 256)) {
      return res.status(400).json({ success: false, message: 'Geçersiz paylaşım şifresi.' });
    }
    const result = await DocumentCenterService.resolveShareToken(req.params.token, password);
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(400).json({ success: false, message: err.message });
  }
}
router.get('/public-share/:token', resolveShare);
router.post('/public-share/:token', resolveShare);

export default router;
