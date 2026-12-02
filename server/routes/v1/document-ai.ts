import { Router, type RequestHandler } from 'express';
import { storage } from '../../db/storage';
import { requireAuth, resolveTenant } from '../../middleware/authGuards';
import { filterOwned } from '../../security/tenantOwnership';

const router = Router();
router.use(requireAuth, resolveTenant);

router.get('/jobs', (req, res) => {
  const jobs = filterOwned(storage.getState().documentAIJobs, req.tenantId!);
  res.json({ success: true, count: jobs.length, jobs });
});

router.get('/jobs/:id', (req, res) => {
  const job = filterOwned(storage.getState().documentAIJobs, req.tenantId!).find(row => row.id === req.params.id);
  if (!job) return res.status(404).json({ success: false, message: 'OCR kaydı bulunamadı.' });
  res.json({ success: true, job });
});

const documentReadingUnavailable: RequestHandler = (_req, res) => {
  res.status(503).json({
    success: false,
    code: 'DOCUMENT_AI_UNAVAILABLE',
    message: 'Belge AI ile dosya okuma ve fatura oluşturma şu anda kapalı. Alışlar ekranından fatura girebilirsiniz.',
  });
};

router.post('/upload', documentReadingUnavailable);
router.post('/jobs/:id/create-invoice', documentReadingUnavailable);

export default router;
