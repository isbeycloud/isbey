import { workspaceKey } from './workspaceMemory';

const kinds = ['invoice', 'cash', 'bank', 'customer-voucher'] as const;
export type FinancialWriteKind = typeof kinds[number];
export type FinancialAction = FinancialWriteKind | 'retail' | 'collection' | 'payment';
export type InterruptedFinancialWrite = {
  key: string;
  slot: string;
  kind: FinancialWriteKind;
  action: FinancialAction;
};

const actions: readonly FinancialAction[] = [...kinds, 'retail', 'collection', 'payment'];
const listeners = new Set<() => void>();
let activeWrites = 0;

function warnBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = '';
}

export function holdFinancialNavigation() {
  if (++activeWrites === 1) {
    window.addEventListener('beforeunload', warnBeforeUnload);
    listeners.forEach(listener => listener());
  }
  return () => {
    if (--activeWrites === 0) {
      window.removeEventListener('beforeunload', warnBeforeUnload);
      listeners.forEach(listener => listener());
    }
  };
}

export function subscribeFinancialNavigation(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const hasActiveFinancialWrite = () => activeWrites > 0;

export function financialSession(token: string) {
  try {
    const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(encoded), ch => ch.charCodeAt(0))));
    if (typeof claims.userId === 'string' && typeof claims.tenantId === 'string') {
      return { scope: workspaceKey(claims.userId, claims.tenantId), identity: JSON.stringify([claims.userId, claims.tenantId]) };
    }
  } catch { /* An opaque token still has an isolated in-session retry key. */ }
  return { scope: undefined, identity: token };
}

export function readInterruptedFinancialWrites(scope: string): InterruptedFinancialWrite[] {
  try {
    const rows: unknown = JSON.parse(sessionStorage.getItem(`${scope}.pending-finance`) || '[]');
    if (!Array.isArray(rows)) return [];
    return rows.filter(row => row && typeof row.key === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(row.key) &&
      typeof row.slot === 'string' && /^isbey_finance_[a-f0-9]{64}$/.test(row.slot) &&
      kinds.includes(row.kind) && actions.includes(row.action));
  } catch { return []; }
}

function writeInterruptedFinancialWrites(scope: string, rows: InterruptedFinancialWrite[]) {
  try {
    if (rows.length) sessionStorage.setItem(`${scope}.pending-finance`, JSON.stringify(rows));
    else sessionStorage.removeItem(`${scope}.pending-finance`);
  } catch { /* The native refresh warning still works when storage is unavailable. */ }
}

export function rememberInterruptedFinancialWrite(scope: string | undefined, record: InterruptedFinancialWrite) {
  if (!scope) return;
  const remaining = readInterruptedFinancialWrites(scope).filter(row => row.key !== record.key);
  writeInterruptedFinancialWrites(scope, [...remaining, record]);
}

export function forgetInterruptedFinancialWrite(scope: string | undefined, key: string) {
  if (scope) writeInterruptedFinancialWrites(scope, readInterruptedFinancialWrites(scope).filter(row => row.key !== key));
}
