/**
 * KONTÖR BAKİYE VE HAREKET UÇLARI (2026-12-04)
 * ============================================
 * ÜÇ BAKİYE AYRI DÖNER — tek sayıya indirgenmez:
 *
 *   tenant     → firmanın KULLANABİLECEĞİ kontör (ANA BAKİYE). Herkese açık.
 *   dealer     → platformun bayiye/müşteriye tanımladığı kontör. Yöneticiye.
 *   provider   → Hızlı Bilişim'in KENDİ sayacı. YALNIZ yetkili platform
 *                rollerine (SUPER_ADMIN / platform_admin) döner.
 *
 * GÜVENLİK:
 *   • `creditsRouter` altında `requireAuth` + `resolveTenant` vardır.
 *   • Tenant bakiyesi/hareketi HER ZAMAN `req.tenantId` ile süzülür (IDOR yok).
 *   • `?tenantId=` parametresi YALNIZ yetkili yöneticide dikkate alınır ve o
 *     durumda bile hedef firma DB'de aranır; yetkisiz kullanıcı 403 alır.
 *
 * `POST /provider/refresh` YALNIZ SORGULAR: kontör hareketi oluşturmaz,
 * cüzdanı değiştirmez.
 */
import { Router, Request, Response } from 'express';
import { storage } from '../../db/storage';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../../middleware/authGuards';
import { rateLimit } from '../../middleware/productionSecurity';
import {
  KONTOR_ENV, islemTuruEtiketi, kayitliSaglayiciBakiyesi, kontorUzlastirmaRaporu,
  kullanilabilirKontor, saglayiciBakiyesiniYenile, saglayiciHareketleriniYenile,
} from '../../services/kontorService';

export const kontorRouter = Router();
kontorRouter.use(requireAuth);
kontorRouter.use(resolveTenant);

/** Platform yetkilisi mi? Yanıtta sağlayıcı bakiyesini YALNIZ bu roller görür. */
function platformYetkili(req: Request): boolean {
  const user = req.user as any;
  return user?.role === 'SUPER_ADMIN' || req.userRole === 'platform_admin';
}

/** Yönetici mi (firma yöneticisi dahil)? Firma İÇİ yetkiler için kullanılır. */
function yoneticiMi(req: Request): boolean {
  if (platformYetkili(req)) return true;
  const roller = [...((req.user as any)?.effectiveRoles || []), ...((req.user as any)?.roleSlugs || [])];
  return roller.includes('COMPANY_ADMIN') || roller.includes('company_admin');
}

/**
 * Filtre parametresini güvenli biçimde çözer.
 *
 * ⚠️ `?tenantId=` YALNIZ PLATFORM YETKİLİSİNDE dikkate alınır. Firma
 * yöneticisi (COMPANY_ADMIN) BAŞKA firmanın kontörünü göremez — aksi hâlde
 * tek bir firmanın yöneticisi tüm portföyün bakiyesini okurdu (IDOR).
 * Yetkisiz denemede açık 403 döner (sessizce kendi verisine düşmez).
 */
function hedefTenant(req: Request, res: Response): string | null {
  const istenen = typeof req.query.tenantId === 'string' ? req.query.tenantId.trim() : '';
  const kendi = req.tenantId!;
  if (!istenen || istenen === kendi) return kendi;
  if (!platformYetkili(req)) {
    res.status(403).json({
      success: false,
      code: 'TENANT_FILTER_FORBIDDEN',
      message: 'Başka firmanın kontör bilgilerini görüntüleme yetkiniz yok.',
    });
    return null;
  }
  const varMi = (storage.getState().tenants || []).some(t => t.id === istenen);
  if (!varMi) {
    res.status(404).json({ success: false, code: 'TENANT_NOT_FOUND', message: 'Firma bulunamadı.' });
    return null;
  }
  return istenen;
}

/**
 * GET /api/v1/kontor/ozet — Üç bakiyeyi AYRI AYRI, anlamlarıyla döner.
 */
