/**
 * İŞBEY CLOUD — CARİ MUTABAKAT BEYANI / e-MUTABAKAT API (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Logo Cloud "Online Mutabakat / e-Mutabakat" eklentisi karşılığı: cari için
 * tarih aralığındaki bakiyeyi dondurup beyan üretir; beyan gönderilir, karşı
 * taraf PUBLIC token bağlantısıyla onaylar veya itiraz eder.
 * YALNIZ KAYIT/TAKİP — cari bakiye, cari hareket veya muhasebe DEĞİŞMEZ.
 *
 * YETKİ: okuma `customers.view`, yazma `customers.update`.
 * TENANT: `resolveRequestTenantId(req)` (token'dan); gövdedeki tenantId okunmaz.
 *   GET    /api/v1/reconciliation                    (liste + özet)
 *   POST   /api/v1/reconciliation                    (beyan oluştur: DRAFT)
 *   GET    /api/v1/reconciliation/:id                (detay: snapshot satırları dahil)
 *   POST   /api/v1/reconciliation/:id/send           (DRAFT → SENT; public bağlantı)
 *   POST   /api/v1/reconciliation/:id/cancel         (→ CANCELLED)
 *   GET    /api/v1/reconciliation-public/:token      (karşı taraf: beyanı gör)
 *   POST   /api/v1/reconciliation-public/:token/respond (karşı taraf: onay/itiraz)
 */
import { Router, type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { storage } from '../../db/storage';
import type { ReconciliationStatement } from '../../db/schema';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../../middleware/authGuards';
import { resolveRequestTenantId } from '../../security/policies';
import { isOwnedBy } from '../../security/tenantOwnership';
import {
  validateReconciliationInput, buildReconciliationSnapshot, canTransitionReconciliation,
  summarizeReconciliations, publicToken, findByToken, ReconciliationError,
  isEmailAddress, reconciliationEmailText, reconciliationPublicUrl,
} from '../../services/reconciliation';
import { queueAndSendMail } from '../../services/emailOutboxService';

export const v1ReconciliationRouter = Router();
v1ReconciliationRouter.use(requireAuth, resolveTenant);

const read = requirePermission(PERMISSIONS.CUSTOMERS_VIEW);
const write = requirePermission(PERMISSIONS.CUSTOMERS_UPDATE);
const paramId = (req: Request) => (Array.isArray(req.params.id) ? req.params.id[0] : String(req.params.id || ''));
const ownedRow = (db: ReturnType<typeof storage.getState>, id: string, tenantId: string) =>
  (db.reconciliationStatements || []).find(s => s.id === id && s.tenantId === tenantId);

v1ReconciliationRouter.get('/', read, (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const list = (db.reconciliationStatements || []).filter(s => s.tenantId === tenantId)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  res.json({ success: true, statements: list, summary: summarizeReconciliations(db, tenantId) });
});

v1ReconciliationRouter.post('/', write, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const v = validateReconciliationInput(req.body || {});
  if (!v.ok || !v.normalized) return res.status(400).json({ success: false, message: v.message || 'Geçersiz beyan.' });
  try {
    const created = await storage.runTransaction(draft => {
      const customer = (draft.customers || []).find(c => c.id === v.normalized!.customerId && isOwnedBy(c, tenantId) && !c.deletedAt);
      if (!customer) throw new ReconciliationError(404, 'NOT_FOUND', 'Cari kart bulunamadı.');
      const snapshot = buildReconciliationSnapshot(draft, tenantId, customer, v.normalized!.from, v.normalized!.to);
      const now = new Date().toISOString();
      const row: ReconciliationStatement = {
        id: `mut-${randomUUID()}`, tenantId, customerId: customer.id, customerTitle: customer.title,
        from: snapshot.from, to: snapshot.to, balances: snapshot.balances, movementCount: snapshot.movementCount,
        status: 'DRAFT', publicToken: publicToken(),
        ...(v.normalized!.notes ? { notes: v.normalized!.notes } : {}),
        ...(v.normalized!.message ? { message: v.normalized!.message } : {}),
        userId: user.id, createdAt: now, updatedAt: now,
      };
      draft.reconciliationStatements = [...(draft.reconciliationStatements || []), row];
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'CREATE', module: 'CUSTOMER', documentNo: row.id, ipAddress: req.ip || '127.0.0.1',
        details: `Mutabakat beyanı oluşturuldu: ${customer.title} (${row.from}–${row.to})` });
      return row;
    });
    res.status(201).json({ success: true, statement: created, message: 'Mutabakat beyanı oluşturuldu.' });
  } catch (err: any) {
    res.status(err instanceof ReconciliationError ? err.statusCode : 400).json({ success: false, code: err?.code, message: err?.message || 'Beyan oluşturulamadı.' });
  }
});

