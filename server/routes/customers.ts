import { Router } from 'express';
import { storage } from '../db/storage';
import { Customer } from '../db/schema';
import { customerCommunicationRouter } from './customerCommunication';
import { requireAuth, resolveTenant, requirePermission, PERMISSIONS } from '../middleware/authGuards';
import { rateLimit } from '../middleware/productionSecurity';
import { resolveCustomerTaxProfile } from '../services/customerTaxIdResolver';
import { DEFAULT_CUSTOMER_CITY, DEFAULT_CUSTOMER_TYPE, validateCustomerTaxId } from '../../src/utils/customerRegistration';
import { runFinancialWrite } from '../services/financialWrite';
import { parseCustomerVoucher, recordCustomerVoucher } from '../services/customerVoucher';

export const customersRouter = Router();

customersRouter.use(requireAuth);
customersRouter.use(resolveTenant);
customersRouter.use((req, res, next) => {
  if (!req.tenantId) return res.status(403).json({ success: false, code: 'TENANT_REQUIRED', message: 'İşlem için firma seçimi zorunludur.' });
  next();
});

// List all customers (Tenant Isolated)
customersRouter.use('/:customerId/communication', customerCommunicationRouter);

customersRouter.post('/tax-id-lookup', requirePermission(PERMISSIONS.CUSTOMERS_CREATE, PERMISSIONS.CUSTOMERS_UPDATE), rateLimit({
  name: 'customer-tax-id-lookup',
  windowMs: 60_000,
  max: 60,
  identifier: req => `${req.tenantId}:${req.user!.id}`,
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
  //   • başarılı sonuç ÖNBELLEKTEN döner (30 gün) → tekrar sorgu kontör yakmaz
  //   • `forceRefresh: true` yalnız kullanıcı AÇIKÇA isterse gönderilir ve
  //     o durumda yanıt `billing.estimatedCredits = 1` bildirir.
  const forceRefresh = req.body?.forceRefresh === true;
  const result = await resolveCustomerTaxProfile(taxId.value, { forceRefresh });
  return res.json({ success: true, ...result });
});

customersRouter.get('/', requirePermission(PERMISSIONS.CUSTOMERS_VIEW), (req, res) => {
  const { type, search } = req.query;
  const db = storage.getState();
  const tenantId = req.tenantId!;
  
  let list = db.customers.filter(c => c.tenantId === tenantId);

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
  const tenantId = req.tenantId!;
  const customer = db.customers.find(c => 
    c.id === req.params.id && c.tenantId === tenantId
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
  const customer = db.customers.find(c => c.id === req.params.id && c.tenantId === req.tenantId);
  if (!customer) {
    return res.status(404).json({ success: false, message: 'Cari kart bulunamadı.' });
  }

  const transactions = db.currentTransactions
    .filter(t => t.customerId === customer.id && (t.tenantId || t.companyId) === req.tenantId)
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

  let runningBalance = 0;
  const statementRows = transactions.map(t => {
    runningBalance += Number(t.debit || 0) - Number(t.credit || 0);
    return {
      ...t,
      runningBalance: Math.round(runningBalance * 100) / 100,
    };
  });

  res.json({
    success: true,
    customer,
    statement: recent === undefined ? statementRows : statementRows.slice(-Number(recent)).reverse(),
    summary: {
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
    const tenantId = req.tenantId!;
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
  const { title, contactName, taxNumber, taxOffice, phone, email, address, city, district, iban, type, riskLimit, maturityDays, notes, priceListId } = req.body;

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
        tenantId: req.tenantId!,
        code,
        title,
        contactName: contactName || '',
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
        riskLimit: Number(riskLimit) || 100000,
        maturityDays: Number(maturityDays) || 30,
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
  const fields = ['title', 'contactName', 'taxNumber', 'taxOffice', 'phone', 'email', 'address', 'city', 'district', 'iban', 'type', 'priceListId', 'riskLimit', 'maturityDays', 'notes', 'active'];
  const updateData = Object.fromEntries(fields.filter(key => Object.prototype.hasOwnProperty.call(req.body, key)).map(key => [key, req.body[key]]));
  if (!storage.getState().customers.some(c => c.id === id && c.tenantId === req.tenantId)) {
    return res.status(404).json({ success: false, message: 'Cari kart bulunamadı.' });
  }

  try {
    const updated = await storage.runTransaction(draft => {
      const customer = draft.customers.find(c => c.id === id && c.tenantId === req.tenantId);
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
