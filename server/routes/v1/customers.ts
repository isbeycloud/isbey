import { Router, Request, Response } from 'express';
import { storage } from '../../db/storage';
import { PERMISSIONS, requireAuth, requirePermission, resolveTenant } from '../../middleware/authGuards';
import { resolveRequestTenantId } from '../../security/policies';
import { Customer, AccountTransaction } from '../../db/schema';
import { FinancialTransactionService } from '../../services/financialTransactionService';
import { DEFAULT_CUSTOMER_CITY, DEFAULT_CUSTOMER_TYPE, validateCustomerTaxId, normalizeCustomerPriceBasis, normalizeCustomerCurrency, normalizeCustomerQuoteTemplate, normalizeCustomerContacts } from '../../../src/utils/customerRegistration';
import { parseClosureInput, openItems, planBalanceClosure, recordBalanceClosure, cancelBalanceClosure, listBalanceClosures, closureLines, BalanceClosureError } from '../../services/balanceClosing';
import { applyCustomerDelete } from '../../services/customerDelete';

const sortTurkish = new Intl.Collator('tr').compare;

export const v1CustomersRouter = Router();

v1CustomersRouter.use(requireAuth, resolveTenant);

/**
 * GET /api/v1/customers
 * Sayfalanmış, filtrelenmiş ve sıralanmış cari listesi
 */
v1CustomersRouter.get('/', requirePermission(PERMISSIONS.CUSTOMERS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const {
    page = '1',
    limit = '25',
    search = '',
    type,
    status,
    balanceType,
    sort = 'title',
    order = 'asc',
  } = req.query as Record<string, string>;

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.max(1, Math.min(100, parseInt(limit, 10) || 25));

  const db = storage.getState();
  let list = (db.customers || []).filter(
    c => (c.tenantId === tenantId || (tenantId === 'tnt-isbey' && !c.tenantId)) && !c.deletedAt
  );

  // Arama (Kod, Ünvan, Vergi No, Telefon, Yetkili)
  if (search.trim()) {
    const q = search.trim().toLowerCase();
    list = list.filter(
      c =>
        c.title?.toLowerCase().includes(q) ||
        c.code?.toLowerCase().includes(q) ||
        c.taxNumber?.includes(q) ||
        c.nationalId?.includes(q) ||
        c.phone?.includes(q) ||
        c.contactName?.toLowerCase().includes(q) ||
        c.city?.toLowerCase().includes(q)
    );
  }

  // Cari Tipi Filtresi (CUSTOMER, SUPPLIER, BOTH)
  if (type && type !== 'ALL') {
    list = list.filter(c => c.type === type || c.type === 'BOTH');
  }

  // Durum Filtresi (ACTIVE, PASSIVE)
  if (status && status !== 'ALL') {
    const isActive = status === 'ACTIVE';
    list = list.filter(c => (c.active !== undefined ? c.active === isActive : true));
  }

  // Bakiye Filtresi (DEBTOR / BORÇLU, CREDITOR / ALACAKLI, ZERO / SIFIR)
  if (balanceType === 'DEBTOR') {
    list = list.filter(c => (c.balance || 0) > 0);
  } else if (balanceType === 'CREDITOR') {
    list = list.filter(c => (c.balance || 0) < 0);
  } else if (balanceType === 'ZERO') {
    list = list.filter(c => (c.balance || 0) === 0);
  }

  // Sıralama
  list.sort((a: any, b: any) => {
    const valA = a[sort] ?? '';
    const valB = b[sort] ?? '';
    if (typeof valA === 'number' && typeof valB === 'number') {
      return order === 'desc' ? valB - valA : valA - valB;
    }
    return order === 'desc'
      ? sortTurkish(String(valB), String(valA))
      : sortTurkish(String(valA), String(valB));
  });

  const total = list.length;
  const startIndex = (pageNum - 1) * limitNum;
  const paginated = list.slice(startIndex, startIndex + limitNum);

  // Genel İstatistik Özeti
  const summary = {
    totalCustomers: list.length,
    totalDebtorCount: list.filter(c => (c.balance || 0) > 0).length,
    totalCreditorCount: list.filter(c => (c.balance || 0) < 0).length,
    totalReceivables: list.reduce((sum, c) => sum + Math.max(0, c.balance || 0), 0),
    totalPayables: list.reduce((sum, c) => sum + Math.abs(Math.min(0, c.balance || 0)), 0),
  };

  res.json({
    success: true,
    data: paginated,
    pagination: {
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum),
    },
    summary,
  });
});

/**
 * POST /api/v1/customers
 * Otomatik kod üretimi ve açılış fişi destekli yeni cari kaydı
 */
