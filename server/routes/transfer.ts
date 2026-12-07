/**
 * VERİ AKTARIMI — FATURA AKTARIM UÇLARI (2026-12-06)
 * ==================================================
 * AKIŞ (tek ve anlaşılır):
 *   POST /transfer/invoices/preview   → satırlar + düzeltmeler → ÖNİZLEME
 *   POST /transfer/invoices/apply     → onay + revision → YAZ (createInvoice)
 *   GET  /transfer/jobs/:id           → iş durumu (yarıda kalan işi sürdür)
 *
 * GÜVENLİK:
 *  • Her uç `requireAuth` + `resolveTenant` + izin kapısından geçer.
 *  • `tenantId` GÖVDEDEN DEĞİL, oturumdan gelir; gövdeyle ezilemez.
 *  • Devir tarihi zorunlu (çift sayım politikası).
 *  • Aynı dosya ikinci kez aktarılmaz (SHA-256 + firma + tür + tarih).
 *  • Önizleme sonrası veri değişirse onay GEÇERSİZ (409).
 *
 * MALİ YAZMA MEVCUT SERVİSLE: `DocumentConversionService.createInvoice`.
 * Bu rota fatura/stok/cari hareketini KENDİSİ yazmaz.
 * İçe aktarma YENİ BELGE GÖNDERMEZ (e-belge gönderimi ayrı eylemdir).
 */
import { Router, Request, Response } from 'express';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../middleware/authGuards';
import { rateLimit } from '../middleware/productionSecurity';
import { storage } from '../db/storage';
import { isOwnedBy, requireOwnedWarehouse, warehouseGateStatus } from '../security/tenantOwnership';
import { DocumentConversionService } from '../services/documentConversionService';
import {
  findDuplicateInvoice, planInvoiceImport, toCreateInvoiceParams, type InvoiceImportRow, type InvoiceImportOverride,
} from '../services/transfer/invoiceImport';
import {
  approveJob, createPreviewJob, fileHashOf, findExistingJob, finishJob, markRow,
} from '../services/transfer/importJob';
import { decideOpeningPolicy } from '../services/transfer/openingPolicy';
import { parseDate } from '../services/transfer/normalize';

export const transferRouter = Router();
transferRouter.use(requireAuth);
transferRouter.use(resolveTenant);

// ── Gövde doğrulama ────────────────────────────────────────────────────────

function parseRows(value: unknown): { rows?: InvoiceImportRow[]; error?: string } {
  if (!Array.isArray(value) || !value.length) return { error: 'Aktarılacak fatura satırı bulunamadı.' };
  if (value.length > 2000) return { error: 'Bir seferde en fazla 2.000 fatura aktarılabilir.' };
  const rows: InvoiceImportRow[] = [];
  const lines = new Set<number>();
  for (const [i, raw] of value.entries()) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: `${i + 1}. satır geçersiz.` };
    const r = raw as Record<string, unknown>;
    const text = (k: string) => (typeof r[k] === 'string' ? (r[k] as string).slice(0, 250) : undefined);
    if (Array.isArray(r.items) && r.items.length > 500) return { error: `${i + 1}. satırda en fazla 500 kalem olabilir.` };
    const items = Array.isArray(r.items) ? (r.items as any[]).map(it => ({
      productCode: typeof it?.productCode === 'string' ? it.productCode.slice(0, 80) : undefined,
      productName: typeof it?.productName === 'string' ? it.productName.slice(0, 200) : undefined,
      quantity: typeof it?.quantity === 'string' ? it.quantity.slice(0, 30) : undefined,
      unitPrice: typeof it?.unitPrice === 'string' ? it.unitPrice.slice(0, 30) : undefined,
      vatRate: typeof it?.vatRate === 'string' ? it.vatRate.slice(0, 12) : undefined,
      discount1: typeof it?.discount1 === 'string' ? it.discount1.slice(0, 12) : undefined,
      discount2: typeof it?.discount2 === 'string' ? it.discount2.slice(0, 12) : undefined,
    })) : undefined;
    // ⚠️ 2026-12-06 ÖLÇÜLEN KUSUR: satır numarası `i+1` ile EZİLİYORDU.
    // İstemci `line` gönderdiğinde (ör. dosyada 2. satır) sunucu onu 1 yapıyor,
    // böylece KULLANICI DÜZELTMELERİ (`overrides`) yanlış satıra düşüyordu.
    // Artık geçerli istemci numarası KORUNUR.
    const istemciSatiri = Number(r.line);
    const line = Number.isInteger(istemciSatiri) && istemciSatiri > 0 && istemciSatiri <= 100000 ? istemciSatiri : i + 1;
    if (lines.has(line)) return { error: `Satır numarası birden fazla kullanılmış: ${line}.` };
    lines.add(line);
    rows.push({
      line,
      uuid: text('uuid'), documentNo: text('documentNo'), date: text('date'),
      documentType: text('documentType'), customerTitle: text('customerTitle'),
      customerTaxId: text('customerTaxId'), total: text('total'), currency: text('currency'),
      status: text('status'), items,
    });
  }
  return { rows };
}

