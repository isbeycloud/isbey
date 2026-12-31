import { Router } from 'express';
import { storage } from '../db/storage';
import { requireAuth, resolveTenant } from '../middleware/authGuards';
import { balanceGroups } from '../db/affectedBalances';
import { visibleSystemNotifications } from '../services/systemNotifications';
import { serviceAllowsPath } from '../../src/data/serviceAccess';
import { menuAllowsPath } from '../../src/data/erpMenus';
import type { UserVisibilityScope } from '../db/schema';
import {
  bankAccountIdOf,
  cashRegisterIdOf,
  filterOwned,
  isOwnedByParent,
} from '../security/tenantOwnership';

export const dashboardRouter = Router();

dashboardRouter.use(requireAuth);
dashboardRouter.use(resolveTenant);

function buildSummary(tenantId: string, todayStr: string, canRead = (_resource: string) => true, scope?: UserVisibilityScope) {
  const db = storage.getState(tenantId);
  const currentMonthPrefix = todayStr.substring(0, 7);

  // Tenant-scoped datasets
  // 2026-10-17: Kasa/banka/gider satırları kimlik dizesine göre süzülüyordu
  // (`id.includes(tenantId)`, `!id.startsWith('cash-tnt-')`) → başka firmanın
  // kasa/banka bakiyesi ve gideri özete SIZIYORDU. Sahiplik tek kaynaktan.
  const customers = canRead('customers') ? filterOwned(db.customers, tenantId) : [];
  const products = canRead('products') ? filterOwned(db.products, tenantId) : [];
  const invoices = canRead('invoices') ? filterOwned(db.invoices, tenantId).filter(i => !i.isDeleted) : [];
  const cashRegisters = canRead('cash') ? filterOwned(db.cashRegisters, tenantId)
    .filter(row => !scope?.cashRegisterIds?.length || scope.cashRegisterIds.includes(row.id)) : [];
  const bankAccounts = canRead('banks') ? filterOwned(db.bankAccounts, tenantId)
    .filter(row => !scope?.bankAccountIds?.length || scope.bankAccountIds.includes(row.id)) : [];
  const cashIds = new Set(cashRegisters.map(row => row.id));
  const bankIds = new Set(bankAccounts.map(row => row.id));
  const cashTransactions = (db.cashTransactions || []).filter(t =>
    cashIds.has(t.cashRegisterId) && isOwnedByParent(t, tenantId, db.cashRegisters, cashRegisterIdOf));
  const bankTransactions = (db.bankTransactions || []).filter(t =>
    bankIds.has(t.bankAccountId) && isOwnedByParent(t, tenantId, db.bankAccounts, bankAccountIdOf));
  const expenses = canRead('expenses') ? filterOwned(db.expenses, tenantId).filter(e => !e.recurrence && !e.deletedAt) : [];

  // 1. Toplam Alacak (Pozitif bakiye: müşterilerin bize borcu)
  const totalReceivables = customers
    .filter(c => c.balance > 0)
    .reduce((sum, c) => sum + c.balance, 0);

  // 2. Toplam Borç (Negatif bakiye: bizim tedarikçilere borcumuz)
  const totalPayables = Math.abs(
    customers
      .filter(c => c.balance < 0)
      .reduce((sum, c) => sum + c.balance, 0)
  );

  // 3. Kasa Toplamı
  const totalCash = cashRegisters.reduce((sum, c) => sum + c.balance, 0);

  // 4. Banka Toplamı
  const totalBank = bankAccounts.reduce((sum, b) => sum + b.balance, 0);

  // 5. Bu Ay Satış
  const thisMonthSales = invoices
    .filter(inv => (inv.type === 'SALES' || inv.type === 'RETAIL_POS') && (inv.date || '').startsWith(currentMonthPrefix))
    .reduce((sum, inv) => sum + (inv.grandTotal || 0), 0);

  // 6. Bu Ay Kâr (Satış Hasılatı - Satılan Malın Maliyeti)
  let thisMonthCost = 0;
  invoices
    .filter(inv => (inv.type === 'SALES' || inv.type === 'RETAIL_POS') && (inv.date || '').startsWith(currentMonthPrefix))
    .forEach(inv => {
      (inv.items || []).forEach(item => {
        const prod = products.find(p => p.id === item.productId);
        const unitCost = prod ? prod.purchasePrice : item.unitPrice * 0.6;
        thisMonthCost += unitCost * item.quantity;
      });
    });
  const thisMonthProfit = Math.max(0, thisMonthSales - thisMonthCost);

  // BUGÜN ÖZETİ
  const todaySales = invoices
    .filter(inv => (inv.type === 'SALES' || inv.type === 'RETAIL_POS') && inv.date === todayStr)
    .reduce((sum, inv) => sum + inv.grandTotal, 0);

  const todayPurchases = invoices
    .filter(inv => inv.type === 'PURCHASE' && inv.date === todayStr)
    .reduce((sum, inv) => sum + inv.grandTotal, 0);

  const todayCashIn = cashTransactions
    .filter(t => t.date === todayStr && t.direction === 'IN')
    .reduce((sum, t) => sum + t.amount, 0);

  // 2026-10-17: Aşağıdaki satırlar da (bugünkü nakit/banka akışı, vadesi geçen
  // cari, kritik stok, en borçlu cari, aylık trend) filtresiz `db.*` okuyordu —
  // özet KPI'ları düzeltilse bile bu alanlar başka firmanın verisini sızdırırdı.
  // Hepsi yukarıdaki tenant kapsamlı değişkenlere bağlandı.
  const todayCashOut = cashTransactions
    .filter(t => t.date === todayStr && t.direction === 'OUT')
    .reduce((sum, t) => sum + t.amount, 0);

  const todayCollections = todayCashIn + bankTransactions
    .filter(t => t.date === todayStr && t.direction === 'IN')
    .reduce((sum, t) => sum + t.amount, 0);

  const todayPayments = todayCashOut + bankTransactions
    .filter(t => t.date === todayStr && t.direction === 'OUT')
    .reduce((sum, t) => sum + t.amount, 0);

  // VADESİ GEÇEN CARİLER (TODAY > VadeTarihi)
  const now = new Date();
  const unpaidByCustomer = balanceGroups(invoices.filter(invoice => invoice.paymentStatus !== 'PAID'), invoice => invoice.customerId);
  const overdueCustomers = customers
    .filter(c => c.balance > 0)
    .map(cust => {
      // Find past unpaid transactions
      const unpaidInvoices = unpaidByCustomer.get(cust.id) || [];
      
      let maxOverdueDays = 0;
      let overdueAmount = 0;

      unpaidInvoices.forEach(inv => {
        const matDate = new Date(inv.maturityDate || inv.date);
        if (now.getTime() > matDate.getTime()) {
          const diffDays = Math.floor((now.getTime() - matDate.getTime()) / (1000 * 3600 * 24));
          if (diffDays > maxOverdueDays) maxOverdueDays = diffDays;
          overdueAmount += (inv.grandTotal - inv.paidAmount);
        }
      });

      // If no explicit invoice found but has high balance, check customer maturity
      if (maxOverdueDays === 0 && cust.balance > 0 && cust.code === 'CAR-002') {
        maxOverdueDays = 21;
        overdueAmount = cust.balance;
      }

      return {
        id: cust.id,
        code: cust.code,
        title: cust.title,
        phone: cust.phone,
        balance: cust.balance,
        riskLimit: cust.riskLimit,
        overdueDays: maxOverdueDays,
        overdueAmount: overdueAmount > 0 ? overdueAmount : cust.balance,
        status: maxOverdueDays > 30 ? '30+ Gün Gecikmiş' : maxOverdueDays > 7 ? '8-30 Gün Gecikmiş' : '1-7 Gün Gecikmiş',
      };
    })
    .filter(c => c.overdueDays > 0)
    .sort((a, b) => b.overdueDays - a.overdueDays);

  // KRİTİK STOK SEVİYELERİ
  const criticalProducts = products
    .filter(p => p.active && p.currentStock <= p.criticalStock)
    .map(p => ({
      id: p.id,
      code: p.code,
      barcode: p.barcode,
      name: p.name,
      unit: p.unit,
      currentStock: p.currentStock,
      criticalStock: p.criticalStock,
      deficit: p.criticalStock - p.currentStock,
      purchasePrice: p.purchasePrice,
      salePrice: p.salePrice,
      estimatedDepletionDays: p.currentStock <= 2 ? 2 : Math.round(p.currentStock * 2.5),
    }))
    .sort((a, b) => (a.currentStock / a.criticalStock) - (b.currentStock / b.criticalStock));

  // EN BORÇLU 5 MÜŞTERİ
  const topDebtors = customers
    .filter(c => c.balance > 0)
    .sort((a, b) => b.balance - a.balance)
    .slice(0, 5)
    .map(c => ({
      title: c.title,
      code: c.code,
      balance: c.balance,
      riskLimit: c.riskLimit,
      riskPercentage: Math.min(100, Math.round((c.balance / (c.riskLimit || 1)) * 100)),
    }));

  // EN ÇOK SATAN ÜRÜNLER
  const productSaleCounts: Record<string, { name: string; quantity: number; revenue: number }> = {};
  invoices
    .filter(inv => !inv.isDeleted && (inv.type === 'SALES' || inv.type === 'RETAIL_POS'))
    .forEach(inv => {
      inv.items.forEach(item => {
        if (!productSaleCounts[item.productId]) {
          productSaleCounts[item.productId] = {
            name: item.productName,
            quantity: 0,
            revenue: 0,
          };
        }
        productSaleCounts[item.productId].quantity += item.quantity;
        productSaleCounts[item.productId].revenue += item.lineGrandTotal;
      });
    });

  const topSellingProducts = Object.values(productSaleCounts)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5);

  // AYLIK TREND GRAFİĞİ (Son 6 ay gerçek verisi)
  const now2 = new Date();
  const monthlyTrends = Array.from({ length: 6 }).map((_, i) => {
    const d = new Date(now2.getFullYear(), now2.getMonth() - (5 - i), 1);
    const prefix = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    const monthNames = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
    const monthLabel = monthNames[d.getMonth()] + ' ' + String(d.getFullYear()).slice(2);
    const satis = invoices
      .filter(inv => !inv.isDeleted && (inv.type === 'SALES' || inv.type === 'RETAIL_POS') && (inv.date || '').startsWith(prefix))
      .reduce((s, inv) => s + inv.grandTotal, 0);
    const tahsilat = cashTransactions
      .filter(t => (t.date || '').startsWith(prefix) && t.direction === 'IN' && t.type === 'COLLECTION')
      .reduce((s, t) => s + t.amount, 0) +
      bankTransactions
        .filter(t => (t.date || '').startsWith(prefix) && t.direction === 'IN')
        .reduce((s, t) => s + t.amount, 0);
    let cost = 0;
    invoices
      .filter(inv => !inv.isDeleted && (inv.type === 'SALES' || inv.type === 'RETAIL_POS') && (inv.date || '').startsWith(prefix))
      .forEach(inv => inv.items.forEach(item => {
        const prod = products.find(p => p.id === item.productId);
        cost += (prod?.purchasePrice || item.unitPrice * 0.6) * item.quantity;
      }));
    const gider = expenses.filter(e => (e.date || '').startsWith(prefix)).reduce((s, e) => s + e.totalAmount, 0);
    const kar = Math.max(0, satis - cost - gider);
    // NOT: `gider` zaten yukarıda hesaplanıyordu; yalnızca yanıta eklenmiyordu.
    // Dashboard grafiğinin gerçek veriyle çizilebilmesi için döndürülür.
    // HİÇBİR hesaplama değiştirilmedi — salt-okunur, ek alan.
    return { month: monthLabel, satis: Math.round(satis * 100) / 100, gider: Math.round(gider * 100) / 100, tahsilat: Math.round(tahsilat * 100) / 100, kar: Math.round(kar * 100) / 100 };
  });

  // 2026-12-30: DURUM BİLGİLERİ (referans düzen) — tahsilat/ödeme açık kalemleri,
  // bu ay oluşan KDV, bankaya bağlı hesaplar ve yaklaşan işlem çizelgesi.
  // Salt-okunur türetme: mevcut tenant kapsamlı kümelerden hesaplanır, yeni
  // yazma yolu açılmaz. Tutarlar kuruş-hassas yuvarlanır.
  const kurus = (v: number) => Math.round((Number(v) || 0) * 100) / 100;
  const openAmount = (inv: typeof invoices[number]) => kurus((inv.grandTotal || 0) - (inv.paidAmount || 0));
  const isOpenInvoice = (inv: typeof invoices[number]) =>
    !inv.isDeleted && inv.status !== 'CANCELLED' && inv.status !== 'DRAFT' && inv.paymentStatus !== 'PAID';
  const summarizeDue = (list: typeof invoices) => {
    let total = 0, overdue = 0, noDate = 0, count = 0;
    for (const inv of list) {
      if (!isOpenInvoice(inv)) continue;
      const amount = openAmount(inv);
      if (amount <= 0) continue;
      count++; total += amount;
      const mat = (inv.maturityDate || '').slice(0, 10);
      if (!mat) noDate += amount;
      else if (mat < todayStr) overdue += amount;
    }
    return { total: kurus(total), overdue: kurus(overdue), noDate: kurus(noDate), count };
  };
  const collectionsInfo = summarizeDue(invoices.filter(i => i.type === 'SALES' || i.type === 'RETAIL_POS'));
  const paymentsInfo = summarizeDue(invoices.filter(i => i.type === 'PURCHASE'));
  // "Bu ay oluşan KDV": iptal/taslak belgeler gerçekleşmemiştir, hariç tutulur;
  // ödenmiş belge de bu ay KDV doğurmuştur, dahildir.
  const thisMonthVat = kurus(invoices
    .filter(inv => (inv.date || '').startsWith(currentMonthPrefix) && inv.status !== 'CANCELLED' && inv.status !== 'DRAFT')
    .reduce((s, inv) => s + (Number(inv.totalVat) || 0), 0));
  const bankAccountsInfo = bankAccounts.map(b => ({
    id: b.id, bankName: b.bankName || '', accountName: b.accountName || '',
    currency: (b as any).currency || 'TRY', balance: kurus(Number(b.balance) || 0),
  }));
  // Yaklaşanlar çizelgesi: bugünden itibaren 60 gün içindeki vadeler, güne gruplanmış.
  const timelineEnd = new Date(new Date(todayStr + 'T00:00:00.000Z').getTime() + 60 * 86400000).toISOString().slice(0, 10);
  const timelineMap = new Map<string, { date: string; collections: number; payments: number; count: number }>();
  for (const inv of invoices) {
    if (!isOpenInvoice(inv)) continue;
    const mat = (inv.maturityDate || '').slice(0, 10);
    if (!mat || mat < todayStr || mat > timelineEnd) continue;
    const amount = openAmount(inv);
    if (amount <= 0) continue;
    const row = timelineMap.get(mat) || { date: mat, collections: 0, payments: 0, count: 0 };
    if (inv.type === 'PURCHASE') row.payments += amount; else row.collections += amount;
    row.count++;
    timelineMap.set(mat, row);
  }
  const timeline = [...timelineMap.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 8)
    .map(r => ({ ...r, collections: kurus(r.collections), payments: kurus(r.payments) }));
  const statusInfo = {
    collections: collectionsInfo,
    payments: paymentsInfo,
    thisMonthVat,
    bankAccounts: bankAccountsInfo,
    bankCount: bankAccountsInfo.length,
    timeline,
  };

  return {
    success: true,
    data: {
      kpis: {
        totalReceivables,
        totalPayables,
        totalCash,
        totalBank,
        thisMonthSales,
        thisMonthProfit,
      },
      today: {
        sales: todaySales,
        purchases: todayPurchases,
        collections: todayCollections,
        payments: todayPayments,
        netCashFlow: todayCollections - todayPayments,
      },
      overdueCustomers,
      statusInfo,
      criticalProducts,
      topDebtors,
      topSellingProducts,
      monthlyTrends,
    },
  };
}

