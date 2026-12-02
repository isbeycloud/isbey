import { formatUnitLabel, resolveHizliUnitCode } from './unitDisplay';

type ActiveCard = { active?: boolean; deletedAt?: string | null };
export const activeInvoiceCard = (card: ActiveCard) => card.active !== false && !card.deletedAt;

export function invoiceTaxIdentifiers(card: { taxNumber?: string | null; nationalId?: string | null }) {
  return [card.taxNumber, card.nationalId].map(value => value?.replace(/\D/g, '')).filter(Boolean);
}

export function canMatchInvoiceCustomer(card: ActiveCard & { taxNumber?: string | null; nationalId?: string | null; currency?: string }, taxNumber: string) {
  const identifiers = invoiceTaxIdentifiers(card);
  const currency = card.currency?.trim().toUpperCase() || 'TRY';
  return activeInvoiceCard(card) && (currency === 'TRY' || currency === 'TL') && /^\d{10,11}$/.test(taxNumber) &&
    (!identifiers.length || identifiers.every(identifier => identifier === taxNumber));
}

export const invoiceUnitKey = (value: string) => formatUnitLabel(resolveHizliUnitCode(value) || value, '').trim().toLocaleLowerCase('tr-TR');

export function canMatchInvoiceProduct(card: ActiveCard & { unit: string; variants?: readonly unknown[] }, unit: string) {
  return activeInvoiceCard(card) && !card.variants?.length && !!unit.trim() && invoiceUnitKey(card.unit) === invoiceUnitKey(unit);
}
