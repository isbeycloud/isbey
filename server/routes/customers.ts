import { customerCurrencyTotals, transactionCurrency } from '../services/customerCurrency';
import { Router } from 'express';
import { storage } from '../db/storage';
import { Customer } from '../db/schema';
import { customerCommunicationRouter } from './customerCommunication';
import { requireAuth, resolveTenant, requirePermission, PERMISSIONS } from '../middleware/authGuards';
import { resolveRequestTenantId } from '../security/policies';
import { rateLimit } from '../middleware/productionSecurity';
import { resolveCustomerTaxProfile } from '../services/customerTaxIdResolver';
import { onayBelirteciUret, onayBelirteciniDogrula } from '../services/taxLookupConsent';
import { persistentTaxProfileCache } from '../services/taxProfileCacheStore';
import { kilidiAl } from '../services/kilit/fileLock';
import path from 'node:path';
import { DEFAULT_CUSTOMER_CITY, DEFAULT_CUSTOMER_TYPE, validateCustomerTaxId, normalizeCustomerPriceBasis, normalizeCustomerCurrency, normalizeCustomerQuoteTemplate, normalizeCustomerContacts } from '../../src/utils/customerRegistration';
import { runFinancialWrite } from '../services/financialWrite';
import { parseCustomerVoucher, recordCustomerVoucher } from '../services/customerVoucher';
// 2026-12-22: Cari silme kuralı — hareket yoksa direkt sil, varsa devre dışı bırak.
import { applyCustomerDelete } from '../services/customerDelete';

export const customersRouter = Router();

customersRouter.use(requireAuth);
customersRouter.use(resolveTenant);
customersRouter.use((req, res, next) => {
  if (!resolveRequestTenantId(req)) return res.status(403).json({ success: false, code: 'TENANT_REQUIRED', message: 'İşlem için firma seçimi zorunludur.' });
  next();
});

// List all customers (Tenant Isolated)
customersRouter.use('/:customerId/communication', customerCommunicationRouter);

customersRouter.post('/tax-id-lookup', requirePermission(PERMISSIONS.CUSTOMERS_CREATE, PERMISSIONS.CUSTOMERS_UPDATE), rateLimit({
  name: 'customer-tax-id-lookup',
  windowMs: 60_000,
  max: 60,
  identifier: req => `${resolveRequestTenantId(req)}:${req.user!.id}`,
}), async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const taxId = validateCustomerTaxId(req.body?.taxNumber);
  if (taxId.error || !taxId.value) {
    return res.status(400).json({ success: false, message: taxId.error || 'VKN veya TCKN giriniz.' });
  }

  // 2026-12-03: Yanıt ÜNVAN + VERGİ DAİRESİ + ADRES + İL/İLÇE taşır.
  // GİB listesi yalnız ünvan verir; adres alanları Hızlı Bilişim'den gelir.
  // Dış servis hatası cari kaydını ENGELLEMEZ: 200 + `complete:false` döner,
  // kullanıcı eksik alanları elle tamamlar.
  //
  // 2026-12-05 — ÜCRET: mükellef sorgusu ÜCRETLİ (sağlayıcı: "Her Türmob
  // mükellef sorgusu için 1 adet kontör düşümü"). Bu yüzden:
  //   • başarılı sonuç ÖNBELLEKTEN döner (30 gün, KALICI) → tekrar sorgu kontör yakmaz
  //   • ÖNBELLEKTE kayıt YOKSA sunucu tarafı ONAY BELİRTECİ zorunludur
  //   • `forceRefresh: true` TEK BAŞINA onay SAYILMAZ — o da belirteç ister.
  const forceRefresh = req.body?.forceRefresh === true;
  const consentToken = typeof req.body?.consentToken === 'string' ? req.body.consentToken : undefined;

  // ── 1. ÖNBELLEK: kayıt varsa ÜCRET DOĞMAZ, onay İSTENMEZ ───────────────
  if (!forceRefresh) {
    const kayitli = persistentTaxProfileCache().get(taxId.value);
    if (kayitli) {
      const sonuc = await resolveCustomerTaxProfile(taxId.value, { forceRefresh: false });
      return res.json({ success: true, ...sonuc });
    }
  }

  // ── 2. ONAY ZORUNLU: doğrudan API çağrısı ücretli sorgu YAPAMAZ ────────
  const onay = onayBelirteciniDogrula(consentToken, {
    tenantId: resolveRequestTenantId(req)!,
    userId: req.user!.id,
    identifier: taxId.value,
  });
  if (onay.ok === false) {
    return res.status(402).json({
      success: false,
      code: onay.code,
      message: onay.message,
      billing: {
        required: true,
        tariffCredits: 1,
        note: 'Ücretli sorgu yapılmadı; sağlayıcı tarifesi 1 kontör.',
      },
    });
  }

  // ── 3. SÜREÇLER ARASI KİLİT: ayrı Node süreçleri mükerrer ücretli sorgu
  //       yapmasın. Kilit altında ÖNBELLEK YENİDEN okunur (başka süreç
  //       bu arada sorgulamış olabilir).
  const kilitDizini = path.join(path.dirname(persistentTaxProfileCache().file()), 'tax-profile-cache.json.lock');
  let kilit: Awaited<ReturnType<typeof kilidiAl>> | null = null;
  try {
    kilit = await kilidiAl(kilitDizini, { timeoutMs: 5000 });
  } catch {
    // Kilit alınamadıysa ücretli sorgu BAŞLATILMAZ (mükerrer ücret riski).
    return res.status(503).json({
      success: false,
      code: 'LOOKUP_BUSY',
      message: 'Mükellef sorgusu şu anda başka bir işlem tarafından yürütülüyor. Kısa süre sonra tekrar deneyin.',
    });
  }
  try {
    if (!forceRefresh) {
      const simdiKayit = persistentTaxProfileCache().get(taxId.value);
      if (simdiKayit) {
        // Başka süreç biz beklerken sorgulamış: ÜCRET İKİNCİ KEZ DOĞMAZ.
        const sonuc = await resolveCustomerTaxProfile(taxId.value, { forceRefresh: false });
        return res.json({
          success: true,
          ...sonuc,
          billing: {
            ...sonuc.billing,
            note: 'Kayıt başka bir işlem tarafından sorgulandı; ek ücretli çağrı YAPILMADI.',
          },
        });
      }
    }
    const result = await resolveCustomerTaxProfile(taxId.value, { forceRefresh });
    return res.json({ success: true, ...result });
  } finally {
    kilit.birak();
  }
});

