import { Router, Request, Response } from 'express';
import { storage } from '../db/storage';
import type { FormDesign } from '../db/schema';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../middleware/authGuards';
import { moduleGate } from '../middleware/moduleGate';

const router = Router();

// 2027-01-02 tarama düzeltmesi: bu router daha önce yalnız genel defaultDeny
// kimlik doğrulamasından geçiyordu — rol/izin kapısı ve firma kapsamı yoktu.
// Artık settings ile aynı kapı: ayarlar modülü + okuma company.view, yazma
// company.update. Tasarımlar firma sahipliğiyle listelenir; sahiplik alanı
// taşımayan kayıtlar paylaşılan (built-in/eski) sayılır ve yalnız platform
// yöneticisi bunları değiştirebilir/silebilir.
router.use(requireAuth, resolveTenant, moduleGate('ayarlar'));
const canUpdateDesign = requirePermission(PERMISSIONS.COMPANY_UPDATE);

const isPlatformAdmin = (req: Request): boolean =>
  req.user?.role === 'SUPER_ADMIN' || req.user?.role === 'ADMIN' || req.userRole === 'platform_admin';
const visibleToTenant = (d: FormDesign, tenantId: string): boolean =>
  !d.tenantId || d.tenantId === tenantId;

// Firma tercihi ortak varsayılanı yalnız bu firmanın görünümünde geçersiz kılar.
function designsForTenant(all: FormDesign[], tenantId: string): FormDesign[] {
  const defaults = new Set(all.filter(d => d.tenantId === tenantId && d.isDefault).map(d => d.documentType));
  return all.filter(d => visibleToTenant(d, tenantId)).map(d =>
    !d.tenantId && d.isDefault && defaults.has(d.documentType) ? { ...d, isDefault: false } : d);
}

const DESIGN_FIELDS = ['name', 'documentType', 'description', 'isDefault', 'paperSize', 'orientation',
  'marginTop', 'marginBottom', 'marginLeft', 'marginRight', 'sections', 'metadata'] as const;
function pickDesignFields(body: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(DESIGN_FIELDS.filter(k => k in body).map(k => [k, body[k]]));
}

const generateId = () => 'fd-' + Date.now() + '-' + Math.random().toString(36).substr(2, 6);

