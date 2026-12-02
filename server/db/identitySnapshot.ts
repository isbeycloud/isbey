import fs from 'node:fs';
import type { DatabaseState } from './schema';

export type AccountPrimary = Pick<DatabaseState, 'users' | 'tenants' | 'tenantUsers' | 'roles' | 'passwordResetTokens'>;
const snapshots = new Map<string, { version: string; accounts: AccountPrimary }>();

function fingerprint(stat: fs.BigIntStats) {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

function project(state: DatabaseState): AccountPrimary {
  return { users: state.users, tenants: state.tenants, tenantUsers: state.tenantUsers, roles: state.roles, passwordResetTokens: state.passwordResetTokens };
}

function cache(file: string, stat: fs.BigIntStats, accounts: AccountPrimary) {
  if (!snapshots.has(file) && snapshots.size >= 16) snapshots.delete(snapshots.keys().next().value!);
  snapshots.set(file, { version: fingerprint(stat), accounts });
}

export function saveIdentitySnapshot(file: string, written: fs.BigIntStats, state: DatabaseState) {
  try {
    const current = fs.statSync(file, { bigint: true });
    if (current.dev === written.dev && current.ino === written.ino && current.size === written.size && current.mtimeNs === written.mtimeNs) {
      cache(file, current, structuredClone(project(state)));
    }
  } catch { /* Authentication falls back to reading the committed file. */ }
}

export function loadIdentitySnapshot(file: string): AccountPrimary {
  const stat = fs.statSync(file, { bigint: true });
  const cached = snapshots.get(file);
  if (cached?.version === fingerprint(stat)) return cached.accounts;
  const fd = fs.openSync(file, 'r');
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    const state = JSON.parse(fs.readFileSync(fd, 'utf8')) as DatabaseState;
    if (!Array.isArray(state.users) || !Array.isArray(state.tenants) || !Array.isArray(state.tenantUsers)) throw new Error('Account data is missing.');
    const after = fs.fstatSync(fd, { bigint: true });
    const accounts = project(state);
    if (fingerprint(after) === fingerprint(before)) cache(file, after, accounts);
    return accounts;
  } finally { fs.closeSync(fd); }
}