kontorRouter.get('/ozet', async (req: Request, res: Response) => {
  const tenantId = hedefTenant(req, res);
  if (!tenantId) return;

  const db = storage.getState();
  const tenant = (db.tenants || []).find(t => t.id === tenantId);
  if (!tenant) return res.status(404).json({ success: false, message: 'Firma bulunamadı.' });

  const cuzdan = kullanilabilirKontor(db, tenantId);
  const dealerCustomer = (db.dealerCustomers || []).find(c => c.tenantId === tenantId);
  const env = KONTOR_ENV();
  const snapshot = kayitliSaglayiciBakiyesi(env);

  const dusukBakiyeEsigi = cuzdan.lowThreshold ?? 20;
  const dusukBakiye = cuzdan.available !== null && cuzdan.available <= dusukBakiyeEsigi;

  res.setHeader('Cache-Control', 'no-store');
  res.json({
    success: true,
    tenantId,
    tenantName: tenant.name,
    // ── ANA BAKİYE: firmanın KULLANABİLECEĞİ kontör ─────────────────────
    uygulamaIci: {
      label: 'Kullanabileceğiniz kontör',
      aciklama: 'Bu firmanın ERP içinde e-Belge gönderiminde kullanabileceği kontör.',
      balance: cuzdan.balance,
      reserved: cuzdan.reserved,
      available: cuzdan.available,
      walletExists: cuzdan.walletExists,
      // Bilinmiyorsa `null` döner — 0 DEĞİL.
      bilinmiyor: !cuzdan.walletExists,
    },
    dusukBakiye: {
      active: dusukBakiye,
      threshold: dusukBakiyeEsigi,
      message: dusukBakiye
        ? `Kullanılabilir kontörünüz ${cuzdan.available} — uyarı eşiği ${dusukBakiyeEsigi}.`
        : null,
    },
    // ── BAYİ / PLATFORM TAHSİSİ ─────────────────────────────────────────
    bayiTahsisi: {
      label: 'Bayi portföyünde tanımlı kontör',
      aciklama: 'Platformun bu firmaya bayi portföyünde tanımladığı kontör. Uygulama içi bakiyeyle aynı olmak zorunda değildir.',
      visible: yoneticiMi(req),
      credits: yoneticiMi(req) && dealerCustomer?.credits
        ? {
            total: dealerCustomer.credits.total ?? null,
            used: dealerCustomer.credits.used ?? null,
            remaining: dealerCustomer.credits.remaining ?? null,
            warningLimit: dealerCustomer.credits.warningLimit ?? null,
          }
        : null,
    },
    // ── SAĞLAYICI BAKİYESİ (yalnız yetkili) ─────────────────────────────
    saglayici: platformYetkili(req)
      ? {
          label: 'Hızlı Bilişim sağlayıcı bakiyesi',
          aciklama: 'Platform hesabının sağlayıcıdaki kalan kontörü. Müşteri bakiyesi DEĞİLDİR.',
          visible: true,
          environment: env,
          accountTaxNumber: snapshot?.accountTaxNumber || null,
          remaining: snapshot?.remaining ?? null,
          counters: snapshot?.counters ?? null,
          lastSuccessAt: snapshot?.lastSuccessAt ?? null,
          lastAttemptAt: snapshot?.lastAttemptAt ?? null,
          lastError: snapshot?.lastError ?? null,
          guncellenemedi: !!snapshot?.lastError,
        }
      : { visible: false },
  });
});

/**
 * POST /api/v1/kontor/saglayici/yenile — YALNIZ SORGU.
 * Kontör hareketi oluşturmaz, cüzdanı değiştirmez, belge göndermez.
 */
kontorRouter.post(
  '/saglayici/yenile',
  requirePermission(PERMISSIONS.COMPANY_VIEW),
  rateLimit({
    name: 'kontor-provider-refresh',
    windowMs: 60_000,
    max: 12,
    identifier: req => `${req.tenantId}:${req.user!.id}`,
  }),
  async (req: Request, res: Response) => {
    if (!platformYetkili(req)) {
      return res.status(403).json({
        success: false,
        code: 'PROVIDER_BALANCE_FORBIDDEN',
        message: 'Sağlayıcı bakiyesini sorgulama yetkisi yalnız platform yöneticisindedir.',
      });
    }
    const bakiye = await saglayiciBakiyesiniYenile();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      success: !bakiye.lastError,
      environment: bakiye.environment,
      remaining: bakiye.remaining,
      counters: bakiye.counters,
      lastSuccessAt: bakiye.lastSuccessAt,
      lastAttemptAt: bakiye.lastAttemptAt,
      // Hata olsa bile SON BİLİNEN bakiye döner; arayüz "Güncellenemedi" der.
      guncellenemedi: !!bakiye.lastError,
      message: bakiye.lastError
        ? `Güncellenemedi: ${bakiye.lastError}`
        : 'Sağlayıcı bakiyesi güncellendi.',
    });
  },
);

