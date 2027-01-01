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
import type { AccountingAccount, AccountingTemplate, FxDifferenceNote, FixedAsset, PeriodLock, DatabaseState } from '../../db/schema';
import { validateFixedAssetInput, ownedFixedAssets, decorateFixedAssets, FixedAssetError } from '../../services/fixedAsset';
import { isRealPeriod, listPeriodLocks, validatePeriodLockInput, PeriodLockError } from '../../services/periodLock';
// 2026-12-23 (D5): kalıcı yevmiye — dönem kapanışı snapshot'ı.
import {
  closePeriodInDraft, unlockClosedPeriodInDraft, verifyJournalSnapshot, mergeSkippedRecords,
  journalEntriesForPeriod, JournalSnapshotError,
} from '../../services/journalSnapshot';
import { PERMISSIONS, requireAuth, resolveTenant } from '../../middleware/authGuards';
import { resolveRequestTenantId } from '../../security/policies';
import { moduleGate } from '../../middleware/moduleGate';
import {
  DEFAULT_CHART, DEFAULT_TEMPLATES, deriveJournal, trialBalance, generalLedger, incomeStatement,
  balanceSheet, realizedFxDifference, isForeignCurrency, type JournalEntry,
} from '../../services/accountingLedger';
import { buildAccountingGuidance } from '../../services/accountingGuidance';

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
    return !owner || owner === tenantId;
  });
  return stored.length ? stored : DEFAULT_CHART;
}

function templatesOfTenant(db: ReturnType<typeof storage.getState>, tenantId: string): AccountingTemplate[] {
  return (db.accountingTemplates || []).filter(t => {
    const owner = (t as AccountingTemplate & { tenantId?: string }).tenantId;
    return !owner || owner === tenantId;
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
  const merged = entriesWithClosedPeriods(db, tenantId, range);
  const entries = merged.entries;
  const { skipped } = merged;
  const filtered = entries.filter(e => (!range.from || e.date >= range.from) && (!range.to || e.date <= range.to));
  const accounts = accountsOf(db, tenantId);
  res.json({ success: true, entries: filtered, skipped, accounts, frozenPeriods: merged.frozenPeriods, ...(merged.invalidSnapshots.length ? { invalidSnapshots: merged.invalidSnapshots } : {}) });
});

/**
 * 2026-12-23 (D5): türetilmiş yevmiye fişlerini, kapanmış dönemler için
 * snapshot'taki DONMUŞ fişlerle DEĞİŞTİRİR. Kapanmış dönem dışındaki ay
 * türetilmiş kalır. Böylece kapanmış dönemin defteri sonradan değişmez.
 */
function entriesWithClosedPeriods(
  db: DatabaseState, tenantId: string, range: { from?: string; to?: string } = {},
) {
  const from = range.from?.slice(0, 7);
  const to = range.to?.slice(0, 7);
  const inRange = (month: string) => (!from || month >= from) && (!to || month <= to);
  const snaps = (db.accountingJournalSnapshots || []).filter(s =>
    (s.tenantId || 'tnt-isbey') === tenantId && inRange(s.period));
  const closedPeriods = new Set(snaps.map(s => s.period));
  const derived = deriveJournal(db, tenantId, month => inRange(month) && !closedPeriods.has(month));
  const skipped = mergeSkippedRecords(snaps, derived.skipped);
  const frozen: JournalEntry[] = [];
  const invalidSnapshots: string[] = [];
  for (const s of snaps) {
    if (!verifyJournalSnapshot(s)) invalidSnapshots.push(s.period);
    for (const e of s.entries) frozen.push(e as unknown as JournalEntry);
  }
  const openEntries = derived.entries.filter(e => !closedPeriods.has((e.date || '').slice(0, 7)));
  const entries = [...frozen, ...openEntries].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id.localeCompare(b.id)));
  return { entries, skipped, frozenPeriods: [...closedPeriods].sort(), invalidSnapshots };
}

