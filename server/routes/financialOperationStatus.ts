import { Router } from 'express';
import { requireAuth, resolveTenant } from '../middleware/authGuards';
import { getFinancialWrite } from '../services/financialWrite';

export const financialOperationStatusRouter = Router();
financialOperationStatusRouter.get('/:key', requireAuth, resolveTenant, (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try { res.json({ success: true, ...getFinancialWrite(req, req.params.key) }); }
  catch (error: any) {
    res.status(error.statusCode || 503).json({ success: false, code: error.code, message: error.statusCode ? error.message : 'İşlem durumu doğrulanamadı.' });
  }
});
