export interface PackageCheckoutPreview {
  tenantId: string;
  planId: string;
  planName: string;
  planDescription?: string;
  billingCycle: 'monthly' | 'yearly';
  catalogAmount: number;
  currency: 'TRY';
  checkoutAvailable: boolean;
  priceFinalized: boolean;
  paymentCollected: false;
  message: string;
  documents: CheckoutDocument[];
  quote?: { id: string; expiresAt: string; signature: string };
}

export interface CheckoutDocument {
  slug: string;
  title: string;
  sections: { title: string; lines: string[] }[];
}

export interface PackageCheckoutResult {
  id: string;
  status: 'PENDING' | 'VERIFYING' | 'TEST_VERIFIED';
  planName: string;
  billingCycle: 'monthly' | 'yearly';
  amountMinor: number;
  acceptedAt: string;
  documents: CheckoutDocument[];
}

export interface GarantiReadiness {
  provider: 'GARANTI_BBVA';
  model: '3D_OOS_PAY';
  stage: 'PREPARATION' | 'BANK_TEST';
  checkoutAvailable: boolean;
  mode: 'TEST' | 'PROD' | null;
  configurationComplete: boolean;
  checks: { key: string; label: string; configured: boolean }[];
  setupChecks?: { key: string; label: string; configured: boolean }[];
  identifiersValid: boolean;
  publicUrlValid: boolean;
  message: string;
}