/**
 * POST /tax-id-lookup/consent — ÜCRETLİ SORGU ONAYI.
 * Kullanıcı ücreti gördüğünü BEYAN eder; 5 dakika geçerli, tek kullanımlık,
 * VKN + kullanıcı + firma bağlı bir belirteç alır.
 */
customersRouter.post('/tax-id-lookup/consent', requirePermission(PERMISSIONS.CUSTOMERS_CREATE, PERMISSIONS.CUSTOMERS_UPDATE), rateLimit({
  name: 'customer-tax-id-consent',
  windowMs: 60_000,
  max: 60,
  identifier: req => `${resolveRequestTenantId(req)}:${req.user!.id}`,
}), (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const taxId = validateCustomerTaxId(req.body?.taxNumber);
  if (taxId.error || !taxId.value) {
    return res.status(400).json({ success: false, message: taxId.error || 'VKN veya TCKN giriniz.' });
  }
  // Önbellekte kayıt varsa onay GEREKSİZ — çağıran ücret ödemeyecek.
  if (persistentTaxProfileCache().get(taxId.value)) {
    return res.json({
      success: true,
      required: false,
      message: 'Bu numara önbellekte; ücret doğmayacak, onay gerekmez.',
    });
  }
  const { token, expiresAt } = onayBelirteciUret({
    tenantId: resolveRequestTenantId(req)!,
    userId: req.user!.id,
    identifier: taxId.value,
  });
  return res.json({
    success: true,
    required: true,
    consentToken: token,
    expiresAt,
    tariffCredits: 1,
    message: 'Onay alındı. Sorgu ücreti: sağlayıcı tarifesi 1 kontör.',
  });
});

customersRouter.get('/', requirePermission(PERMISSIONS.CUSTOMERS_VIEW), (req, res) => {
  const { type, search } = req.query;
  const db = storage.getState();
  const tenantId = resolveRequestTenantId(req);
  
  // 2026-12-22: Silinmiş (deletedAt) kartlar listede görünmez. Eski filtre
  // yalnız tenantId'ye bakıyordu; v1 silme ucu `deletedAt` yazdığı hâlde kart
  // bu ana listede kalmaya devam ediyordu ("cari silinmiyor" şikâyetinin bir nedeni).
  let list = db.customers.filter(c => c.tenantId === tenantId && !c.deletedAt);

  if (type && type !== 'ALL') {
    list = list.filter(c => c.type === type || c.type === 'BOTH');
  }

  if (search) {
    const q = String(search).toLowerCase();
    list = list.filter(c =>
      c.title.toLowerCase().includes(q) ||
      c.code.toLowerCase().includes(q) ||
      c.taxNumber?.includes(q) ||
      c.phone?.includes(q)
    );
  }

  res.json({ success: true, customers: list });
});

