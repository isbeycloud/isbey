/**
 * İŞBEY CLOUD — MUHASEBE ÇEKİRDEĞİ API (2026-12-16) — Logo Cloud uyarlaması
 * ==========================================================================
 * Tekdüzen Hesap Planı, yansıtma şablonları, otomatik yevmiye fişleri
 * (mizan / yevmiye / kebir / bilanço / gelir tablosu) ve gerçekleşmiş kur
 * farkı dekontları.
 *
 * YETKİ: `moduleGate('muhasebe')` — MODULE_ROLES.muhasebe = SUPER_ADMIN,
 * ADMIN, COMPANY_ADMIN, MUHASEBE. Dosya geneli auth + tenant + modül kapısı;
 * yazma uçları ayrıca izin kodu ister.
 *
 * İZİN NOTU: `accounting.*` kodları registry'de REZERVE ve
 * `faz252bPermissionRegistryTest` bunların route'lara BAĞLANMAMASINI zorunlu
 * tutar. Bu yüzden yazma uçları `reports.view` izni + `moduleGate('muhasebe')`
 * ile korunur: modül kapısı zaten yalnız muhasebe rollerini geçirir, izin kodu
 * ise "RAPOR" (salt okunur izleyici) rolünün yazmasını engeller.
 *   - Okuma:  moduleGate('muhasebe')
 *   - Yazma:  moduleGate('muhasebe') + requirePermission(REPORTS_VIEW) + RAPOR rolü reddi
 *
 * TENANT: Tüm okuma/yazma `resolveRequestTenantId(req)` (token'dan) ile kapsamlanır; istek
 * gövdesindeki tenantId ASLA okunmaz (FAZ 25.2-C kuralı).
 */

import { Router, type Request, type Response } from 'express';
import { storage } from '../../db/storage';
import type { AccountingAccount, AccountingTemplate, FxDifferenceNote } from '../../db/schema';
import { PERMISSIONS, requireAuth, resolveTenant } from '../../middleware/authGuards';
import { resolveRequestTenantId } from '../../security/policies';
import { moduleGate } from '../../middleware/moduleGate';
import {
  DEFAULT_CHART, DEFAULT_TEMPLATES, deriveJournal, trialBalance, generalLedger, incomeStatement,
  balanceSheet, realizedFxDifference, isForeignCurrency,
} from '../../services/accountingLedger';

export const v1AccountingRouter = Router();

v1AccountingRouter.use(requireAuth, resolveTenant, moduleGate('muhasebe'));

/** Yazma yetkisi: muhasebe modülü (moduleGate) + rapor görüntüleme izni + RAPOR rolü reddi. */
function canWriteAccounting(req: Request): boolean {
  const user = req.user;
  if (!user) return false;
  const roles: string[] = [...(user.effectiveRoles || []), user.role, ...(user.roleSlugs || [])].filter(Boolean);
  if (roles.includes('SUPER_ADMIN') || roles.includes('ADMIN') || roles.includes('platform_admin')) return true;
  if (user.role === 'RAPOR' || roles.includes('viewer') || roles.includes('RAPOR')) return false;
  const perms: string[] = [...(user.permissionCodes || []), ...(req.userPermissions || [])];
  return perms.includes('*') || perms.includes(PERMISSIONS.REPORTS_VIEW) || perms.includes('reports.*');
}

function requireAccountingWrite(req: Request, res: Response, next: () => void) {
  if (!canWriteAccounting(req)) {
    return res.status(403).json({ success: false, code: 'FORBIDDEN_ACCOUNTING_WRITE', message: 'Muhasebe kaydı değiştirmek için yetkiniz bulunmuyor.' });
  }
  next();
}

function accountsOf(db: ReturnType<typeof storage.getState>, tenantId: string): AccountingAccount[] {
  // Sahiplik: açık tenantId → o firma; tenantId taşımayan (varsayılan plan
  // kopyaları) → her firma. Firma yalnızca KENDİ özel hesaplarını ekler.
  const stored = (db.accountingAccounts || []).filter(a => {
    const owner = (a as AccountingAccount & { tenantId?: string }).tenantId;
    return !owner || owner === tenantId || tenantId === 'tnt-isbey';
  });
  return stored.length ? stored : DEFAULT_CHART;
}

