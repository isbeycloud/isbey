export const customerVoucherLabels = {
  OPENING_BALANCE: 'Açılış Fişi',
  CARRY_FORWARD: 'Devir Fişi',
  TRANSFER: 'Cari Virman',
  DEBIT_VOUCHER: 'Borç Fişi',
  CREDIT_VOUCHER: 'Alacak Fişi',
} as const;

export type CustomerVoucherType = keyof typeof customerVoucherLabels;
export type CustomerVoucherSide = 'DEBIT' | 'CREDIT';

export interface CustomerVoucherInput {
  currency?: 'TRY' | 'USD' | 'EUR' | 'GBP';
  customerId: string;
  type: CustomerVoucherType;
  side: CustomerVoucherSide;
  counterpartId?: string;
  amount: number;
  date: string;
  description: string;
}

export const isOpeningVoucher = (type: string) => type === 'OPENING_BALANCE' || type === 'CARRY_FORWARD';
export const isCustomerVoucherType = (type: unknown): type is CustomerVoucherType =>
  typeof type === 'string' && Object.hasOwn(customerVoucherLabels, type);