// Get single customer (Tenant Isolated & IDOR Protected)
customersRouter.get('/:id', requirePermission(PERMISSIONS.CUSTOMERS_VIEW), (req, res) => {
  const db = storage.getState();
  const tenantId = resolveRequestTenantId(req);
  const customer = db.customers.find(c => 
    c.id === req.params.id && c.tenantId === tenantId && !c.deletedAt
  );
  if (!customer) {
    return res.status(404).json({ success: false, message: 'Cari kart bulunamadı.' });
  }
  res.json({ success: true, customer });
});

// Get customer statement (Cari Ekstre)
customersRouter.get('/:id/statement', requirePermission(PERMISSIONS.CUSTOMERS_VIEW), (req, res) => {
  const recent = req.query.recent;
  if (recent !== undefined && (typeof recent !== 'string' || !/^(?:[1-9]|1[0-9]|20)$/.test(recent))) {
    return res.status(400).json({ success: false, message: 'Son hareket sayısı 1 ile 20 arasında olmalıdır.' });
  }
  const db = storage.getState();
  const customer = db.customers.find(c => c.id === req.params.id && c.tenantId === resolveRequestTenantId(req));
  if (!customer) {
    return res.status(404).json({ success: false, message: 'Cari kart bulunamadı.' });
  }

  const transactions = db.currentTransactions
    .filter(t => t.customerId === customer.id && (t.tenantId || t.companyId) === resolveRequestTenantId(req))
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  const runningBalances = new Map<string,number>();
  const statementRows = transactions.map(t => {
    const currency=transactionCurrency(db,customer,t);
    const runningBalance=(runningBalances.get(currency)||0)+Number(t.debit||0)-Number(t.credit||0);
    runningBalances.set(currency,runningBalance);
    return {
      ...t,
      currency,
      runningBalance: Math.round(runningBalance * 100) / 100,
    };
  });

  res.json({
    success: true,
    customer,
    statement: recent === undefined ? statementRows : statementRows.slice(-Number(recent)).reverse(),
    summary: {
      balancesByCurrency: customerCurrencyTotals(db,customer,transactions),
      totalDebit: customer.totalDebit,
      totalCredit: customer.totalCredit,
      currentBalance: customer.balance,
      riskLimit: customer.riskLimit,
      availableLimit: Math.max(0, (customer.riskLimit ?? 0) - customer.balance),
    },
  });
});

customersRouter.post('/vouchers', requirePermission(PERMISSIONS.CUSTOMERS_VIEW), requirePermission(PERMISSIONS.CUSTOMERS_UPDATE), async (req, res) => {
  try {
    const input = parseCustomerVoucher(req.body);
    const tenantId = resolveRequestTenantId(req);
    const user = req.user!;
    const transaction = await runFinancialWrite(req, 'customer-voucher', draft => {
      const row = recordCustomerVoucher(draft, tenantId, user.id, input);
      storage.addAuditLog({ tenantId, userId: user.id, username: user.username, action: 'CREATE', module: 'CUSTOMER',
        documentNo: row.documentNo, ipAddress: req.ip || '127.0.0.1',
        details: `${input.type} · ${input.side} · ${input.amount} · ${input.customerId}${input.counterpartId ? ` / ${input.counterpartId}` : ''}` });
      return row;
    });
    res.status(201).json({ success: true, transaction, message: `${transaction.documentNo} numaralı cari fiş kaydedildi.` });
  } catch (error: any) {
    res.status(error.statusCode || 503).json({ success: false, code: error.code,
      message: error.statusCode ? error.message : 'Cari fiş kaydı doğrulanamadı.' });
  }
});

