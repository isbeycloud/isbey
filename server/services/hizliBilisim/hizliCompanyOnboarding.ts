import type { DatabaseState, EmailOutboxItem, ExternalCustomer, Tenant } from '../../db/schema';
import { migrateMemberships } from '../../security/memberships';
import { poolAdminUsernameBase } from '../../../src/utils/companyAdminUsername';
import { companySetupTokenId } from '../companyPasswordSetup';
import { attemptDelivery, enqueueMail } from '../emailOutboxService';
import { companyPasswordSetupMail, passwordSetupUrl } from '../mailService';
import { matchesLoginAlias, userAccounts } from '../userAccounts';
import { HizliBilisimMapper } from './hizliBilisimMapper';

export class HizliOnboardingError extends Error {
  constructor(message: string, public statusCode: number) { super(message); }
}

export function createHizliCompanyAdmin(draft: DatabaseState, customer: ExternalCustomer, company: Tenant) {
  const fullName = customer.contactName?.trim() || '';
  const email = customer.email?.trim().toLowerCase() || '';
  // 2026-12-24: Kullanıcı adı tabanı e-posta yerel parçası (yoksa firma adı)
  // üzerinden üretilir; kişi adı yalnız son çare. Görünen ad kuralı değişmez.
  if (fullName.length > 120 || /[\x00-\x1f\x7f<>]/.test(fullName) || fullName.split(/\s+/).filter(word => /\p{L}/u.test(word)).length < 2 ||
      !poolAdminUsernameBase({ email, companyName: customer.companyName, contactName: fullName }) || email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) {
    throw new HizliOnboardingError('Yetkilinin adı, soyadı ve geçerli e-posta adresi zorunludur.', 400);
  }
  const accounts = userAccounts.effectiveUsers(draft.users);
  if (accounts.some(user => matchesLoginAlias(user, email))) {
    throw new HizliOnboardingError('Bu e-posta adresiyle bir kullanıcı zaten kayıtlı.', 409);
  }
  const usedNames = new Set(accounts.map(user => user.username.trim().normalize('NFKC').toLowerCase()));
  const { user, token, expiresAt } = HizliBilisimMapper.mapToCompanyAdmin({ ...customer, contactName: fullName, email }, company.id, usedNames);

  // 2026-12-02 (birlestirme): origin/main'deki "elle kullanıcı adı seçme"
  // davranışı korunur. Verilmezse mapToCompanyAdmin e-posta/firma adından turetir.
  const secilenAd = (customer as ExternalCustomer & { username?: string }).username?.trim();
  if (secilenAd) {
    if (secilenAd.length > 48 || /[^A-Za-z0-9._-]/.test(secilenAd)) {
      throw new HizliOnboardingError('Kullanıcı adı yalnız harf, rakam, nokta, tire ve alt çizgi içerebilir.', 400);
    }
    if (usedNames.has(secilenAd.normalize('NFKC').toLowerCase())) {
      throw new HizliOnboardingError('Bu kullanıcı adı zaten kayıtlı.', 409);
    }
    user.username = secilenAd;
  }
  draft.users.push(user);
  migrateMemberships(draft);
  (draft.passwordResetTokens ??= []).push({ token: companySetupTokenId(token), userId: user.id, userEmail: email,
    expiresAt, createdAt: user.createdAt, used: false });

  const link = passwordSetupUrl() || new URL('https://isbey.com.tr/reset-password');
  link.hash = new URLSearchParams({ token }).toString();
  const mail = enqueueMail(draft, { tenantId: company.id, recipientUserId: user.id, to: email, kind: 'ACCOUNT_SETUP',
    ...companyPasswordSetupMail(fullName, user.username, company.name, link) });
  return { user, mail };
}

export async function deliverHizliSetupMail(mail: EmailOutboxItem): Promise<EmailOutboxItem['status']> {
  try { return (await attemptDelivery(mail.id))?.status || mail.status; }
  catch { return mail.status; }
}

export const hizliSetupMailMessage = (status: EmailOutboxItem['status']) => status === 'SENT'
  ? 'Şifre oluşturma e-postası gönderildi.' : status === 'QUEUED'
    ? 'Şifre oluşturma e-postası gönderim kuyruğunda.' : 'Şifre oluşturma e-postası gönderilemedi.';
