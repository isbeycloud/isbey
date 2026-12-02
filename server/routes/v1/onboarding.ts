import { Router } from 'express';
import { OnboardingService } from '../../services/faz8/onboardingService';
// FAZ 25.2-C: tenantId yalnızca token'dan çözümlenir (query/body/header kaynağı yasak)
import { resolveRequestTenantId } from '../../security/policies';

const router = Router();

/**
 * GET /api/v1/onboarding/progress
 * Kurulum ilerleme durumu
 */
router.get('/progress', (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const progress = OnboardingService.getProgress(tenantId);
  return res.json({ success: true, progress });
});

// Eski istemciler için demo işleminin kapalı olduğunu bildir.
router.post('/demo-data', (_req, res) => {
  res.status(503).json({ success: false, code: 'DEMO_DATA_UNAVAILABLE', message: 'Bu ekrandan demo veri oluşturma kapalı.' });
});

export default router;
