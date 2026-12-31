import type { CheckNote, Customer, DatabaseState } from '../db/schema';
import { isOwnedBy } from '../security/tenantOwnership';
import { istanbulToday } from './debtTracking';
import type { DueAlert, DueAlertDirection, DueAlertFilters, DueAlertResponse, DueAlertTotals } from '../../src/types/dueAlerts';
import { menuAllowsView } from '../../src/data/erpMenus';
import { serviceAllowsView } from '../../src/data/serviceAccess';

export type DueAlertAccess = Record<DueAlertDirection | 'check' | 'promissory', boolean>;

export function dueAlertAccess(db: DatabaseState, tenantId: string, user: {
  id: string;
  permissionCodes: string[];
  effectiveRoles: string[];
  allowedMenuIds?: string[] | null;
  serviceMenuIds?: string[] | null;
}): DueAlertAccess | null {
  const scope = db.userScopes?.find(row => row.tenantId === tenantId && row.userId === user.id)?.menus;
  if (scope?.['vadesi-gecenler'] === false) return null;
  const hasView = (view: string) => menuAllowsView(user.allowedMenuIds, view) && serviceAllowsView(user.serviceMenuIds, view);
  const invoices = ['invoices.view', 'invoices.*', '*'].some(code => user.permissionCodes.includes(code)) && hasView('faturalar');
  const checks = hasView('ceksenet') && user.effectiveRoles.some(role =>
    ['SUPER_ADMIN', 'ADMIN', 'COMPANY_ADMIN', 'MUHASEBE', 'KASA', 'RAPOR'].includes(role));
  const access = {
    collection: invoices && scope?.['satis-faturalari'] !== false,
    payment: invoices && scope?.['alis-faturalari'] !== false,
    check: checks && scope?.cekler !== false,
    promissory: checks && scope?.senetler !== false,
  };
  return Object.values(access).some(Boolean) ? access : null;
}

export function ownsCheck(check: CheckNote, customer: Customer | undefined, tenantId: string): boolean {
  if (check.tenantId || check.companyId) return isOwnedBy(check, tenantId);
  return isOwnedBy(customer, tenantId);
}

export function getDueAlerts(
  db: Pick<DatabaseState, 'invoices' | 'checksNotes' | 'customers'>,
  tenantId: string,
  access: DueAlertAccess,
  options: DueAlertFilters & { offset: number; limit: number;
    onAlert?: (alert: DueAlert) => void },
  now = new Date(),
): DueAlertResponse {
  const today = istanbulToday(now);
  const end = new Date(Date.parse(today) + 7 * 86400000).toISOString().slice(0, 10);
  const counts = { overdue: 0, today: 0, upcoming: 0 };
  const groups: DueAlertTotals = {
    overdueCollections: { count: 0, amounts: Object.create(null) },
    upcomingPayments: { count: 0, amounts: Object.create(null) },
    upcomingInstruments: { count: 0, amounts: Object.create(null) },
  };
  const rows: DueAlert[] = [];
  let total = 0;

  const add = (due: Omit<DueAlert, 'state' | 'dueDate'>, value: string | undefined) => {
    const dueDate = value?.slice(0, 10);
    if (!dueDate || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || dueDate > end || !Number.isFinite(due.amount) || due.amount <= 0) return;
    const timestamp = Date.parse(dueDate);
    if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== dueDate) return;
    const state = dueDate < today ? 'overdue' : dueDate === today ? 'today' : 'upcoming';
    counts[state]++;
    const accumulate = (group: keyof DueAlertTotals) => {
      groups[group].count++;
      const { amounts } = groups[group];
      amounts[due.currency] = (amounts[due.currency] || 0) + Math.round(due.amount * 100);
    };
    if (state === 'overdue' && due.direction === 'collection' && due.kind === 'invoice') accumulate('overdueCollections');
    if (state !== 'overdue' && due.direction === 'payment') accumulate('upcomingPayments');
    if (state !== 'overdue' && due.kind !== 'invoice') accumulate('upcomingInstruments');
    if (options.onAlert) options.onAlert({ ...due, state, dueDate });
    if (options.state && (options.state === 'soon' ? state === 'overdue' : state !== options.state)) return;
    if (options.direction && due.direction !== options.direction) return;
    if (options.kind && (options.kind === 'instrument' ? due.kind === 'invoice' : due.kind !== options.kind)) return;
    total++;
    if (options.limit) rows.push({ ...due, state, dueDate });
  };

  for (const invoice of db.invoices || []) {
    if ((invoice.type !== 'SALES' && invoice.type !== 'PURCHASE') || (options.customerId && invoice.customerId !== options.customerId)) continue;
    const direction = invoice.type === 'SALES' ? 'collection' : 'payment';
    if (!access[direction] || !isOwnedBy(invoice, tenantId) || invoice.isDeleted || invoice.status === 'CANCELLED' || invoice.status === 'DRAFT' || invoice.paymentStatus === 'PAID') continue;
    const amount = (Math.round(invoice.grandTotal * 100) - Math.round((invoice.paidAmount || 0) * 100)) / 100;
    add({ id: invoice.id, customerId: invoice.customerId, kind: 'invoice', direction, documentNo: invoice.invoiceNo, customerTitle: invoice.customerTitle, amount, currency: invoice.currency || 'TRY' }, invoice.maturityDate);
  }
  if (access.check || access.promissory) {
    const customers = new Map(db.customers.map(customer => [customer.id, customer]));
    for (const check of db.checksNotes || []) {
      if (options.customerId && check.customerId !== options.customerId) continue;
      if (!['INCOMING_CHECK', 'OUTGOING_CHECK', 'INCOMING_PROMISSORY', 'OUTGOING_PROMISSORY'].includes(check.type)) continue;
      const kind = check.type === 'INCOMING_CHECK' || check.type === 'OUTGOING_CHECK' ? 'check' : 'promissory';
      if (!access[kind] || check.status !== 'IN_PORTFOLIO' || !ownsCheck(check, customers.get(check.customerId), tenantId)) continue;
      const direction = check.type === 'INCOMING_CHECK' || check.type === 'INCOMING_PROMISSORY' ? 'collection' : 'payment';
      add({ id: check.id, customerId: check.customerId, kind, direction, documentNo: check.documentNo, customerTitle: check.customerTitle, amount: check.amount, currency: 'TRY' }, check.maturityDate);
    }
  }
  rows.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id.localeCompare(b.id));
  for (const group of Object.values(groups)) {
    group.amounts = Object.fromEntries(Object.entries(group.amounts).map(([currency, cents]) => [currency, cents / 100]));
  }
  return { success: true, counts, groups, total, rows: rows.slice(options.offset, options.offset + options.limit) };
}