/**
 * POST /api/v1/kontor/saglayici/hareketler/yenile — YALNIZ SORGU.
 */
kontorRouter.post(
  '/saglayici/hareketler/yenile',
  requirePermission(PERMISSIONS.COMPANY_VIEW),
  rateLimit({
    name: 'kontor-provider-movements',
    windowMs: 60_000,
    max: 12,
    identifier: req => `${req.tenantId}:${req.user!.id}`,
  }),
  async (req: Request, res: Response) => {
    if (!platformYetkili(req)) {
      return res.status(403).json({
        success: false,
        code: 'PROVIDER_MOVEMENTS_FORBIDDEN',
        message: 'Sağlayıcı hareketlerini sorgulama yetkisi yalnız platform yöneticisindedir.',
      });
    }
    const cache = await saglayiciHareketleriniYenile();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      success: !cache.lastError,
      environment: cache.environment,
      totalCount: cache.providerTotalCount,
      pageSize: cache.pageSize,
      lastSuccessAt: cache.lastSuccessAt,
      lastError: cache.lastError,
      // Sağlayıcı sayfalama SUNMUYOR: toplam > dönen ise bu AÇIKÇA bildirilir.
      sayfalamaSiniri: cache.providerTotalCount && cache.providerTotalCount > cache.movements.length
        ? `Sağlayıcı tek yanıtta ${cache.pageSize} kayıt döndürüyor (toplam ${cache.providerTotalCount}). `
          + 'Sayfalama parametreleri desteklenmiyor; daha eski hareketler görüntülenemiyor.'
        : null,
    });
  },
);

/**
 * GET /api/v1/kontor/hareketler — BİRLEŞİK hareket listesi.
 *
 * İki kaynak AYRI etiketlenir (`kaynak` alanı), karıştırılmaz:
 *   • 'UYGULAMA'  → firmanın kendi kontör defteri (kullanılan/eklenen).
 *   • 'SAGLAYICI' → Hızlı Bilişim'in kontör hareketleri (yalnız yetkili).
 *
 * Filtreler: `from`, `to` (YYYY-MM-DD), `kind` (işlem türü), `tenantId`
 * (yalnız yetkili), `kaynak`.
 */