// ─── DÖNEM SONU: KALICI YEVMMİYE SNAPSHOT'U (D5, 2026-12-23) ────────────────
// GET  /journal/snapshots                  → kapanmış dönemlerin listesi (hash/denge)
// GET  /journal/period?period=YYYY-MM      → o dönemin yevmiyesi (kapalıysa DONMUŞ)
// POST /journal/period-close               → dönemi kapat (snapshot + kilit)
// POST /journal/period-unlock              → snapshot yoksa kilidi aç
v1AccountingRouter.get('/journal/snapshots', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const list = (db.accountingJournalSnapshots || [])
    .filter(s => (s.tenantId || '') === tenantId || (!s.tenantId && tenantId === 'tnt-isbey'))
    .map(s => ({
      id: s.id, period: s.period, entryCount: s.entryCount, debitTotal: s.debitTotal, creditTotal: s.creditTotal,
      balanced: s.balanced, hash: s.hash, closedBy: s.closedBy, closedAt: s.closedAt,
      hashValid: verifyJournalSnapshot(s),
    }))
    .sort((a, b) => b.period.localeCompare(a.period));
  res.json({ success: true, snapshots: list });
});

v1AccountingRouter.get('/journal/period', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const period = String(req.query.period || '').trim();
  if (!isRealPeriod(period)) return res.status(400).json({ success: false, message: 'Dönem YYYY-AA biçiminde olmalıdır (ör. 2026-11).' });
  const db = storage.getState();
  const result = journalEntriesForPeriod(db, tenantId, period);
  res.json({ success: true, period, ...result });
});

v1AccountingRouter.post('/journal/period-close', requireAccountingWrite, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const period = String(req.body?.period || req.body?.month || '').trim();
  const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
  try {
    const out = await storage.runTransaction(draft => closePeriodInDraft(draft, tenantId, period, user.fullName || user.username, note));
    storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
      action: 'UPDATE', module: 'ACCOUNTING', documentNo: out.snapshot.period, ipAddress: req.ip || '127.0.0.1',
      details: `Dönem kapatıldı: ${out.snapshot.period} — ${out.snapshot.entryCount} fiş, borç ${out.snapshot.debitTotal}, alacak ${out.snapshot.creditTotal}, hash ${out.snapshot.hash.slice(0, 12)}…` });
    res.status(201).json({ success: true, snapshot: out.snapshot, lock: out.lock, message: `${out.snapshot.period} dönemi kapatıldı; yevmiye ${out.snapshot.entryCount} fişle donduruldu.` });
  } catch (err: any) {
    res.status(err instanceof JournalSnapshotError ? err.statusCode : (err?.statusCode || 400)).json({ success: false, code: err?.code, message: err?.message || 'Dönem kapatılamadı.' });
  }
});

v1AccountingRouter.post('/journal/period-unlock', requireAccountingWrite, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const period = String(req.body?.period || req.body?.month || '').trim();
  if (!isRealPeriod(period)) return res.status(400).json({ success: false, message: 'Dönem YYYY-AA biçiminde olmalıdır.' });
  try {
    await storage.runTransaction(draft => unlockClosedPeriodInDraft(draft, tenantId, period));
    storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
      action: 'UPDATE', module: 'ACCOUNTING', documentNo: period, ipAddress: req.ip || '127.0.0.1',
      details: `Dönem kilidi açıldı (snapshot'sız kilit): ${period}` });
    res.json({ success: true, message: `${period} döneminin kilidi açıldı.` });
  } catch (err: any) {
    res.status(err instanceof JournalSnapshotError ? err.statusCode : (err?.statusCode || 400)).json({ success: false, code: err?.code, message: err?.message || 'Kilit açılamadı.' });
  }
});

// ─── Mizan ──────────────────────────────────────────────────────────────────

v1AccountingRouter.get('/trial-balance', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const range = parseRange(req);
  if ('error' in range) return res.status(400).json({ success: false, message: range.error });
  const db = storage.getState();
  const { entries } = entriesWithClosedPeriods(db, tenantId);
  const accounts = accountsOf(db, tenantId);
  res.json({ success: true, ...trialBalance(entries, accounts, range.from, range.to), from: range.from, to: range.to });
});

// ─── Kebir (Büyük Defter) ───────────────────────────────────────────────────

