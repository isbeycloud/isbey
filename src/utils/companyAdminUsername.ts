/**
 * Kişi adından kullanıcı adı tabanı üretir (ör. "İrem Öztürk" → "irem.ozturk").
 * Eski/dış çağrılar için korunur; Hızlı Bilişim havuzundan açılan yönetici
 * hesabında artık önce e-posta yerel parçası, sonra firma adı kullanılır.
 */
export function companyAdminUsername(fullName: string): string {
  return fullName.trim().toLocaleLowerCase('tr-TR').normalize('NFKD').replace(/\p{M}/gu, '').replace(/ı/g, 'i')
    .replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '').slice(0, 48).replace(/\.$/, '');
}

/**
 * E-postanın @ öncesindeki kısmını kullanıcı adı tabanına çevirir.
 * Geçersiz/boş e-postada veya kullanılabilir karakter kalmadığında '' döner.
 * Örnek: "info@firma.com" → "info", "John.Doe+tag@firma.com" → "john.doe.tag".
 */
export function emailLocalUsername(email: string): string {
  const trimmed = String(email || '').trim();
  const at = trimmed.lastIndexOf('@');
  if (at <= 0) return '';
  const raw = trimmed.slice(0, at);
  return raw.toLocaleLowerCase('tr-TR').normalize('NFKD').replace(/\p{M}/gu, '').replace(/ı/g, 'i')
    .replace(/[^a-z0-9._-]+/g, '.')
    .replace(/\.{2,}/g, '.')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 48)
    .replace(/[._-]+$/g, '');
}

/**
 * Hızlı Bilişim havuzundan oluşturulan yönetici kullanıcısının taban adı:
 *   1. E-postanın @ öncesi (info@firma.com → info)
 *   2. E-posta yerel parçası kullanılamıyorsa firma adından türetilen ad
 *   3. O da boşsa kişi adı (son çare; eski davranışı korur)
 * Çakışma eki (".2", ".3" …) çağıran tarafta eklenir.
 */
export function poolAdminUsernameBase(input: { email?: string | null; companyName?: string | null; contactName?: string | null }): string {
  const fromEmail = emailLocalUsername(input.email || '');
  if (fromEmail) return fromEmail;
  const fromCompany = companyAdminUsername(input.companyName || '');
  if (fromCompany) return fromCompany;
  return companyAdminUsername(input.contactName || '');
}
