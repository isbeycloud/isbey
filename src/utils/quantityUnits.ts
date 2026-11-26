import { resolveHizliUnitCode } from './unitDisplay';

export function quantitySubunit(unit?: string) {
  const code = resolveHizliUnitCode(unit);
  if (code === 'KGM') {
    return { label: 'Gram', factor: 1000, step: 1 };
  }
  if (code === 'MTR') {
    return { label: 'Santimetre (cm)', factor: 100, step: 0.1 };
  }
  return undefined;
}

export function roundStockQuantity(quantity: number) {
  return Math.round(quantity * 1000) / 1000;
}

export function validQuantity(quantity: number | string, unit?: string, stockPrecision = false) {
  const value = Number(quantity);
  if (!Number.isFinite(value) || value <= 0) return false;
  if (!stockPrecision && !quantitySubunit(unit)) return true;
  const thousandths = value * 1000;
  return Number.isSafeInteger(Math.round(thousandths)) && Math.round(thousandths) > 0 &&
    Math.abs(thousandths - Math.round(thousandths)) < 1e-7;
}

export function quantityInBaseUnit(input: string, factor: number): number | string {
  return input === '' || factor === 1 ? input : Number(input) / factor;
}