// ─── Mizan & E-Defter Yol Göstericisi (2027-01-01) ───────────────────────────
v1AccountingRouter.get('/guidance', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  if (!tenantId) return res.status(401).json({ success: false, message: 'Kimlik doğrulanamadı.' });
  const rawPeriod = typeof req.query.period === 'string' ? req.query.period : undefined;
  if (req.query.period !== undefined && (!rawPeriod || !isRealPeriod(rawPeriod))) {
    return res.status(400).json({ success: false, code: 'INVALID_PERIOD', message: 'Dönem YYYY-MM biçiminde olmalıdır.' });
  }
  res.json({ success: true, guidance: buildAccountingGuidance(tenantId, rawPeriod) });
});

v1AccountingRouter.get('/ledger', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const range = parseRange(req);
  if ('error' in range) return res.status(400).json({ success: false, message: range.error });
  const code = String(req.query.code || '').trim();
  if (!code) return res.status(400).json({ success: false, message: 'Hesap kodu (code) zorunludur.' });
  const db = storage.getState();
  const { entries } = entriesWithClosedPeriods(db, tenantId);
  const accounts = accountsOf(db, tenantId);
  res.json({ success: true, ledger: generalLedger(entries, code, accounts, range.from, range.to) });
});

// ─── Gelir Tablosu / Bilanço ────────────────────────────────────────────────

v1AccountingRouter.get('/income-statement', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const range = parseRange(req);
  if ('error' in range) return res.status(400).json({ success: false, message: range.error });
  const db = storage.getState();
  const { entries } = entriesWithClosedPeriods(db, tenantId);
  res.json({ success: true, ...incomeStatement(entries, range.from, range.to), from: range.from, to: range.to });
});

v1AccountingRouter.get('/balance-sheet', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const range = parseRange(req);
  if ('error' in range) return res.status(400).json({ success: false, message: range.error });
  const db = storage.getState();
  const { entries } = entriesWithClosedPeriods(db, tenantId);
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

// ─── SABİT KIYMET / AMORTİSMAN (2026-12-17 — Logo Cloud uyarlaması) ──────────
// Logo Cloud Standard "Sabit Kıymet" eklentisinin karşılığı: demirbaş kaydı ve
// DOĞRUSAL amortisman TAKVİMİ. Bu uçlar YEVMIYE FİŞİ YAZMAZ, mevcut muhasebe
// mantığına dokunmaz; yalnız kayıt + türetilmiş takvim/özet döner.
//   GET    /api/v1/accounting/fixed-assets          (liste + özet/takvim)
//   POST   /api/v1/accounting/fixed-assets          (kayıt)
//   PATCH  /api/v1/accounting/fixed-assets/:id      (güncelle / elden çıkar)
//   DELETE /api/v1/accounting/fixed-assets/:id      (sil)
// Yetki: moduleGate('muhasebe') (router geneli) + yazma requireAccountingWrite.

v1AccountingRouter.get('/fixed-assets', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const { asOf } = req.query as { asOf?: string };
  if (asOf !== undefined && asOf !== '' && !isRealDate(asOf)) {
    return res.status(400).json({ success: false, message: 'asOf tarihi YYYY-AA-GG biçiminde olmalıdır.' });
  }
  const assets = ownedFixedAssets(storage.getState(), tenantId);
  const decorated = decorateFixedAssets(assets, { asOf: asOf || undefined });
  const active = assets.filter(a => (a.status || 'ACTIVE') === 'ACTIVE');
  const summaries = decorated.filter(d => (d.status || 'ACTIVE') === 'ACTIVE').map(d => d.summary);
  const totals = {
    count: assets.length,
    activeCount: active.length,
    disposedCount: assets.filter(a => a.status === 'DISPOSED').length,
    totalCost: Math.round(assets.reduce((s, a) => s + (Number(a.cost) || 0), 0) * 100) / 100,
    accumulatedDepreciation: Math.round(summaries.reduce((s, x) => s + x.accumulated, 0) * 100) / 100,
    netBookValue: Math.round(summaries.reduce((s, x) => s + x.bookValue, 0) * 100) / 100,
  };
  res.json({ success: true, asOf: asOf || new Date().toISOString().slice(0, 10), assets: decorated, totals });
});