function templatesOfTenant(db: ReturnType<typeof storage.getState>, tenantId: string): AccountingTemplate[] {
  return (db.accountingTemplates || []).filter(t => {
    const owner = (t as AccountingTemplate & { tenantId?: string }).tenantId;
    return !owner || owner === tenantId || tenantId === 'tnt-isbey';
  });
}

/** Geçerli bir takvim tarihi mi? (2026-13-99 gibi biçime uyan ama var olmayan tarihleri eler.) */
function isRealDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function parseRange(req: Request): { from?: string; to?: string } | { error: string } {
  const { from, to } = req.query as { from?: string; to?: string };
  const ok = (v?: string) => v === undefined || v === '' || isRealDate(v);
  if (!ok(from) || !ok(to)) return { error: 'Tarih aralığı YYYY-AA-GG biçiminde geçerli bir tarih olmalıdır.' };
  if (from && to && from > to) return { error: 'Başlangıç tarihi bitiş tarihinden sonra olamaz.' };
  return { from: from || undefined, to: to || undefined };
}

// ─── Hesap Planı ────────────────────────────────────────────────────────────

/** GET /api/v1/accounting/accounts — firma hesap planı (yoksa varsayılan). */
v1AccountingRouter.get('/accounts', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const custom = accountsOf(db, tenantId);
  res.json({ success: true, accounts: custom, isDefault: custom === DEFAULT_CHART, defaults: DEFAULT_CHART });
});

/** POST /api/v1/accounting/accounts — hesap ekle (kod tekil). */
v1AccountingRouter.post('/accounts', requireAccountingWrite, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const { code, name, group, normalBalance } = req.body || {};
  const groups = ['DONEN_VARLIK', 'DURAN_VARLIK', 'KISA_VADELI_YABANCI', 'UZUN_VADELI_YABANCI', 'OZKAYNAK', 'GELIR', 'GIDER', 'MALIYET'];
  if (typeof code !== 'string' || !/^[0-9]{3}(\.[0-9]{1,4})?$/.test(code.trim())) {
    return res.status(400).json({ success: false, message: 'Hesap kodu 100 veya 100.01 biçiminde olmalıdır.' });
  }
  if (typeof name !== 'string' || !name.trim() || name.length > 120) return res.status(400).json({ success: false, message: 'Hesap adı zorunludur.' });
  if (!groups.includes(group)) return res.status(400).json({ success: false, message: 'Geçersiz hesap grubu.' });
  if (normalBalance !== 'DEBIT' && normalBalance !== 'CREDIT') return res.status(400).json({ success: false, message: 'Normal bakiye yönü DEBIT veya CREDIT olmalıdır.' });
  try {
    const created = await storage.runTransaction(draft => {
      const existing = accountsOf(draft, tenantId);
      if (existing.some(a => a.code === code.trim())) throw Object.assign(new Error('Bu hesap kodu zaten tanımlı.'), { statusCode: 409 });
      const row: AccountingAccount & { tenantId?: string } = { code: code.trim(), name: name.trim(), group: group as AccountingAccount['group'], normalBalance, tenantId };
      // Varsayılan plan TEK KEZ (tenantId'siz) yazılır ve tüm firmalarla
      // paylaşılır; firmanın eklediği özel hesap tenantId taşır.
      const stored = (draft.accountingAccounts || []) as AccountingAccount[];
      if (!stored.length) draft.accountingAccounts = [...DEFAULT_CHART.map(a => ({ ...a })), row] as AccountingAccount[];
      else draft.accountingAccounts = [...stored, row] as AccountingAccount[];
      return row;
    });
    res.status(201).json({ success: true, account: created });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err.message });
  }
});

// ─── Yansıtma Şablonları ────────────────────────────────────────────────────