kontorRouter.get('/hareketler', requirePermission(PERMISSIONS.COMPANY_VIEW), (req: Request, res: Response) => {
  const tenantId = hedefTenant(req, res);
  if (!tenantId) return;

  const db = storage.getState();
  const from = typeof req.query.from === 'string' && req.query.from ? req.query.from : null;
  const to = typeof req.query.to === 'string' && req.query.to ? req.query.to : null;
  const kind = typeof req.query.kind === 'string' && req.query.kind ? req.query.kind : null;
  const kaynak = typeof req.query.kaynak === 'string' && req.query.kaynak ? req.query.kaynak : null;

  const tarihAraliginda = (iso: string | null): boolean => {
    if (!iso) return true;
    const gun = iso.slice(0, 10);
    if (from && gun < from) return false;
    if (to && gun > to) return false;
    return true;
  };

  const satirlar: Array<Record<string, unknown>> = [];

  // ── 1. Uygulama içi defter ────────────────────────────────────────────
  if (!kaynak || kaynak === 'UYGULAMA') {
    for (const e of (db.kontorLedger || []).filter(x => x.tenantId === tenantId)) {
      if (kind && e.kind !== kind) continue;
      if (!tarihAraliginda(e.createdAt)) continue;
      satirlar.push({
        kaynak: 'UYGULAMA',
        id: e.id,
        tarih: e.createdAt,
        tenantId: e.tenantId,
        firma: (db.tenants || []).find(t => t.id === e.tenantId)?.name || null,
        islemTuru: e.kind,
        islemTuruEtiketi: e.kind,
        belgeNo: e.referenceNo || null,
        miktar: e.amount,
        yon: e.amount >= 0 ? 'EKLENDI' : 'KULLANILDI',
        kaynakAdi: e.source,
        bakiyeSonrasi: e.balanceAfter, // bilinmiyorsa null
        aciklama: e.description,
        yapan: e.performedBy,
      });
    }
  }

  // ── 2. Sağlayıcı hareketleri (yalnız yetkili) ─────────────────────────
  if ((!kaynak || kaynak === 'SAGLAYICI') && platformYetkili(req)) {
    const cache = (db.providerCreditMovements || []).find(m => m.id === 'provider-credit-movements');
    for (const h of cache?.movements || []) {
      const tarih = h.satinAlmaTarihi;
      if (!tarihAraliginda(tarih)) continue;
      const tur = islemTuruEtiketi(h.islemTuru);
      if (kind && String(h.islemTuru) !== kind && tur.label !== kind) continue;
      satirlar.push({
        kaynak: 'SAGLAYICI',
        id: `prv-${h.kontorId}`,
        tarih,
        tenantId: null, // sağlayıcı hareketi PLATFORM kapsamlıdır
        firma: h.vknTckn,
        islemTuru: h.islemTuru,
        islemTuruEtiketi: tur.label,
        belgeNo: h.kontorId,
        miktar: h.birimMiktari,
        yon: tur.direction,
        kaynakAdi: cache?.environment === 'PRODUCTION' ? 'HIZLI_BILISIM_CANLI' : 'HIZLI_BILISIM_TEST',
        // Sağlayıcı hareket sonrası bakiyeyi DÖNDÜRMÜYOR → uydurma yok.
        bakiyeSonrasi: null,
        aciklama: h.aciklama,
        yapan: 'Hızlı Bilişim',
      });
    }
  }

  satirlar.sort((a, b) => String(b.tarih || '').localeCompare(String(a.tarih || '')));

  res.setHeader('Cache-Control', 'no-store');
  res.json({
    success: true,
    tenantId,
    filters: { from, to, kind, kaynak, tenantId: req.query.tenantId || tenantId },
    count: satirlar.length,
    rows: satirlar,
  });
});

/**
 * GET /api/v1/kontor/ayarlar — düşük bakiye eşiği.
 * PUT ile yalnız firma yöneticisi değiştirebilir.
 */
kontorRouter.get('/ayarlar', requirePermission(PERMISSIONS.COMPANY_VIEW), (req: Request, res: Response) => {
  const tenantId = hedefTenant(req, res);
  if (!tenantId) return;
  const wallet = (storage.getState().creditWallets || []).find(w => w.tenantId === tenantId);
  res.json({
    success: true,
    lowCreditThreshold: wallet?.lowCreditThreshold ?? null,
    canEdit: yoneticiMi(req),
  });
});

kontorRouter.put(
  '/ayarlar',
  requirePermission(PERMISSIONS.COMPANY_UPDATE),
  async (req: Request, res: Response) => {
    const tenantId = hedefTenant(req, res);
    if (!tenantId) return;
    if (!yoneticiMi(req)) {
      return res.status(403).json({ success: false, message: 'Eşiği yalnız firma yöneticisi değiştirebilir.' });
    }
    const ham = Number(req.body?.lowCreditThreshold);
    if (!Number.isInteger(ham) || ham < 0 || ham > 100000) {
      return res.status(400).json({
        success: false,
        message: 'Eşik 0 ile 100000 arasında tam sayı olmalıdır.',
      });
    }
    await storage.runTransaction(draft => {
      draft.creditWallets ||= [];
      const wallet = draft.creditWallets.find(w => w.tenantId === tenantId);
      if (!wallet) throw new Error('Kontör cüzdanı bulunamadı.');
      wallet.lowCreditThreshold = ham;
      wallet.updatedAt = new Date().toISOString();
    });
    res.json({ success: true, lowCreditThreshold: ham, message: `Düşük bakiye eşiği ${ham} olarak güncellendi.` });
  },
);

/**
 * GET /api/v1/kontor/uzlastirma — iki AÇIK konunun kanıtı (yalnız yetkili).
 * Hiçbir kayıt silinmez; hiçbir mali düzeltme yapılmaz.
 */
kontorRouter.get('/uzlastirma', (req: Request, res: Response) => {
  if (!platformYetkili(req)) {
    return res.status(403).json({ success: false, message: 'Uzlaştırma raporu yalnız platform yöneticisine açıktır.' });
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, report: kontorUzlastirmaRaporu(storage.getState()) });
});