v1AccountingRouter.post('/fixed-assets', requireAccountingWrite, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const v = validateFixedAssetInput(req.body);
  if (!v.ok || !v.normalized) return res.status(400).json({ success: false, message: v.message || 'Geçersiz sabit kıymet girdisi.' });
  const n = v.normalized;
  try {
    const created = await storage.runTransaction(draft => {
      const now = new Date().toISOString();
      const asset: FixedAsset = {
        id: `fa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, tenantId,
        ...n, status: 'ACTIVE', userId: user.id, createdAt: now, updatedAt: now,
      };
      draft.fixedAssets = [...(draft.fixedAssets || []), asset];
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'CREATE', module: 'ACCOUNTING', documentNo: asset.code || asset.id, ipAddress: req.ip || '127.0.0.1',
        details: `Sabit kıymet eklendi: ${asset.name} · maliyet ${asset.cost} · ${asset.usefulLifeMonths} ay` });
      return asset;
    });
    res.status(201).json({ success: true, asset: decorateFixedAssets([created])[0], message: 'Sabit kıymet kaydedildi.' });
  } catch (err: any) {
    res.status(err instanceof FixedAssetError ? err.statusCode : 400).json({ success: false, message: err?.message || 'Sabit kıymet kaydedilemedi.' });
  }
});

v1AccountingRouter.patch('/fixed-assets/:id', requireAccountingWrite, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const id = Array.isArray(req.params.id) ? req.params.id[0] : String(req.params.id || '');
  const body = (req.body || {}) as Partial<FixedAsset>;
  try {
    const updated = await storage.runTransaction(draft => {
      const idx = (draft.fixedAssets || []).findIndex(a => a.id === id && ownedFixedAssets({ fixedAssets: [a] }, tenantId).length > 0);
      if (idx < 0) throw new FixedAssetError(404, 'NOT_FOUND', 'Sabit kıymet bulunamadı.');
      const cur = draft.fixedAssets![idx];
      // Elden çıkarma: DISPOSED + disposedAt (takvim o aya kadar kesilir).
      if (body.status === 'DISPOSED') {
        if (!isRealDate(body.disposedAt)) throw new FixedAssetError(400, 'INVALID_DISPOSED_AT', 'Elden çıkış tarihi YYYY-AA-GG biçiminde geçerli olmalıdır.');
        const next: FixedAsset = { ...cur, status: 'DISPOSED', disposedAt: body.disposedAt, updatedAt: new Date().toISOString() };
        draft.fixedAssets = draft.fixedAssets!.map(a => a.id === id ? next : a);
        storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
          action: 'UPDATE', module: 'ACCOUNTING', documentNo: next.code || next.id, ipAddress: req.ip || '127.0.0.1',
          details: `Sabit kıymet elden çıkarıldı: ${next.name} (${body.disposedAt})` });
        return next;
      }
      if (body.status === 'ACTIVE') {
        const next: FixedAsset = { ...cur, status: 'ACTIVE', disposedAt: undefined, updatedAt: new Date().toISOString() };
        draft.fixedAssets = draft.fixedAssets!.map(a => a.id === id ? next : a);
        return next;
      }
      // Alan güncellemesi: doğrulama sonrası kısmi.
      const merged = { ...cur, ...body } as FixedAsset;
      const v = validateFixedAssetInput(merged);
      if (!v.ok || !v.normalized) throw new FixedAssetError(400, 'INVALID_INPUT', v.message || 'Geçersiz alan.');
      const next: FixedAsset = { ...cur, ...v.normalized, status: cur.status || 'ACTIVE', updatedAt: new Date().toISOString() };
      draft.fixedAssets = draft.fixedAssets!.map(a => a.id === id ? next : a);
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'UPDATE', module: 'ACCOUNTING', documentNo: next.code || next.id, ipAddress: req.ip || '127.0.0.1',
        details: `Sabit kıymet güncellendi: ${next.name}` });
      return next;
    });
    res.json({ success: true, asset: decorateFixedAssets([updated])[0], message: 'Sabit kıymet güncellendi.' });
  } catch (err: any) {
    res.status(err instanceof FixedAssetError ? err.statusCode : 400).json({ success: false, message: err?.message || 'Güncellenemedi.' });
  }
});

v1AccountingRouter.delete('/fixed-assets/:id', requireAccountingWrite, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const id = Array.isArray(req.params.id) ? req.params.id[0] : String(req.params.id || '');
  try {
    await storage.runTransaction(draft => {
      const existing = (draft.fixedAssets || []).find(a => a.id === id && ownedFixedAssets({ fixedAssets: [a] }, tenantId).length > 0);
      if (!existing) throw new FixedAssetError(404, 'NOT_FOUND', 'Sabit kıymet bulunamadı.');
      draft.fixedAssets = (draft.fixedAssets || []).filter(a => a.id !== id);
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'DELETE', module: 'ACCOUNTING', documentNo: existing.code || existing.id, ipAddress: req.ip || '127.0.0.1',
        details: `Sabit kıymet silindi: ${existing.name}` });
    });
    res.json({ success: true, message: 'Sabit kıymet silindi.' });
  } catch (err: any) {
    res.status(err instanceof FixedAssetError ? err.statusCode : 400).json({ success: false, message: err?.message || 'Silinemedi.' });
  }
});

// ─── DÖNEM KİLİDİ (2026-12-17 — eklemeli) ────────────────────────────────────
// Kilitli ay (YYYY-MM) için fatura/gider yazımı 409 PERIOD_LOCKED ile reddedilir
// (bkz. services/periodLock.ts). Kilit kayıtları yalnız bu uçlardan yönetilir.
//   GET    /api/v1/accounting/period-locks            (liste)
//   POST   /api/v1/accounting/period-locks            (kilitle)
//   DELETE /api/v1/accounting/period-locks/:period    (kilidi aç)
v1AccountingRouter.get('/period-locks', (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  res.json({ success: true, locks: listPeriodLocks(db, tenantId), today: new Date().toISOString().slice(0, 10) });
});

v1AccountingRouter.post('/period-locks', requireAccountingWrite, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  try {
    const created = await storage.runTransaction(draft => {
      const v = validatePeriodLockInput(req.body || {}, draft, tenantId);
      if (!v.ok || !v.normalized) throw new PeriodLockError(400, 'INVALID_PERIOD', v.message || 'Geçersiz dönem.');
      const now = new Date().toISOString();
      const lock: PeriodLock = {
        id: `plk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        tenantId, period: v.normalized.period, ...(v.normalized.note ? { note: v.normalized.note } : {}),
        lockedBy: user.fullName || user.username, lockedAt: now,
      };
      draft.accountingPeriodLocks = [...(draft.accountingPeriodLocks || []), lock];
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'UPDATE', module: 'ACCOUNTING', documentNo: lock.period, ipAddress: req.ip || '127.0.0.1',
        details: `Muhasebe dönemi kilitlendi: ${lock.period}${lock.note ? ` — ${lock.note}` : ''}` });
      return lock;
    });
    res.status(201).json({ success: true, lock: created, message: `${created.period} dönemi kilitlendi.` });
  } catch (err: any) {
    res.status(err instanceof PeriodLockError ? err.statusCode : 400).json({ success: false, code: err?.code, message: err?.message || 'Dönem kilitlenemedi.' });
  }
});

v1AccountingRouter.delete('/period-locks/:period', requireAccountingWrite, async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const period = Array.isArray(req.params.period) ? req.params.period[0] : String(req.params.period || '');
  if (!isRealPeriod(period)) return res.status(400).json({ success: false, message: 'Dönem YYYY-AA biçiminde olmalıdır.' });
  try {
    await storage.runTransaction(draft => {
      unlockClosedPeriodInDraft(draft, tenantId, period);
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'UPDATE', module: 'ACCOUNTING', documentNo: period, ipAddress: req.ip || '127.0.0.1',
        details: `Muhasebe dönemi kilidi açıldı: ${period}` });
    });
    res.json({ success: true, message: `${period} döneminin kilidi açıldı.` });
  } catch (err: any) {
    res.status(err instanceof PeriodLockError || err instanceof JournalSnapshotError ? err.statusCode : 400).json({ success: false, code: err?.code, message: err?.message || 'Kilit açılamadı.' });
  }
});
