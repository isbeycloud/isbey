import type { DatabaseState } from '../db/schema';
import { filterOwned } from '../security/tenantOwnership';
import { normalizeCurrency } from './currencyCashRegister';

export function retailPaymentAccounts(db: DatabaseState, tenantId: string, userId: string, currency: string | null = 'TRY') {
  const scope = db.userScopes?.find(row => row.tenantId === tenantId && row.userId === userId);
  const active = (account: { active?: boolean; status?: string; currency?: string }) =>
    account.active !== false && account.status !== 'PASSIVE' && (currency === null || normalizeCurrency(account.currency) === normalizeCurrency(currency));
  const cashRegisters = filterOwned(db.cashRegisters, tenantId).filter(row =>
    active(row) && (!scope?.cashRegisterIds?.length || scope.cashRegisterIds.includes(row.id)));
  const bankAccounts = filterOwned(db.bankAccounts, tenantId).filter(row =>
    active(row) && (!scope?.bankAccountIds?.length || scope.bankAccountIds.includes(row.id)));
  const bankIds = new Set(bankAccounts.map(row => row.id));
  const posAccounts = (db.posPaymentAccounts || []).filter(row => row.tenantId === tenantId && bankIds.has(row.bankAccountId));
  return { cashRegisters, bankAccounts, posAccounts };
}