/** GET /api/v1/accounting/templates — firma şablonları (varsayılanlarla birleşik). */
v1AccountingRouter.get('/templates', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const custom = templatesOfTenant(db, tenantId);
  const merged = new Map<string, AccountingTemplate & { tenantId?: string; isCustom?: boolean }>(
    DEFAULT_TEMPLATES.map(t => [t.source, { ...t, isCustom: false }]));
  for (const t of custom) merged.set(t.source, { ...merged.get(t.source), ...t, isCustom: true });
  res.json({ success: true, templates: [...merged.values()], defaults: DEFAULT_TEMPLATES });
});

/** PUT /api/v1/accounting/templates/:source — bir kaynak türünün hesap eşlemesini değiştir. */
v1AccountingRouter.put('/templates/:source', requireAccountingWrite, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const source = String(req.params.source || '').trim();
  if (!DEFAULT_TEMPLATES.some(t => t.source === source)) {
    return res.status(400).json({ success: false, message: 'Bilinmeyen yansıtma kaynağı.' });
  }
  const { debit, credit, vatDebit, vatCredit, label } = req.body || {};
  try {
    const saved = await storage.runTransaction(draft => {
      const accounts = accountsOf(draft, tenantId);
      const codes = new Set(accounts.map(a => a.code));
      for (const [key, value] of Object.entries({ debit, credit, vatDebit, vatCredit })) {
        if (value !== undefined && value !== null && value !== '' && !codes.has(String(value))) {
          throw Object.assign(new Error(`Geçersiz hesap kodu (${key}): ${value}`), { statusCode: 400 });
        }
      }
      const row: AccountingTemplate & { tenantId?: string } = { source, tenantId };
      if (typeof debit === 'string' && debit.trim()) row.debit = debit.trim();
      if (typeof credit === 'string' && credit.trim()) row.credit = credit.trim();
      if (typeof vatDebit === 'string' && vatDebit.trim()) row.vatDebit = vatDebit.trim();
      if (typeof vatCredit === 'string' && vatCredit.trim()) row.vatCredit = vatCredit.trim();
      if (typeof label === 'string' && label.trim()) row.label = label.trim();
      const rest = (draft.accountingTemplates || []).filter(t => !((t as AccountingTemplate & { tenantId?: string }).tenantId === tenantId && t.source === source));
      draft.accountingTemplates = [...rest, row] as AccountingTemplate[];
      return row;
    });
    res.json({ success: true, template: saved });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err.message });
  }
});

/** DELETE /api/v1/accounting/templates/:source — firmaya özel eşlemeyi kaldır (varsayılana dön). */
v1AccountingRouter.delete('/templates/:source', requireAccountingWrite, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const source = String(req.params.source || '').trim();
  try {
    await storage.runTransaction(draft => {
      draft.accountingTemplates = (draft.accountingTemplates || []).filter(
        t => !((t as AccountingTemplate & { tenantId?: string }).tenantId === tenantId && t.source === source));
    });
    res.json({ success: true, message: 'Yansıtma şablonu varsayılana döndürüldü.' });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err?.message || 'Şablon sıfırlanamadı.' });
  }
});

// ─── Yevmiye Fişleri (türetilmiş) ───────────────────────────────────────────

/** GET /api/v1/accounting/journal — türetilmiş yevmiye fişleri + atlanan kayıtlar. */
v1AccountingRouter.get('/journal', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const range = parseRange(req);
  if ('error' in range) return res.status(400).json({ success: false, message: range.error });
  const db = storage.getState();
  const { entries, skipped } = deriveJournal(db, tenantId);
  const filtered = entries.filter(e => (!range.from || e.date >= range.from) && (!range.to || e.date <= range.to));
  const accounts = accountsOf(db, tenantId);
  res.json({ success: true, entries: filtered, skipped, accounts });
});

// ─── Mizan ──────────────────────────────────────────────────────────────────