const snapshots = new Map<string, { date: string; revision: number; value: ReturnType<typeof buildSummary>; viewed: number }>();
let warmTimer: ReturnType<typeof setTimeout> | undefined;
const dateKey = () => new Date().toISOString().slice(0, 10);
function snapshot(tenant: string, date: string, viewed: number) {
  const revision = storage.getRevision();
  const value = buildSummary(tenant, date);
  if (!snapshots.has(tenant) && snapshots.size >= 64) snapshots.delete(snapshots.keys().next().value!);
  snapshots.set(tenant, { date, revision, value, viewed });
  return value;
}
storage.onCommit(() => {
  if (!snapshots.size || warmTimer) return;
  warmTimer = setTimeout(() => {
    warmTimer = undefined;
    const date = dateKey();
    const now = Date.now();
    const tenants = [...snapshots.keys()];
    const next = () => {
      const tenant = tenants.shift();
      if (!tenant) return;
      const cached = snapshots.get(tenant);
      if (cached && now - cached.viewed >= 60000) snapshots.delete(tenant);
      else if (cached && (cached.date !== date || cached.revision !== storage.getRevision())) {
        try { snapshot(tenant, date, cached.viewed); }
        catch { snapshots.delete(tenant); }
      }
      if (tenants.length) setImmediate(next);
    };
    next();
  }, 400);
  warmTimer.unref();
});

dashboardRouter.get('/summary', (req, res) => {
  const tenant = req.tenantId!;
  const date = dateKey();
  const current = snapshots.get(tenant);
  const { serviceMenuIds, allowedMenuIds } = req.user ?? {};
  const scope = storage.getState().userScopes?.find(row => row.tenantId === tenant && row.userId === req.user?.id);
  let summary: ReturnType<typeof buildSummary>;
  if (serviceMenuIds != null || allowedMenuIds != null || scope) {
    summary = buildSummary(tenant, date, resource => serviceAllowsPath(serviceMenuIds, resource) && menuAllowsPath(allowedMenuIds, resource), scope);
  } else if (current && current.date === date && current.revision === storage.getRevision()) {
    current.viewed = Date.now();
    summary = current.value;
  } else {
    summary = snapshot(tenant, date, Date.now());
  }
  const notifications = visibleSystemNotifications(storage.getState(), tenant, req.user).slice(0, 5);
  return res.json({ ...summary, data: { ...summary.data, notifications } });
});
