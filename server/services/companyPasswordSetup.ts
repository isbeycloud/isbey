import { createHash } from 'node:crypto';
import type { AccountPrimary } from '../db/identitySnapshot';
import type { PasswordResetToken } from '../db/schema';
import type { EffectiveAccount } from './userAccounts';

export const companySetupTokenId = (value: string) => `company-setup:${createHash('sha256').update(value).digest('hex')}`;

export function companySetupIsCurrent(db: AccountPrimary, user: EffectiveAccount, setup: PasswordResetToken, now: number) {
  return setup.token.startsWith('company-setup:') && !setup.used && Date.parse(setup.expiresAt) > now &&
    setup.userId === user.id && user.active && user.role === 'COMPANY_ADMIN' && !user.accountRevision && !user.credentialVersion &&
    !user.passwordChangedAt && user.email.trim().toLowerCase() === setup.userEmail &&
    db.tenants.some(tenant => tenant.id === user.companyId && !tenant.isArchived && !['SUSPENDED', 'INACTIVE'].includes(tenant.status)) &&
    (db.tenantUsers || []).some(member => member.userId === user.id && member.tenantId === user.companyId && member.status === 'active' && !member.deletedAt);
}
