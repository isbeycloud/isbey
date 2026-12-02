import type { DatabaseState } from './schema';

export interface BalanceScope {
  customers: Set<string>;
  products: Set<string>;
  cash: Set<string>;
  banks: Set<string>;
}

function changes<T>(before: T[], after: T[], key: (row: T) => string | undefined, equal: (a: T, b: T) => boolean, affected: Set<string>) {
  for (let index = 0; index < Math.max(before.length, after.length); index++) {
    const old = before[index], next = after[index];
    if (old && next && equal(old, next)) continue;
    const oldId = old && key(old), nextId = next && key(next);
    if (oldId) affected.add(oldId);
    if (nextId) affected.add(nextId);
  }
}

export function affectedBalances(before: DatabaseState, after: DatabaseState): BalanceScope {
  const scope: BalanceScope = { customers: new Set(), products: new Set(), cash: new Set(), banks: new Set() };
  changes(before.currentTransactions, after.currentTransactions, row => row.customerId,
    (a, b) => a.id === b.id && a.customerId === b.customerId && a.debit === b.debit && a.credit === b.credit
      && a.createdAt === b.createdAt && a.balance === b.balance, scope.customers);
  changes(before.stockMovements, after.stockMovements, row => row.productId,
    (a, b) => a.id === b.id && a.productId === b.productId && a.variantId === b.variantId
      && a.quantity === b.quantity && a.direction === b.direction, scope.products);
  changes(before.cashTransactions, after.cashTransactions, row => row.cashRegisterId,
    (a, b) => a.id === b.id && a.cashRegisterId === b.cashRegisterId && a.amount === b.amount && a.direction === b.direction, scope.cash);
  changes(before.bankTransactions, after.bankTransactions, row => row.bankAccountId,
    (a, b) => a.id === b.id && a.bankAccountId === b.bankAccountId && a.amount === b.amount && a.direction === b.direction, scope.banks);
  changes(before.customers, after.customers, row => row.id,
    (a, b) => a.id === b.id && a.balance === b.balance && a.totalDebit === b.totalDebit && a.totalCredit === b.totalCredit, scope.customers);
  changes(before.products, after.products, row => row.id,
    (a, b) => a.id === b.id && a.currentStock === b.currentStock && (a.variants?.length || 0) === (b.variants?.length || 0)
      && (a.variants || []).every((variant, i) => variant.id === b.variants?.[i]?.id && variant.currentStock === b.variants?.[i]?.currentStock), scope.products);
  changes(before.cashRegisters, after.cashRegisters, row => row.id, (a, b) => a.id === b.id && a.balance === b.balance, scope.cash);
  changes(before.bankAccounts, after.bankAccounts, row => row.id, (a, b) => a.id === b.id && a.balance === b.balance, scope.banks);
  return scope;
}

export function balanceGroups<T>(rows: T[], key: (row: T) => string | undefined, scope?: Set<string>) {
  const groups = new Map<string, T[]>();
  if (scope?.size === 0) return groups;
  for (const row of rows) {
    const id = key(row);
    if (!id || scope && !scope.has(id)) continue;
    const group = groups.get(id);
    if (group) group.push(row);
    else groups.set(id, [row]);
  }
  return groups;
}