// Create Customer
customersRouter.post('/', requirePermission(PERMISSIONS.CUSTOMERS_CREATE), async (req, res) => {
  const { title, contactName, taxNumber, taxOffice, phone, email, address, city, district, iban, type, riskLimit, maturityDays, notes, priceListId, withholdingRate, discount1, discount2, discount3, discount4, discount5, vatExempt } = req.body;

  // 2026-12-19: cari fiyat tipi + para birimi (ikisi de opsiyonel; geçersiz → 400).
  const priceBasis = normalizeCustomerPriceBasis(req.body.defaultPriceBasis);
  if (priceBasis.error) return res.status(400).json({ success: false, message: priceBasis.error });
  const customerCurrency = normalizeCustomerCurrency(req.body.currency);
  if (customerCurrency.error) return res.status(400).json({ success: false, message: customerCurrency.error });
  const quoteTemplate = normalizeCustomerQuoteTemplate(req.body.quoteTemplate);
  if (quoteTemplate.error) return res.status(400).json({ success: false, message: quoteTemplate.error });
  // 2026-12-30: Çoklu yetkili (eklemeli). Verildiyse ilk kişi contactName'i ezer.
  const contactsNorm = normalizeCustomerContacts(req.body.contacts);
  if (contactsNorm.error) return res.status(400).json({ success: false, message: contactsNorm.error });

  if (!title || !phone) {
    return res.status(400).json({ success: false, message: 'Ünvan ve Telefon alanları zorunludur.' });
  }

  const taxId = validateCustomerTaxId(taxNumber);
  if (taxId.error) {
    return res.status(400).json({ success: false, message: taxId.error });
  }

  try {
    const newCustomer = await storage.runTransaction(draft => {
      const nextNum = draft.customers.length + 1;
      const code = `CAR-${String(nextNum).padStart(3, '0')}`;

      const customer: Customer = {
        id: `cust-${Date.now()}`,
        tenantId: resolveRequestTenantId(req)!,
        code,
        title,
        contactName: contactsNorm.value?.[0]?.name || contactName || '',
        ...(contactsNorm.value ? { contacts: contactsNorm.value } : {}),
        taxNumber: taxId.value,
        taxOffice: taxOffice || '',
        phone,
        email: email || '',
        address: address || '',
        city: city || DEFAULT_CUSTOMER_CITY,
        district: district || '',
        iban: iban || '',
        type: type || DEFAULT_CUSTOMER_TYPE,
        // 2026-10-12: Carinin satış fiyat listesi. Boş/verilmemişse belge satırı
        // ürünün taban `salePrice`'ına düşer (mevcut davranış korunur).
        priceListId: priceListId || undefined,
        ...(priceBasis.value ? { defaultPriceBasis: priceBasis.value } : {}),
        ...(customerCurrency.value ? { currency: customerCurrency.value } : {}),
        ...(quoteTemplate.value ? { quoteTemplate: quoteTemplate.value } : {}),
        riskLimit: Number(riskLimit) || 100000,
        maturityDays: Number(maturityDays) || 30,
        // 2026-12-17: Çalışma koşulları — yalnız verilmişse yazılır (boşsa alan yok).
        ...(withholdingRate !== undefined ? { withholdingRate: Number(withholdingRate) } : {}),
        ...(discount1 !== undefined ? { discount1: Number(discount1) } : {}),
        ...(discount2 !== undefined ? { discount2: Number(discount2) } : {}),
        ...(discount3 !== undefined ? { discount3: Number(discount3) } : {}),
        ...(discount4 !== undefined ? { discount4: Number(discount4) } : {}),
        ...(discount5 !== undefined ? { discount5: Number(discount5) } : {}),
        ...(vatExempt !== undefined ? { vatExempt: Boolean(vatExempt) } : {}),
        notes: notes || '',
        balance: 0,
        totalDebit: 0,
        totalCredit: 0,
        active: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

      draft.customers.push(customer);
      return customer;
    });

    storage.addAuditLog({
      userId: req.user?.id || 'system',
      username: req.user?.username || 'system',
      action: 'CREATE',
      module: 'CUSTOMER',
      documentNo: newCustomer.code,
      ipAddress: req.ip || '127.0.0.1',
      details: `Yeni cari kart oluşturuldu: ${newCustomer.title} (${newCustomer.code})`,
    });

    res.json({ success: true, customer: newCustomer, message: 'Cari kart başarıyla kaydedildi.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

// Update Customer
customersRouter.put('/:id', requirePermission(PERMISSIONS.CUSTOMERS_UPDATE), async (req, res) => {
  const { id } = req.params;
  const fields = ['title', 'contactName', 'taxNumber', 'taxOffice', 'phone', 'email', 'address', 'city', 'district', 'iban', 'type', 'priceListId', 'currency', 'defaultPriceBasis', 'quoteTemplate', 'riskLimit', 'maturityDays', 'notes', 'active', 'withholdingRate', 'discount1', 'discount2', 'discount3', 'discount4', 'discount5', 'vatExempt', 'contacts'];
  const updateData = Object.fromEntries(fields.filter(key => Object.prototype.hasOwnProperty.call(req.body, key)).map(key => [key, req.body[key]]));
  // 2026-12-19: fiyat tipi + para birimi doğrulaması (boş = temizle, geçersiz → 400).
  if (Object.prototype.hasOwnProperty.call(req.body, 'defaultPriceBasis')) {
    const basis = normalizeCustomerPriceBasis(req.body.defaultPriceBasis);
    if (basis.error) return res.status(400).json({ success: false, message: basis.error });
    updateData.defaultPriceBasis = basis.value;
  }
  if (Object.prototype.hasOwnProperty.call(req.body, 'currency')) {
    const cur = normalizeCustomerCurrency(req.body.currency);
    if (cur.error) return res.status(400).json({ success: false, message: cur.error });
    updateData.currency = cur.value;
  }
  if (Object.prototype.hasOwnProperty.call(req.body, 'quoteTemplate')) {
    const qt = normalizeCustomerQuoteTemplate(req.body.quoteTemplate);
    if (qt.error) return res.status(400).json({ success: false, message: qt.error });
    updateData.quoteTemplate = qt.value;
  }
  // 2026-12-30: Çoklu yetkili. Verildiyse doğrula + ilk kişiyi contactName'e senkronla.
  if (Object.prototype.hasOwnProperty.call(req.body, 'contacts')) {
    const cn = normalizeCustomerContacts(req.body.contacts);
    if (cn.error) return res.status(400).json({ success: false, message: cn.error });
    updateData.contacts = cn.value;
    if (cn.value?.[0]) updateData.contactName = cn.value[0].name;
  }
  if (!storage.getState().customers.some(c => c.id === id && c.tenantId === resolveRequestTenantId(req))) {
    return res.status(404).json({ success: false, message: 'Cari kart bulunamadı.' });
  }

  try {
    const updated = await storage.runTransaction(draft => {
      const customer = draft.customers.find(c => c.id === id && c.tenantId === resolveRequestTenantId(req));
      if (!customer) {
        throw new Error('Cari kart bulunamadı.');
      }

      if (updateData.taxNumber !== undefined && updateData.taxNumber !== customer.taxNumber) {
        const taxId = validateCustomerTaxId(updateData.taxNumber);
        if (taxId.error) throw new Error(taxId.error);
        updateData.taxNumber = taxId.value;
      }

      Object.assign(customer, {
        ...updateData,
        updatedAt: new Date().toISOString(),
      });

      return customer;
    });

    storage.addAuditLog({
      userId: req.user?.id || 'system',
      username: req.user?.username || 'system',
      action: 'UPDATE',
      module: 'CUSTOMER',
      documentNo: updated.code,
      ipAddress: req.ip || '127.0.0.1',
      details: `Cari kart güncellendi: ${updated.title}`,
    });

    res.json({ success: true, customer: updated, message: 'Cari kart güncellendi.' });
  } catch (err: any) {
    res.status(400).json({ success: false, message: err.message });
  }
});

/**
 * DELETE /api/customers/:id
 * 2026-12-22 — Kullanıcı kuralı:
 *   "cari hesap işlem yoksa direkt silinsin, işlem varsa devre dışı bırak"
 * Karar `applyCustomerDelete` servisindedir; v1 ucu ile AYNI kural.
 */
customersRouter.delete('/:id', requirePermission(PERMISSIONS.CUSTOMERS_DELETE), async (req, res) => {
  const tenantId = resolveRequestTenantId(req);
  const user = req.user!;
  try {
    const sonuc = await storage.runTransaction(draft => {
      const customer = (draft.customers || []).find(
        c => c.id === req.params.id && (c.tenantId === tenantId || (tenantId === 'tnt-isbey' && !c.tenantId)) && !c.deletedAt
      );
      if (!customer) throw Object.assign(new Error('Cari kart bulunamadı.'), { statusCode: 404 });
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
    res.status(err?.statusCode || 400).json({ success: false, message: err.message || 'Cari kart silinemedi.' });
  }
});