v1ReconciliationRouter.get('/:id', read, (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const row = ownedRow(db, paramId(req), tenantId);
  if (!row) return res.status(404).json({ success: false, message: 'Mutabakat beyanı bulunamadı.' });
  const customer = (db.customers || []).find(c => c.id === row.customerId && isOwnedBy(c, tenantId));
  const snapshot = customer ? buildReconciliationSnapshot(db, tenantId, customer, row.from, row.to) : null;
  res.json({ success: true, statement: row, snapshot });
});

v1ReconciliationRouter.post('/:id/send', write, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  try {
    const { updated, emailTo } = await storage.runTransaction(draft => {
      const row = ownedRow(draft, paramId(req), tenantId);
      if (!row) throw new ReconciliationError(404, 'NOT_FOUND', 'Mutabakat beyanı bulunamadı.');
      if (!canTransitionReconciliation(row.status, 'SENT')) throw new ReconciliationError(409, 'INVALID_TRANSITION', `Beyan ${row.status} durumundan gönderilemez.`);
      const customer = (draft.customers || []).find(c => c.id === row.customerId && isOwnedBy(c, tenantId) && !c.deletedAt);
      const now = new Date().toISOString();
      const next: ReconciliationStatement = { ...row, status: 'SENT', sentAt: now, updatedAt: now };
      draft.reconciliationStatements = (draft.reconciliationStatements || []).map(s => s.id === row.id ? next : s);
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'UPDATE', module: 'CUSTOMER', documentNo: row.id, ipAddress: req.ip || '127.0.0.1',
        details: `Mutabakat beyanı gönderildi: ${row.customerTitle} (${row.from}–${row.to})` });
      return { updated: next, emailTo: isEmailAddress(customer?.email) ? customer!.email!.trim().toLowerCase() : undefined };
    });

    // 2026-12-18: Cari e-postası VARSA bildirim kuyruğa alınır ve GERÇEK sonuç
    // beyana yazılır. SMTP eksikse e-posta `QUEUED` kalır — "gönderildi"
    // DENMEZ (CLAUDE.md md.1: sahte başarı yasak). E-posta yoksa kuyruğa bir
    // şey girmez, kullanıcı bağlantıyı elle paylaşır.
    let statement = updated;
    let mailNote = '';
    if (emailTo) {
      const link = reconciliationPublicUrl(updated.publicToken);
      const outbox = await queueAndSendMail({
        tenantId,
        to: emailTo,
        kind: 'RECONCILIATION',
        subject: `Cari mutabakat beyanı — ${updated.from} – ${updated.to}`,
        text: reconciliationEmailText({ customerTitle: updated.customerTitle, from: updated.from, to: updated.to, link }),
      });
      statement = await storage.runTransaction(draft => {
        const current = ownedRow(draft, paramId(req), tenantId) || updated;
        const next: ReconciliationStatement = { ...current, emailStatus: outbox.status, emailTo,
          emailMessageId: outbox.id, emailLastError: outbox.lastError,
          ...(outbox.status === 'SENT' ? { emailSentAt: outbox.sentAt || new Date().toISOString() } : {}) };
        draft.reconciliationStatements = (draft.reconciliationStatements || []).map(s => s.id === current.id ? next : s);
        return next;
      });
      mailNote = outbox.status === 'SENT'
        ? ` Tanıtım e-postası ${emailTo} adresine gönderildi.`
        : outbox.status === 'QUEUED'
          ? ` E-posta şu an gönderilemedi (kuyrukta bekliyor): ${outbox.lastError || 'SMTP yapılandırması eksik.'}`
          : ` E-posta gönderilemedi: ${outbox.lastError || 'bilinmeyen hata.'}`;
    }
    res.json({ success: true, statement, publicPath: `/api/v1/reconciliation-public/${statement.publicToken}`,
      message: `Mutabakat beyanı gönderildi.${mailNote}` });
  } catch (err: any) {
    res.status(err instanceof ReconciliationError ? err.statusCode : 400).json({ success: false, code: err?.code, message: err?.message || 'Gönderilemedi.' });
  }
});