v1AccountingRouter.get('/trial-balance', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const range = parseRange(req);
  if ('error' in range) return res.status(400).json({ success: false, message: range.error });
  const db = storage.getState();
  const { entries } = deriveJournal(db, tenantId);
  const accounts = accountsOf(db, tenantId);
  res.json({ success: true, ...trialBalance(entries, accounts, range.from, range.to), from: range.from, to: range.to });
});

// ─── Kebir (Büyük Defter) ───────────────────────────────────────────────────

v1AccountingRouter.get('/ledger', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const range = parseRange(req);
  if ('error' in range) return res.status(400).json({ success: false, message: range.error });
  const code = String(req.query.code || '').trim();
  if (!code) return res.status(400).json({ success: false, message: 'Hesap kodu (code) zorunludur.' });
  const db = storage.getState();
  const { entries } = deriveJournal(db, tenantId);
  const accounts = accountsOf(db, tenantId);
  res.json({ success: true, ledger: generalLedger(entries, code, accounts, range.from, range.to) });
});

// ─── Gelir Tablosu / Bilanço ────────────────────────────────────────────────

v1AccountingRouter.get('/income-statement', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const range = parseRange(req);
  if ('error' in range) return res.status(400).json({ success: false, message: range.error });
  const db = storage.getState();
  const { entries } = deriveJournal(db, tenantId);
  res.json({ success: true, ...incomeStatement(entries, range.from, range.to), from: range.from, to: range.to });
});

v1AccountingRouter.get('/balance-sheet', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const range = parseRange(req);
  if ('error' in range) return res.status(400).json({ success: false, message: range.error });
  const db = storage.getState();
  const { entries } = deriveJournal(db, tenantId);
  const accounts = accountsOf(db, tenantId);
  res.json({ success: true, ...balanceSheet(entries, accounts, range.from, range.to), from: range.from, to: range.to });
});

// ─── Kur Farkı Dekontları (gerçekleşmiş) ────────────────────────────────────

function fxNoteJournal(note: FxDifferenceNote, accountName: (c: string) => string) {
  const res = realizedFxDifference(
    { originalAmount: note.originalAmount, invoiceRate: note.invoiceRate, paymentRate: note.paymentRate,
      isCollection: note.type === 'CREDIT' },
    { tenantId: note.tenantId, documentNo: note.documentNo, date: note.date, sourceKey: `FX:${note.id}`, cashOrBankCode: note.cashOrBankCode },
  );
  res.journal.lines = res.journal.lines.map(l => ({ ...l, accountName: accountName(l.accountCode) }));
  return res.journal;
}

/** GET /api/v1/accounting/fx-notes — kur farkı dekont listesi. */
v1AccountingRouter.get('/fx-notes', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const list = (storage.getState().fxDifferenceNotes || []).filter(n => n.tenantId === tenantId);
  res.json({ success: true, notes: list.sort((a, b) => (a.date < b.date ? 1 : -1)) });
});

/**
 * POST /api/v1/accounting/fx-notes — gerçekleşmiş kur farkı dekontu kes.
 * Girdi: { type: 'CREDIT'|'DEBIT', date, invoiceId?, currency, originalAmount, invoiceRate, paymentRate, settledAmount?, description?, cashOrBankCode? }
 */
