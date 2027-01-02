import { Router } from 'express';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../middleware/authGuards';

export const syncRouter = Router();

// 2027-01-02 tarama düzeltmesi: bu uç daha önce yalnız kimlik doğrulamasından
// geçiyor (rol/izin yoktu) ve OFFLINE_SALE için HİÇBİR kayıt yazmadan
// "SYNCED" + hazırda numara tüketerek başarı üretiyordu (sahte başarı).
// Artık: kimlik + firma + invoices.create izni zorunlu; çevrimdışı satış bu
// uçtan desteklenmez — dürüst 503 döner, numara tüketmez, kayıt yazmaz.
syncRouter.post('/batch', requireAuth, resolveTenant, requirePermission(PERMISSIONS.INVOICES_CREATE), async (req, res) => {
  const { actions } = req.body ?? {};
  if (!actions || !Array.isArray(actions) || actions.length === 0) {
    return res.json({ success: true, processed: 0, message: 'İşlenecek kuyruk verisi yok.' });
  }
  if (actions.length > 100) {
    return res.status(400).json({ success: false, code: 'BATCH_TOO_LARGE', message: 'Tek seferde en fazla 100 çevrimdışı kayıt gönderilebilir.' });
  }
  return res.status(503).json({
    success: false,
    code: 'OFFLINE_SYNC_UNAVAILABLE',
    message: 'Çevrimdışı kayıt senkronu bu uçtan desteklenmiyor; satış ve tahsilat kayıtlarını POS/fatura akışından girin. Hiçbir kayıt yazılmadı.',
    processed: 0,
    results: actions.map((item: any) => ({ id: item?.localId ?? null, status: 'UNSUPPORTED' })),
  });
});
