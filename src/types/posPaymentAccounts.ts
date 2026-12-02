export interface RetailPaymentAccount {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface PosPaymentAccount {
  id: string;
  name: string;
  bankAccountId: string;
}

export interface RetailPaymentAccounts {
  cashRegisters: RetailPaymentAccount[];
  bankAccounts: RetailPaymentAccount[];
  posAccounts: PosPaymentAccount[];
}