// GET /api/form-designs — tüm form tasarımları
router.get('/', (req: Request, res: Response) => {
  try {
    const state = storage.getState();
    const designs = designsForTenant(state.formDesigns || [], req.tenantId!);
    const { documentType } = req.query;
    const filtered = documentType
      ? designs.filter(d => d.documentType === documentType)
      : designs;
    return res.json({ success: true, formDesigns: filtered, total: filtered.length });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/form-designs/:id — belirli tasarım
router.get('/:id', (req: Request, res: Response) => {
  try {
    const state = storage.getState();
    const design = designsForTenant(state.formDesigns || [], req.tenantId!).find(d => d.id === req.params.id);
    if (!design) return res.status(404).json({ success: false, error: 'Form tasarımı bulunamadı.' });
    return res.json({ success: true, formDesign: design });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/form-designs — yeni tasarım oluştur
router.post('/', canUpdateDesign, async (req: Request, res: Response) => {
  try {
    const body = req.body as Partial<FormDesign>;
    if (!body.name) return res.status(400).json({ success: false, error: 'Tasarım adı gerekli.' });
    if (!body.documentType) return res.status(400).json({ success: false, error: 'Belge türü gerekli.' });

    const newDesign: FormDesign = {
      id: generateId(),
      name: body.name,
      documentType: body.documentType,
      description: body.description,
      version: 1,
      isDefault: body.isDefault ?? false,
      isBuiltIn: false,
      paperSize: body.paperSize ?? 'A4',
      orientation: body.orientation ?? 'portrait',
      marginTop: body.marginTop ?? 10,
      marginBottom: body.marginBottom ?? 10,
      marginLeft: body.marginLeft ?? 15,
      marginRight: body.marginRight ?? 15,
      sections: body.sections ?? [],
      metadata: body.metadata,
      tenantId: req.tenantId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: req.user?.id || 'system',
    };

    await storage.runTransaction(draft => {
      if (!draft.formDesigns) draft.formDesigns = [];
      // Eğer varsayılan yapılıyorsa, aynı tipteki diğerlerini sıfırla
      if (newDesign.isDefault) {
        draft.formDesigns
          .filter(d => d.documentType === newDesign.documentType && d.tenantId === newDesign.tenantId)
          .forEach(d => { d.isDefault = false; });
      }
      draft.formDesigns.push(newDesign);
    });

    return res.status(201).json({ success: true, formDesign: newDesign });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// PUT /api/form-designs/:id — güncelle
router.put('/:id', canUpdateDesign, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const body = req.body as Partial<FormDesign>;

    await storage.runTransaction(draft => {
      if (!draft.formDesigns) draft.formDesigns = [];
      const idx = draft.formDesigns.findIndex(d => d.id === id);
      if (idx === -1) throw new Error('Form tasarımı bulunamadı.');

      const existing = draft.formDesigns[idx];
      if (!visibleToTenant(existing, req.tenantId!)) throw new Error('Form tasarımı bulunamadı.');
      if ((!existing.tenantId || existing.isBuiltIn) && !isPlatformAdmin(req)) throw Object.assign(new Error('Yerleşik form tasarımlarını yalnız platform yöneticisi değiştirebilir.'), { statusCode: 403 });
      if (existing.isBuiltIn && body.sections !== undefined) {
        // Built-in şablonlar için section değişikliğine izin ver ama isBuiltIn false yap
        existing.isBuiltIn = false;
      }

      if (body.isDefault && !existing.isDefault) {
        // Aynı tipteki diğerlerini sıfırla
        draft.formDesigns
          .filter(d => d.documentType === existing.documentType && d.id !== id && d.tenantId === existing.tenantId)
          .forEach(d => { d.isDefault = false; });
      }

      draft.formDesigns[idx] = {
        ...existing,
        ...pickDesignFields(body as Record<string, unknown>),
        id: existing.id,
        tenantId: existing.tenantId,
        isBuiltIn: existing.isBuiltIn && body.sections === undefined ? existing.isBuiltIn : false,
        createdAt: existing.createdAt,
        createdBy: existing.createdBy,
        updatedAt: new Date().toISOString(),
        version: existing.version + 1,
      };
    });

    const updated = storage.getState().formDesigns.find(d => d.id === id);
    return res.json({ success: true, formDesign: updated });
  } catch (err: any) {
    const status = err.statusCode === 403 ? 403 : err.message.includes('bulunamadı') ? 404 : 500;
    return res.status(status).json({ success: false, error: err.message });
  }
});

// DELETE /api/form-designs/:id — sil
router.delete('/:id', canUpdateDesign, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    await storage.runTransaction(draft => {
      if (!draft.formDesigns) draft.formDesigns = [];
      const idx = draft.formDesigns.findIndex(d => d.id === id && visibleToTenant(d, req.tenantId!));
      if (idx === -1) throw new Error('Form tasarımı bulunamadı.');
      if (!draft.formDesigns[idx].tenantId && !isPlatformAdmin(req)) throw Object.assign(new Error('Paylaşılan form tasarımlarını yalnız platform yöneticisi silebilir.'), { statusCode: 403 });
      if (draft.formDesigns[idx].isBuiltIn) throw new Error('Yerleşik form tasarımları silinemez.');
      draft.formDesigns.splice(idx, 1);
    });
    return res.json({ success: true, message: 'Form tasarımı silindi.' });
  } catch (err: any) {
    const status = err.statusCode === 403 ? 403 : err.message.includes('bulunamadı') ? 404 : 400;
    return res.status(status).json({ success: false, error: err.message });
  }
});

// POST /api/form-designs/:id/default — varsayılan yap
router.post('/:id/default', canUpdateDesign, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    await storage.runTransaction(draft => {
      if (!draft.formDesigns) draft.formDesigns = [];
      const target = draft.formDesigns.find(d => d.id === id && visibleToTenant(d, req.tenantId!));
      if (!target) throw new Error('Form tasarımı bulunamadı.');
      if ((!target.tenantId || target.isBuiltIn) && !isPlatformAdmin(req)) {
        throw Object.assign(new Error('Paylaşılan tasarımı varsayılan yapmak için önce firmanıza kopyalayın.'), { statusCode: 403 });
      }
      draft.formDesigns
        .filter(d => d.documentType === target.documentType && d.tenantId === target.tenantId)
        .forEach(d => { d.isDefault = false; });
      target.isDefault = true;
      target.updatedAt = new Date().toISOString();
    });
    return res.json({ success: true, message: 'Varsayılan form tasarımı güncellendi.' });
  } catch (err: any) {
    return res.status(err.statusCode === 403 ? 403 : 404).json({ success: false, error: err.message });
  }
});

// POST /api/form-designs/:id/duplicate — kopyala
router.post('/:id/duplicate', canUpdateDesign, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const state = storage.getState();
    const source = (state.formDesigns || []).find(d => d.id === id && visibleToTenant(d, req.tenantId!));
    if (!source) return res.status(404).json({ success: false, error: 'Kaynak bulunamadı.' });

    const copy: FormDesign = {
      ...JSON.parse(JSON.stringify(source)),
      id: generateId(),
      name: source.name + ' (Kopya)',
      isDefault: false,
      isBuiltIn: false,
      tenantId: req.tenantId,
      version: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: req.user?.id || 'system',
    };

    await storage.runTransaction(draft => {
      if (!draft.formDesigns) draft.formDesigns = [];
      draft.formDesigns.push(copy);
    });

    return res.status(201).json({ success: true, formDesign: copy });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/form-designs/:id/export — JSON dışa aktar
router.get('/:id/export', (req: Request, res: Response) => {
  try {
    const state = storage.getState();
    const design = designsForTenant(state.formDesigns || [], req.tenantId!).find(d => d.id === req.params.id);
    if (!design) return res.status(404).json({ success: false, error: 'Form tasarımı bulunamadı.' });

    const { tenantId: _ownTenant, ...exportDataBase } = design;
    const exportData = { ...exportDataBase, exportedAt: new Date().toISOString(), exportVersion: '2.0' };
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${design.name.replace(/[^a-zA-Z0-9]/g, '_')}.form.json"`);
    return res.json(exportData);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/form-designs/import — JSON içe aktar
router.post('/import', canUpdateDesign, async (req: Request, res: Response) => {
  try {
    const body = req.body as FormDesign & { exportedAt?: string; exportVersion?: string };
    if (!body.name || !body.documentType || !Array.isArray(body.sections)) {
      return res.status(400).json({ success: false, error: 'Geçersiz form tasarımı dosyası.' });
    }

    const imported: FormDesign = {
      ...(pickDesignFields(body as unknown as Record<string, unknown>) as Partial<FormDesign>),
      documentType: body.documentType,
      id: generateId(),
      isDefault: false,
      isBuiltIn: false,
      tenantId: req.tenantId,
      version: 1,
      paperSize: body.paperSize ?? 'A4',
      orientation: body.orientation ?? 'portrait',
      marginTop: body.marginTop ?? 10,
      marginBottom: body.marginBottom ?? 10,
      marginLeft: body.marginLeft ?? 15,
      marginRight: body.marginRight ?? 15,
      sections: body.sections,
      name: body.name + ' (İçe Aktarıldı)',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      createdBy: req.user?.id || 'system',
    };

    await storage.runTransaction(draft => {
      if (!draft.formDesigns) draft.formDesigns = [];
      draft.formDesigns.push(imported);
    });

    return res.status(201).json({ success: true, formDesign: imported });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

export { router as formDesignsRouter };
