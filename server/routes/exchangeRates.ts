/**
 * İŞBEY CLOUD — GÜNLÜK DÖVİZ KURU API (2026-12-19)
 * ============================================================================
 * Belge ekranlarında dövizli fiyatın (örn. USD tanımlı satış fiyatı) cari
 * kartı para birimine / TL'ye çevrilebilmesi için GÜNLÜK TCMB kurunu verir.
 *
 *   GET /api/exchange-rates/daily?currency=USD&type=SatisKur
 *     → { success, currency, rate, rateType, rateDate?, source:'TCMB', message? }
 *
 * Yetki: oturum yeterlidir (requireAuth). Kur okumak yazma değildir; tüm
 * belgeler (fatura/irsaliye/teklif/sipariş) aynı uçtan okuyabilsin diye ayrı
 * bir permission kodu İSTENMEZ (mevcut ekranlar da kendi kur uçlarını böyle
 * kullanıyor). Tenant'a bağlı veri YOKTUR; kur herkese aynıdır.
 *
 * ⚠️ KUR UYDURULMAZ (CLAUDE.md md.1): sağlayıcı yanıt vermezse success:false,
 * rate:null döner; istemci hesaplamayı kur olmadan YAPMAMALIDIR.
 */
import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/authGuards';
import { getDailyRate, normalizeRateCurrency, type RateKind } from '../services/exchangeRates';
import { HizliConnectService } from '../services/hizliConnectService';

export const exchangeRatesRouter = Router();

exchangeRatesRouter.use(requireAuth);

exchangeRatesRouter.get('/daily', async (req: Request, res: Response) => {
  const currency = normalizeRateCurrency(req.query.currency);
  if (!currency) {
    return res.status(400).json({ success: false, rate: null, message: 'Geçerli bir döviz cinsi girin (USD, EUR, GBP).' });
  }
  if (req.query.type !== undefined && req.query.type !== 'AlisKur' && req.query.type !== 'SatisKur') {
    return res.status(400).json({ success: false, rate: null, message: 'Geçersiz döviz kuru türü.' });
  }
  const rateType: RateKind = req.query.type === 'AlisKur' ? 'AlisKur' : 'SatisKur';
  const quote = await getDailyRate(HizliConnectService, currency, rateType);
  return res.json(quote);
});