function parseOverrides(value: unknown): InvoiceImportOverride[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(o => o && typeof o === 'object')
    .map(o => ({
      line: Number((o as any).line),
      customerId: typeof (o as any).customerId === 'string' ? (o as any).customerId : undefined,
      skip: (o as any).skip === true,
    }))
    .filter(o => Number.isInteger(o.line) && o.line > 0);
}

transferRouter.get('/invoices/options', requirePermission(PERMISSIONS.INVOICES_CREATE), (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const tenantId = req.tenantId!;
  const db = storage.getState();
  const warehouses = db.warehouses.filter(w => requireOwnedWarehouse([w], w.id, tenantId).ok)
    .map(({ id, name }) => ({ id, name }));
  const customers = db.customers.filter(customer => isOwnedBy(customer, tenantId))
    .map(({ id, code, title }) => ({ id, code, title }));
  return res.json({ warehouses, customers });
});

// ── Önizleme ───────────────────────────────────────────────────────────────

transferRouter.post('/invoices/preview', requirePermission(PERMISSIONS.INVOICES_CREATE, PERMISSIONS.INVOICES_VIEW), rateLimit({
  name: 'transfer-invoice-preview', windowMs: 60_000, max: 30,
  identifier: req => `${req.tenantId}:${req.user!.id}`,
}), async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const tenantId = req.tenantId!;
  const parsed = parseRows(req.body?.rows);
  if (parsed.error || !parsed.rows) return res.status(400).json({ success: false, message: parsed.error });

  const transferDate = parseDate(req.body?.transferDate);
  const policy = decideOpeningPolicy({
    transferDate: transferDate.value,
    hasOpeningBalances: req.body?.includeOpeningBalances === true,
    hasDocuments: true,
    hasOpenItems: req.body?.hasOpenItems === true,
    requestedMethod: req.body?.openingMethod ?? undefined,
  });
  if (!policy.ok || policy.method !== 'DOCUMENTS_ONLY') {
    return res.status(400).json({ success: false, code: 'OPENING_POLICY',
      message: policy.ok ? 'Fatura aktarımı için yalnız belgeler yöntemini seçin.' : policy.explanation, warnings: policy.warnings });
  }

  const preview = planInvoiceImport(storage.getState(), tenantId, parsed.rows, parseOverrides(req.body?.overrides), transferDate.value!);
  return res.json({
    success: true,
    ...preview,
    transferDate: transferDate.value,
    openingPolicy: { method: policy.method, explanation: policy.explanation, warnings: policy.warnings },
  });
});

// ── Uygulama ───────────────────────────────────────────────────────────────

