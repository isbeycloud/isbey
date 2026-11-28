/** Normalize legacy formatting while preserving digits and leading zeroes. */
export function normalizeTaxIdentifier(value?: string | null) {
  const digits = String(value ?? '').replace(/[\s.\-]/g, '');
  return /^\d{10,11}$/.test(digits) ? digits : '';
}
