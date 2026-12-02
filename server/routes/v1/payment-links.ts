import { Router, type Response } from 'express';
import { storage } from '../../db/storage';
import { filterOwned } from '../../security/tenantOwnership';
import { requireAuth, resolveTenant } from '../../middleware/authGuards';

const router = Router();
router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

const unavailable = (_req: unknown, res: Response) =>
  res.status(503).json({ success: false, code: 'CUSTOMER_COLLECTION_UNAVAILABLE',
    message: 'Müşteri ödeme linkleri şu anda kullanılamıyor. Ödeme için firma ile iletişime geçin.' });

router.get('/resolve/:token', unavailable);
router.post('/pay', unavailable);
router.use(requireAuth, resolveTenant);
router.get('/', (req, res) => {
  const links = filterOwned(storage.getState().paymentLinks, req.tenantId!)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map(({ id, customerTitle, amount, currency, status, createdAt }) => ({ id, customerTitle, amount, currency, status, createdAt }));
  res.json({ success: true, count: links.length, paymentLinks: links });
});
router.post('/', unavailable);

export default router;