transferRouter.post('/invoices/apply', requirePermission(PERMISSIONS.INVOICES_CREATE), rateLimit({
  name: 'transfer-invoice-apply', windowMs: 60_000, max: 10,
  identifier: req => `${req.tenantId}:${req.user!.id}`,
}), async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const tenantId = req.tenantId!;
  const userId = req.user!.id;

  const parsed = parseRows(req.body?.rows);
  if (parsed.error || !parsed.rows) return res.status(400).json({ success: false, message: parsed.error });

  const transferDate = parseDate(req.body?.transferDate);
  if (!transferDate.ok) return res.status(400).json({ success: false, message: 'Devir tarihi zorunludur ve geçerli olmalıdır.' });

  const overrides = parseOverrides(req.body?.overrides);

  /**
   * ⚠️ 2026-12-06 ÖLÇÜLEN SIRA KUSURU: revizyon kontrolü dosya kapısından
   * ÖNCE geliyordu. Aynı dosya ikinci kez gönderildiğinde mükerrer tespiti
   * revizyonu değiştirip `REVISION_STALE` dönüyor, asıl neden
   * (`DUPLICATE_IMPORT`) gizleniyordu. Artık DOSYA KAPISI ÖNCE çalışır:
   * aynı dosya + aynı devir tarihi → hiç plan hesaplanmadan ret.
   */
  const fileHash = typeof req.body?.fileHash === 'string' && /^[0-9a-f]{64}$/.test(req.body.fileHash)
    ? req.body.fileHash
    : fileHashOf(JSON.stringify(parsed.rows));
  const mevcut = findExistingJob(storage.getState(), { tenantId, kind: 'INVOICES', fileHash, transferDate: transferDate.value! });
  if (mevcut) {
    return res.status(409).json({
      success: false, code: 'DUPLICATE_IMPORT',
      message: 'Bu dosya daha önce bu devir tarihiyle aktarıldı; ikinci kez kayıt oluşturulmadı.',
      job: mevcut,
    });
  }

  if (req.body?.includeOpeningBalances === true && req.body.openingMethod !== 'DOCUMENTS_ONLY') {
    return res.status(400).json({ success: false, code: 'OPENING_POLICY', message: 'Fatura aktarımı için yalnız belgeler yöntemini seçin.' });
  }
  const approvedState = storage.getState();
  const preview = planInvoiceImport(approvedState, tenantId, parsed.rows, overrides, transferDate.value!);
  if (preview.revision !== req.body?.revision) {
    return res.status(409).json({
      success: false, code: 'REVISION_STALE',
      message: 'Önizleme eski: veri veya eşleme değişti. Yeniden önizleyip onaylayın.',
      preview,
    });
  }
  if (!preview.counts.ready) {
    return res.status(400).json({ success: false, message: 'Aktarılacak hazır fatura yok.' });
  }

  const warehouse = requireOwnedWarehouse(approvedState.warehouses, req.body?.warehouseId, tenantId);
  if (warehouse.ok === false) {
    return res.status(warehouseGateStatus(warehouse)).json({ success: false, code: warehouse.code, message: warehouse.message });
  }

  const hazirSatirlar = preview.rows.filter(r => r.state === 'ready');
  const { job, alreadyApplied } = await createPreviewJob({
    tenantId, kind: 'INVOICES', fileHash, fileName: req.body?.fileName, transferDate: transferDate.value!,
    mappingVersion: Number(req.body?.mappingVersion) || 1, revision: preview.revision,
    rows: hazirSatirlar.map(r => ({ key: `inv:${r.line}:${r.documentNo ?? ''}`, line: r.line })),
  }, userId);
  if (alreadyApplied) {
    return res.status(409).json({
      success: false, code: 'DUPLICATE_IMPORT',
      message: 'Bu dosya daha önce bu devir tarihiyle aktarıldı; ikinci kez kayıt oluşturulmadı.',
      job,
    });
  }

  const onay = await approveJob({ tenantId, jobId: job.id, revision: preview.revision, userId }, preview.revision);
  if (onay.ok === false) {
    return res.status(409).json({ success: false, code: onay.code, message: onay.message, job: onay.job });
  }

  const written: Array<{ line: number; invoiceId: string; invoiceNo: string }> = [];
  const failed: Array<{ line: number; message: string }> = [];
  const rowByLine = new Map(parsed.rows.map(r => [r.line, r]));

  let concurrentlySkipped = 0;
  for (const satir of hazirSatirlar) {
    const kaynak = rowByLine.get(satir.line)!;
    const customerId = satir.matchedCustomerId!;
    const key = `inv:${satir.line}:${satir.documentNo ?? ''}`;
    try {
      const params = toCreateInvoiceParams({
        tenantId, row: kaynak, customerId, products: approvedState.products,
        warehouseId: warehouse.warehouse.id, jobId: job.id,
      });
      if (!params) throw new Error('Satır faturaya çevrilemedi.');
      const invoice = await storage.runTransaction(async draft => {
        if (findDuplicateInvoice(draft, tenantId, kaynak, customerId)) {
          await markRow({ tenantId, jobId: job.id, key, status: 'SKIPPED', message: 'Kaynak belge ERP’de zaten kayıtlı.' });
          return null;
        }
        const created = await DocumentConversionService.createInvoice({
          ...params, tenantId, userId, username: req.user!.fullName || req.user!.username,
        });
        await markRow({ tenantId, jobId: job.id, key, status: 'WRITTEN' });
        return created;
      });
      if (invoice) written.push({ line: satir.line, invoiceId: invoice.id, invoiceNo: invoice.invoiceNo });
      else concurrentlySkipped++;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Fatura yazılamadı.';
      await markRow({ tenantId, jobId: job.id, key, status: 'FAILED', message });
      failed.push({ line: satir.line, message });
    }
  }

  const biten = await storage.runTransaction(async () => {
    const finished = await finishJob({ tenantId, jobId: job.id });
    storage.addAuditLog({
      tenantId, userId, username: req.user!.username, action: 'CREATE', module: 'FINANCE',
      ipAddress: req.ip || '', documentNo: finished?.id,
      details: `Fatura aktarımı · ${written.length} yazıldı, ${failed.length} hata, `
        + `${preview.counts.duplicate + concurrentlySkipped} mükerrer atlandı · devir ${transferDate.value} · dosya ${fileHash.slice(0, 12)}…`,
    });
    return finished;
  });

  return res.json({
    success: failed.length === 0,
    job: biten,
    written,
    failed,
    skipped: { duplicate: preview.counts.duplicate + concurrentlySkipped, needsReview: preview.counts.needsReview, error: preview.counts.error },
  });
});

// ── İş durumu ──────────────────────────────────────────────────────────────

transferRouter.get('/jobs/:id', requirePermission(PERMISSIONS.INVOICES_VIEW), (req: Request, res: Response) => {
  const job = (storage.getState().transferImportJobs || [])
    .find(j => j.id === req.params.id && j.tenantId === req.tenantId);
  if (!job) return res.status(404).json({ success: false, message: 'Aktarım işi bulunamadı.' });
  return res.json({ success: true, job });
});