v1AccountingRouter.post('/fx-notes', requireAccountingWrite, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const { type, date, invoiceId, currency, originalAmount, invoiceRate, paymentRate, settledAmount, description, cashOrBankCode } = req.body || {};
  if (type !== 'CREDIT' && type !== 'DEBIT') return res.status(400).json({ success: false, message: 'Kur farkı dekont türü CREDIT (alacak) veya DEBIT (borç) olmalıdır.' });
  if (!currency || !isForeignCurrency(currency)) return res.status(400).json({ success: false, message: 'Geçerli bir döviz cinsi girin (USD, EUR…).' });
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return res.status(400).json({ success: false, message: 'Geçerli bir tarih girin.' });
  const orig = Number(originalAmount), inv = Number(invoiceRate), pay = Number(paymentRate);
  if (!Number.isFinite(orig) || orig <= 0 || !Number.isFinite(inv) || inv <= 0 || !Number.isFinite(pay) || pay <= 0) {
    return res.status(400).json({ success: false, message: 'Tutar ve kurlar pozitif olmalıdır.' });
  }
  if (settledAmount !== undefined && (!Number.isFinite(Number(settledAmount)) || Number(settledAmount) <= 0 || Number(settledAmount) > orig)) {
    return res.status(400).json({ success: false, message: 'Kapatılan tutar asıl tutardan büyük olamaz.' });
  }
  try {
    const note = await storage.runTransaction(draft => {
      let invoiceNo: string | undefined;
      if (invoiceId) {
        const invRow = (draft.invoices || []).find(i => i.id === invoiceId && (i.tenantId === tenantId || (tenantId === 'tnt-isbey' && !i.tenantId)));
        if (!invRow) throw Object.assign(new Error('Fatura bulunamadı.'), { statusCode: 404 });
        invoiceNo = invRow.invoiceNo;
      }
      const now = new Date().toISOString();
      const seq = storage.nextSequenceInTransaction(draft, 'FXNOTE');
      const computed = realizedFxDifference(
        { originalAmount: orig, invoiceRate: inv, paymentRate: pay, isCollection: type === 'CREDIT', settledAmount: settledAmount !== undefined ? Number(settledAmount) : undefined },
        { tenantId, documentNo: seq, date: String(date), sourceKey: `pending:${seq}`, cashOrBankCode: typeof cashOrBankCode === 'string' && cashOrBankCode.trim() ? cashOrBankCode.trim() : '102.01' },
      );
      const row: FxDifferenceNote = {
        id: `fx-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, tenantId, documentNo: seq, type, date: String(date),
        description: typeof description === 'string' ? description.slice(0, 300) : undefined, currency: String(currency).toUpperCase(),
        originalAmount: computed.settledAmount, invoiceRate: inv, paymentRate: pay, bookAmount: computed.bookAmount, actualAmount: computed.actualAmount,
        difference: computed.difference, direction: computed.direction, invoiceId: invoiceId || undefined, invoiceNo,
        cashOrBankCode: typeof cashOrBankCode === 'string' && cashOrBankCode.trim() ? cashOrBankCode.trim() : '102.01',
        userId: user.id, createdAt: now,
      };
      draft.fxDifferenceNotes = [...(draft.fxDifferenceNotes || []), row];
      return row;
    });
    res.status(201).json({ success: true, note });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err.message });
  }
});

/** GET /api/v1/accounting/fx-notes/:id/journal — dekontun yevmiye fişi. */
v1AccountingRouter.get('/fx-notes/:id/journal', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const note = (storage.getState().fxDifferenceNotes || []).find(n => n.id === req.params.id && n.tenantId === tenantId);
  if (!note) return res.status(404).json({ success: false, message: 'Kur farkı dekontu bulunamadı.' });
  const nameOf = (c: string) => accountsOf(storage.getState(), tenantId).find(a => a.code === c)?.name || c;
  res.json({ success: true, entry: fxNoteJournal(note, nameOf) });
});

// ─── Özet (tek çağrı: mizan + gelir tablosu + bilanço) ──────────────────────

v1AccountingRouter.get('/summary', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const range = parseRange(req);
  if ('error' in range) return res.status(400).json({ success: false, message: range.error });
  const db = storage.getState();
  const { entries, skipped } = deriveJournal(db, tenantId);
  const accounts = accountsOf(db, tenantId);
  res.json({
    success: true,
    entryCount: entries.filter(e => (!range.from || e.date >= range.from) && (!range.to || e.date <= range.to)).length,
    skippedCount: skipped.length,
    trialBalance: trialBalance(entries, accounts, range.from, range.to),
    incomeStatement: incomeStatement(entries, range.from, range.to),
    balanceSheet: balanceSheet(entries, accounts, range.from, range.to),
    from: range.from, to: range.to,
  });
});
