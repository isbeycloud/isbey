export function communicationPhone(value?: string) {
  const international = /^\s*(?:\+|00)/.test(value || '');
  let digits = (value || '').replace(/\D/g, '');
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (!international && /^0[2-5]\d{9}$/.test(digits)) digits = `9${digits}`;
  if (!international && /^[2-5]\d{9}$/.test(digits)) digits = `90${digits}`;
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : '';
}
export function communicationEmail(value?: string) {
  const email = (value || '').trim();
  return /^[A-Z0-9.!#$%&'*+/=^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(email) ? email : '';
}
