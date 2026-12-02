export function normalizeCurrency(raw?: string): string {
  const code = (raw || '').trim().toUpperCase();
  if (code === '' || code === '₺' || code === 'TL') return 'TRY';
  if (code === '$') return 'USD';
  if (code === '€') return 'EUR';
  if (code === '£') return 'GBP';
  return code;
}

export function financeCurrencyLabel(currency?: string) {
  const code = normalizeCurrency(currency);
  return code === 'TRY' ? '₺' : code;
}

export function formatFinanceAmount(amount: number, currency = 'TRY') {
  return `${amount.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${financeCurrencyLabel(currency)}`;
}

export function financeBalances(rows: readonly { balance: number; currency: string }[]) {
  const minorByCurrency = new Map<string, number>();
  for (const { balance, currency } of rows) {
    const code = normalizeCurrency(currency);
    minorByCurrency.set(code, (minorByCurrency.get(code) ?? 0) + Math.round(balance * 100));
  }
  return Array.from(minorByCurrency, ([currency, total]) => ({ currency, amount: total / 100 }));
}
