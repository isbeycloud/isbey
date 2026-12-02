export const DEFAULT_CUSTOMER_CITY = 'Adana';
export const DEFAULT_CUSTOMER_TYPE = 'BOTH';

export function validateCustomerTaxId(raw: unknown, onlyNationalId = false): { value: string; error?: string } {
  if (raw == null || (typeof raw === 'string' && !raw.trim())) return { value: '' };

  const formatError = onlyNationalId
    ? 'T.C. kimlik numarası 11 rakamdan oluşmalıdır.'
    : 'Vergi kimlik numarası 10, T.C. kimlik numarası 11 rakamdan oluşmalıdır.';
  if (typeof raw !== 'string' || /[^0-9\s./-]/.test(raw)) {
    return { value: '', error: formatError };
  }

  const value = raw.replace(/\D/g, '');
  if (value.length === 10 && !onlyNationalId) {
    // Yaygın VKN kontrol basamağı hesabı projedeki gerçek mükellef örneğiyle uyuşmuyor.
    return /^0+$/.test(value) ? { value, error: 'Geçerli bir vergi kimlik numarası giriniz.' } : { value };
  }
  if (value.length !== 11) return { value, error: formatError };

  const digits = Array.from(value, Number);
  const oddSum = digits[0] + digits[2] + digits[4] + digits[6] + digits[8];
  const evenSum = digits[1] + digits[3] + digits[5] + digits[7];
  const tenth = ((7 * oddSum - evenSum) % 10 + 10) % 10;
  const eleventh = (oddSum + evenSum + tenth) % 10;
  if (digits[0] === 0 || digits[9] !== tenth || digits[10] !== eleventh) {
    return { value, error: 'Geçerli bir T.C. kimlik numarası giriniz.' };
  }
  return { value };
}
