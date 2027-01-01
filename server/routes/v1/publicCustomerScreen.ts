import { Router } from 'express';
import { getCustomerScreenData, verifyCustomerScreenToken } from '../../services/customerScreen';

/**
 * PAYLAŞILAN MÜŞTERİ EKRANI (2026-12-31, E7)
 * ============================================================================
 * JWT gerektirmez; HMAC imzalı süreli token zorunludur. Token yalnızca
 * belirli bir carinin salt-okunur özetini verir. Bu router
 * server/index.ts'te JWT defaultDeny kapısından ÖNCE bağlanır.
 */
const router = Router();

router.get('/:token', (req, res) => {
  const secret = process.env.JWT_SECRET || '';
  if (!secret) return res.status(500).json({ success: false, message: 'Sunucu yapılandırması eksik.' });
  const verified = verifyCustomerScreenToken(String(req.params.token || ''), secret);
  if (!verified) return res.status(401).json({ success: false, code: 'INVALID_TOKEN', message: 'Bağlantı geçersiz veya süresi dolmuş.' });
  const data = getCustomerScreenData(verified.tenantId, verified.customerId);
  if (!data) return res.status(404).json({ success: false, code: 'NOT_FOUND', message: 'Cari bulunamadı.' });
  return res.json({ success: true, ...data });
});

export default router;
