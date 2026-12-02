export function parseRetailUnitPrice(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return NaN;
  const decimal = value.trim();
  if (!/^-?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/.test(decimal)) return NaN;
  return Number(decimal.replace(',', '.'));
}

export function validRetailUnitPrice(price: number, quantity: number): boolean {
  return Number.isFinite(price) && price >= 0 &&
    Number.isSafeInteger(Math.round(price * quantity * 100));
}