v1ReconciliationRouter.post('/:id/cancel', write, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  try {
    const updated = await storage.runTransaction(draft => {
      const row = ownedRow(draft, paramId(req), tenantId);
      if (!row) throw new ReconciliationError(404, 'NOT_FOUND', 'Mutabakat beyanı bulunamadı.');
      if (!canTransitionReconciliation(row.status, 'CANCELLED')) throw new ReconciliationError(409, 'INVALID_TRANSITION', `Beyan ${row.status} durumundan iptal edilemez.`);
      const next: ReconciliationStatement = { ...row, status: 'CANCELLED', updatedAt: new Date().toISOString() };
      draft.reconciliationStatements = (draft.reconciliationStatements || []).map(s => s.id === row.id ? next : s);
      return next;
    });
    res.json({ success: true, statement: updated, message: 'Mutabakat beyanı iptal edildi.' });
  } catch (err: any) {
    res.status(err instanceof ReconciliationError ? err.statusCode : 400).json({ success: false, code: err?.code, message: err?.message || 'İptal edilemedi.' });
  }
});

export default v1ReconciliationRouter;

/**
 * KARŞI TARAF (public) uçları — oturum GEREKMEZ; yalnız token bilen erişir.
 * Ayrı router'a bağlanır: `/api/v1/reconciliation-public`.
 */
export const v1ReconciliationPublicRouter = Router();

// Token ile yalnız gönderilmiş (SENT/CONFIRMED/DISPUTED) beyan görülebilir.
v1ReconciliationPublicRouter.get('/:token', (req: Request, res: Response) => {
  const token = Array.isArray(req.params.token) ? req.params.token[0] : String(req.params.token || '');
  const row = findByToken(storage.getState(), token);
  if (!row || row.status === 'DRAFT' || row.status === 'CANCELLED') return res.status(404).json({ success: false, message: 'Mutabakat beyanı bulunamadı.' });
  res.json({ success: true, statement: {
    customerTitle: row.customerTitle, from: row.from, to: row.to, balances: row.balances, movementCount: row.movementCount,
    status: row.status, message: row.message, notes: row.notes, sentAt: row.sentAt, respondedAt: row.respondedAt, responseNote: row.responseNote,
  } });
});

v1ReconciliationPublicRouter.post('/:token/respond', async (req: Request, res: Response) => {
  const token = Array.isArray(req.params.token) ? req.params.token[0] : String(req.params.token || '');
  const decision = req.body?.decision;
  if (!['CONFIRM', 'DISPUTE'].includes(decision)) return res.status(400).json({ success: false, message: 'Karar CONFIRM veya DISPUTE olmalıdır.' });
  const respondedByName = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 120) : '';
  const responseNote = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 500) : '';
  try {
    const updated = await storage.runTransaction(draft => {
      const row = findByToken(draft, token);
      if (!row || row.status === 'DRAFT' || row.status === 'CANCELLED') throw new ReconciliationError(404, 'NOT_FOUND', 'Mutabakat beyanı bulunamadı.');
      const target = decision === 'CONFIRM' ? 'CONFIRMED' : 'DISPUTED';
      if (!canTransitionReconciliation(row.status, target)) throw new ReconciliationError(409, 'INVALID_TRANSITION', `Beyan ${row.status} durumunda; yanıt verilemez.`);
      const now = new Date().toISOString();
      const next: ReconciliationStatement = { ...row, status: target, respondedAt: now, updatedAt: now,
        ...(responseNote ? { responseNote } : {}), ...(respondedByName ? { respondedByName } : {}) };
      draft.reconciliationStatements = (draft.reconciliationStatements || []).map(s => s.id === row.id ? next : s);
      return next;
    });
    res.json({ success: true, status: updated.status, message: updated.status === 'CONFIRMED' ? 'Mutabakat onaylandı.' : 'Mutabakata itiraz edildi.' });
  } catch (err: any) {
    res.status(err instanceof ReconciliationError ? err.statusCode : 400).json({ success: false, code: err?.code, message: err?.message || 'Yanıt kaydedilemedi.' });
  }
});