v1CustomersRouter.post('/', requirePermission(PERMISSIONS.CUSTOMERS_CREATE), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const db = storage.getState();

  const {
    code,
    type = DEFAULT_CUSTOMER_TYPE,
    title,
    firstName,
    lastName,
    contactName,
    taxNumber,
    nationalId,
    taxOffice,
    phone,
    mobilePhone,
    email,
    website,
    address,
    city,
    district,
    postalCode,
    country = 'Türkiye',
    iban,
    currency = 'TRY',
    creditLimit = 0,
    riskLimit = 0,
    maturityDays = 0,
    withholdingRate,
    discount1,
    discount2,
    discount3,
    discount4,
    discount5,
    vatExempt,
    openingDebit = 0,
    openingCredit = 0,
    notes,
  } = req.body;

  if (!title && (!firstName || !lastName)) {
    return res.status(400).json({ success: false, message: 'Cari ünvanı veya Ad/Soyad zorunludur.' });
  }

  // 2026-12-19: cari fiyat tipi (varsayılan fiyat kaynağı) — opsiyonel, geçersiz → 400.
  const priceBasis = normalizeCustomerPriceBasis(req.body.defaultPriceBasis);
  if (priceBasis.error) {
    return res.status(400).json({ success: false, message: priceBasis.error });
  }
  const customerCurrency = normalizeCustomerCurrency(currency);
  // Para birimi verilmediyse eski varsayılan 'TRY' korunur (v1 sözleşmesi).
  if (customerCurrency.error) {
    return res.status(400).json({ success: false, message: customerCurrency.error });
  }
  const quoteTemplate = normalizeCustomerQuoteTemplate(req.body.quoteTemplate);
  if (quoteTemplate.error) return res.status(400).json({ success: false, message: quoteTemplate.error });
  // 2026-12-30: Çoklu yetkili (eklemeli). Verildiyse ilk kişi contactName'i ezer.
  const contactsNorm = normalizeCustomerContacts(req.body.contacts);
  if (contactsNorm.error) return res.status(400).json({ success: false, message: contactsNorm.error });

  const taxId = validateCustomerTaxId(taxNumber);
  const identity = validateCustomerTaxId(nationalId, true);
  const taxIdError = taxId.error || identity.error;
  if (taxIdError) {
    return res.status(400).json({ success: false, message: taxIdError });
  }

  const finalTitle = (title || `${firstName} ${lastName}`).trim();

  // Otomatik Kod Üretimi (Eğer gönderilmediyse)
  let finalCode = code?.trim();
  if (!finalCode) {
    const count = (db.customers || []).filter(c => !c.tenantId || c.tenantId === tenantId).length + 1;
    const prefix = type === 'SUPPLIER' ? '320' : '120';
    finalCode = `${prefix}.${String(count).padStart(5, '0')}`;
  }

  // Unique Kod Denetimi (Tenant Bazlı)
  const existing = (db.customers || []).find(
    c => c.code === finalCode && (!c.tenantId || c.tenantId === tenantId) && !c.deletedAt
  );
  if (existing) {
    return res.status(400).json({ success: false, message: `'${finalCode}' cari kodu zaten kullanımda.` });
  }

  const now = new Date().toISOString();
  const customerId = `cust-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const initialBalance = (openingDebit || 0) - (openingCredit || 0);

  const newCustomer: Customer = {
    id: customerId,
    tenantId,
    code: finalCode,
    type,
    title: finalTitle,
    firstName,
    lastName,
    contactName: contactsNorm.value?.[0]?.name || contactName || `${firstName || ''} ${lastName || ''}`.trim() || undefined,
    ...(contactsNorm.value ? { contacts: contactsNorm.value } : {}),
    taxNumber: taxNumber == null ? undefined : taxId.value,
    nationalId: nationalId == null ? undefined : identity.value,
    taxOffice,
    phone: phone || '',
    mobilePhone,
    email,
    website,
    address,
    city: city || DEFAULT_CUSTOMER_CITY,
    district,
    postalCode,
    country,
    iban,
    currency: customerCurrency.value || 'TRY',
    ...(priceBasis.value ? { defaultPriceBasis: priceBasis.value } : {}),
    ...(quoteTemplate.value ? { quoteTemplate: quoteTemplate.value } : {}),
    creditLimit,
    riskLimit,
    maturityDays,
    ...(withholdingRate !== undefined ? { withholdingRate: Number(withholdingRate) } : {}),
    ...(discount1 !== undefined ? { discount1: Number(discount1) } : {}),
    ...(discount2 !== undefined ? { discount2: Number(discount2) } : {}),
    ...(discount3 !== undefined ? { discount3: Number(discount3) } : {}),
    ...(discount4 !== undefined ? { discount4: Number(discount4) } : {}),
    ...(discount5 !== undefined ? { discount5: Number(discount5) } : {}),
    ...(vatExempt !== undefined ? { vatExempt: Boolean(vatExempt) } : {}),
    openingDebit,
    openingCredit,
    notes,
    balance: initialBalance,
    totalDebit: openingDebit || 0,
    totalCredit: openingCredit || 0,
    status: 'ACTIVE',
    active: true,
    createdBy: user.fullName || user.username,
    createdAt: now,
    updatedAt: now,
  };

  if (!db.customers) db.customers = [];
  db.customers.push(newCustomer);

  // Açılış Borç/Alacak Hareketi varsa kaydet
  if (openingDebit > 0 || openingCredit > 0) {
    const openTx: AccountTransaction = {
      id: `actx-open-${Date.now()}`,
      tenantId,
      customerId,
      customerCode: finalCode,
      customerTitle: finalTitle,
      transactionType: 'OPENING',
      documentType: 'OPENING',
      documentNo: `DEVIR-${finalCode}`,
      date: now.slice(0, 10),
      description: 'Açılış Bakiyesi Devri',
      debit: openingDebit || 0,
      credit: openingCredit || 0,
      currency,
      createdBy: user.fullName || user.username,
      createdAt: now,
    };
    if (!db.accountTransactions) db.accountTransactions = [];
    db.accountTransactions.push(openTx);
  }

  storage.addAuditLog({
    userId: user.id,
    username: user.fullName || user.username,
    companyId: tenantId,
    action: 'CUSTOMER_CREATED',
    module: 'CUSTOMERS',
    documentNo: finalCode,
    ipAddress: req.ip || '127.0.0.1',
    details: `'${finalTitle}' (${finalCode}) carisi oluşturuldu.`,
  });

  storage.save();
  res.status(201).json({ success: true, customer: newCustomer });
});

// ─── CARİ BAKİYE KAPAMA (2026-12-17 — Logo Cloud uyarlaması) ───────────────
// Borç/alacak hareketlerini eşleştiren KAPAMA BELGESİ üretir. Cari hareket
// tutarları ve cari bakiyesi DEĞİŞMEZ; kalan açık tutar bu belgelerden türetilir.
v1CustomersRouter.get('/balance-closures', requirePermission(PERMISSIONS.CUSTOMERS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const { customerId, status } = req.query as Record<string, string>;
  if (status !== undefined && status !== '' && status !== 'ACTIVE' && status !== 'CANCELLED' && status !== 'ALL') {
    return res.status(400).json({ success: false, message: 'status ACTIVE, CANCELLED veya ALL olmalıdır.' });
  }
  const db = storage.getState();
  const closures = listBalanceClosures(db, tenantId, { customerId: customerId || undefined, status: (status || 'ALL') as 'ACTIVE' | 'CANCELLED' | 'ALL' });
  if (customerId) {
    const cust = (db.customers || []).find(c => c.id === customerId && (!c.tenantId || c.tenantId === tenantId) && !c.deletedAt);
    if (!cust) return res.status(404).json({ success: false, message: 'Cari hesap bulunamadı.' });
  }
  res.json({ success: true, closures: closures.map(c => ({ ...c, lines: closureLines(db, tenantId, c) })) });
});

v1CustomersRouter.get('/balance-closures/:closureId', requirePermission(PERMISSIONS.CUSTOMERS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const id = Array.isArray(req.params.closureId) ? req.params.closureId[0] : String(req.params.closureId);
  const db = storage.getState();
  const closure = (db.balanceClosures || []).find(c => c.id === id && c.tenantId === tenantId);
  if (!closure) return res.status(404).json({ success: false, message: 'Kapama belgesi bulunamadı.' });
  res.json({ success: true, closure, lines: closureLines(db, tenantId, closure) });
});

v1CustomersRouter.get('/:id/open-items', requirePermission(PERMISSIONS.CUSTOMERS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const id = Array.isArray(req.params.id) ? req.params.id[0] : String(req.params.id);
  try {
    res.json({ success: true, ...openItems(storage.getState(), tenantId, id) });
  } catch (err: any) {
    res.status(err instanceof BalanceClosureError ? err.statusCode : 400).json({ success: false, message: err?.message || 'Açık kalemler hesaplanamadı.' });
  }
});

v1CustomersRouter.post('/balance-closures/plan', requirePermission(PERMISSIONS.CUSTOMERS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  try {
    const input = parseClosureInput(req.body, new Date().toISOString().slice(0, 10));
    const plan = planBalanceClosure(storage.getState(), tenantId, input);
    res.json({ success: true, plan });
  } catch (err: any) {
    res.status(err instanceof BalanceClosureError ? err.statusCode : 400).json({ success: false, message: err?.message || 'Kapama planı hazırlanamadı.' });
  }
});

v1CustomersRouter.post('/balance-closures', requirePermission(PERMISSIONS.CUSTOMERS_VIEW), requirePermission(PERMISSIONS.CUSTOMERS_UPDATE), async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  let input;
  try { input = parseClosureInput(req.body, new Date().toISOString().slice(0, 10)); }
  catch (err: any) { return res.status(err?.statusCode || 400).json({ success: false, message: err?.message || 'Geçersiz kapama girdisi.' }); }
  try {
    const created = await storage.runTransaction(draft => {
      const closure = recordBalanceClosure(draft, tenantId, user.id, input, d => storage.nextSequenceInTransaction(d, 'BALANCE_CLOSURE'));
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'CREATE', module: 'CUSTOMER', documentNo: closure.documentNo, ipAddress: req.ip || '127.0.0.1',
        details: `Cari bakiye kapama: ${closure.customerTitle} · ${closure.totalAmount} ${closure.currency} · ${closure.allocations.length} eşleştirme` });
      return closure;
    });
    res.status(201).json({ success: true, closure: created, message: `${created.documentNo} numaralı bakiye kapama belgesi oluşturuldu.` });
  } catch (err: any) {
    res.status(err instanceof BalanceClosureError ? err.statusCode : 400).json({ success: false, message: err?.message || 'Kapama belgesi kaydedilemedi.' });
  }
});

v1CustomersRouter.delete('/balance-closures/:closureId', requirePermission(PERMISSIONS.CUSTOMERS_VIEW), requirePermission(PERMISSIONS.CUSTOMERS_UPDATE), async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const id = Array.isArray(req.params.closureId) ? req.params.closureId[0] : String(req.params.closureId);
  try {
    const cancelled = await storage.runTransaction(draft => {
      const row = cancelBalanceClosure(draft, tenantId, id, typeof req.body?.reason === 'string' ? req.body.reason : undefined, user.id);
      storage.addAuditLog({ userId: user.id, username: user.fullName || user.username, companyId: tenantId,
        action: 'CANCEL', module: 'CUSTOMER', documentNo: row.documentNo, ipAddress: req.ip || '127.0.0.1',
        details: `Cari bakiye kapama iptal edildi: ${row.customerTitle}${row.cancelReason ? ` — ${row.cancelReason}` : ''}` });
      return row;
    });
    res.json({ success: true, closure: cancelled, message: 'Kapama belgesi iptal edildi.' });
  } catch (err: any) {
    res.status(err instanceof BalanceClosureError ? err.statusCode : 400).json({ success: false, message: err?.message || 'Kapama belgesi iptal edilemedi.' });
  }
});

/**
 * GET /api/v1/customers/:id
 * Cari detay kartı
 */
v1CustomersRouter.get('/:id', requirePermission(PERMISSIONS.CUSTOMERS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const db = storage.getState();
  const customer = (db.customers || []).find(
    c => c.id === req.params.id && (c.tenantId === tenantId || (tenantId === 'tnt-isbey' && !c.tenantId)) && !c.deletedAt
  );

  if (!customer) {
    return res.status(404).json({ success: false, message: 'Cari hesap bulunamadı.' });
  }

  res.json({ success: true, customer });
});

/**
 * PUT /api/v1/customers/:id
 * Cari güncelleme
 */
v1CustomersRouter.put('/:id', requirePermission(PERMISSIONS.CUSTOMERS_UPDATE), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  const db = storage.getState();
  const customer = (db.customers || []).find(
    c => c.id === req.params.id && (c.tenantId === tenantId || (tenantId === 'tnt-isbey' && !c.tenantId)) && !c.deletedAt
  );

  if (!customer) {
    return res.status(404).json({ success: false, message: 'Cari hesap bulunamadı.' });
  }

  const updates = req.body;
  delete updates.id;
  delete updates.tenantId;
  delete updates.balance;
  delete updates.totalDebit;
  delete updates.totalCredit;

  // 2026-12-19: fiyat tipi + para birimi doğrulaması (boş = temizle, geçersiz → 400).
  if (Object.prototype.hasOwnProperty.call(updates, 'defaultPriceBasis')) {
    const basis = normalizeCustomerPriceBasis(updates.defaultPriceBasis);
    if (basis.error) return res.status(400).json({ success: false, message: basis.error });
    updates.defaultPriceBasis = basis.value;
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'currency')) {
    const cur = normalizeCustomerCurrency(updates.currency);
    if (cur.error) return res.status(400).json({ success: false, message: cur.error });
    updates.currency = cur.value;
  }
  if (Object.prototype.hasOwnProperty.call(updates, 'quoteTemplate')) {
    const qt = normalizeCustomerQuoteTemplate(updates.quoteTemplate);
    if (qt.error) return res.status(400).json({ success: false, message: qt.error });
    updates.quoteTemplate = qt.value;
  }
  // 2026-12-30: Çoklu yetkili — v1 PUT gövdeyi doğrudan yayıyordu; contacts doğrulanmadan yazılıyordu, artık ortak doğrulayıcıdan geçer ve ilk kişi contactName'e senkronlanır.
  if (Object.prototype.hasOwnProperty.call(updates, 'contacts')) {
    const cn = normalizeCustomerContacts(updates.contacts);
    if (cn.error) return res.status(400).json({ success: false, message: cn.error });
    updates.contacts = cn.value;
    if (cn.value?.[0]) updates.contactName = cn.value[0].name;
  }

  for (const field of ['taxNumber', 'nationalId'] as const) {
    if (updates[field] === undefined || updates[field] === customer[field]) continue;
    const taxId = validateCustomerTaxId(updates[field], field === 'nationalId');
    if (taxId.error) {
      return res.status(400).json({ success: false, message: taxId.error });
    }
    updates[field] = taxId.value;
  }

  Object.assign(customer, updates, { updatedAt: new Date().toISOString() });

  storage.addAuditLog({
    userId: user.id,
    username: user.fullName || user.username,
    companyId: tenantId,
    action: 'CUSTOMER_UPDATED',
    module: 'CUSTOMERS',
    documentNo: customer.code,
    ipAddress: req.ip || '127.0.0.1',
    details: `'${customer.title}' carisi güncellendi.`,
  });

  storage.save();
  res.json({ success: true, customer });
});

/**
 * DELETE /api/v1/customers/:id
 * Soft delete (deletedAt)
 */
v1CustomersRouter.delete('/:id', requirePermission(PERMISSIONS.CUSTOMERS_DELETE), async (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  // 2026-12-22: Kural — hareket yoksa direkt sil, hareket varsa devre dışı bırak.
  // Karar TEK yerden `applyCustomerDelete` ile verilir (legacy uç da aynı servisi
  // kullanır). Transaction içinde çalışır ki hareket sayımı ile yazma atomik olsun.
  try {
    const sonuc = await storage.runTransaction(draft => {
      const customer = (draft.customers || []).find(
        c => c.id === req.params.id && (c.tenantId === tenantId || (tenantId === 'tnt-isbey' && !c.tenantId)) && !c.deletedAt
      );
      if (!customer) throw Object.assign(new Error('Cari hesap bulunamadı.'), { statusCode: 404 });
      return applyCustomerDelete(draft, customer, tenantId, user.fullName || user.username);
    });

    storage.addAuditLog({
      userId: user.id,
      username: user.fullName || user.username,
      companyId: tenantId,
      action: sonuc.mode === 'DELETED' ? 'CUSTOMER_DELETED' : 'CUSTOMER_DEACTIVATED',
      module: 'CUSTOMERS',
      documentNo: sonuc.customer.code,
      ipAddress: req.ip || '127.0.0.1',
      details: sonuc.message,
    });

    res.json({ success: true, mode: sonuc.mode, movementCount: sonuc.movementCount, customer: sonuc.customer, message: sonuc.message });
  } catch (err: any) {
    res.status(err?.statusCode || 400).json({ success: false, message: err.message || 'Cari hesap silinemedi.' });
  }
});

/**
 * GET /api/v1/customers/:id/statement
 * Yürüyen bakiyeli cari hesap ekstresi
 */
v1CustomersRouter.get('/:id/statement', requirePermission(PERMISSIONS.CUSTOMERS_VIEW), (req: Request, res: Response) => {
  const tenantId = resolveRequestTenantId(req);
  const { startDate, endDate } = req.query as { startDate?: string; endDate?: string };

  try {
    const statement = FinancialTransactionService.getCustomerStatement(
      String(req.params.id),
      tenantId,
      startDate,
      endDate
    );
    res.json({ success: true, data: statement });
  } catch (err: any) {
    res.status(404).json({ success: false, message: err.message });
  }
});
