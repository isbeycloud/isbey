export const electronicDocumentSections = {
  'outgoing-invoice': { label: 'Giden e-Faturalar', service: 'EFATURA', direction: 'OUTGOING', type: 'INVOICE' },
  'incoming-invoice': { label: 'Gelen e-Faturalar', service: 'EFATURA', direction: 'INCOMING', type: 'INVOICE' },
  'outgoing-archive': { label: 'Giden e-Arşiv Faturaları', service: 'EARSIV', direction: 'OUTGOING', type: 'INVOICE' },
  'incoming-archive': { label: 'Gelen e-Arşiv Faturaları', service: 'EARSIV', direction: 'INCOMING', type: 'INVOICE' },
  'outgoing-despatch': { label: 'Giden e-İrsaliyeler', service: 'EIRSALIYE', direction: 'OUTGOING', type: 'DESPATCH' },
  'incoming-despatch': { label: 'Gelen e-İrsaliyeler', service: 'EIRSALIYE', direction: 'INCOMING', type: 'DESPATCH' },
} as const;

export type ElectronicDocumentSection = keyof typeof electronicDocumentSections;
export type HizliBilisimSection = ElectronicDocumentSection | 'transfer' | 'portal' | 'settings' | 'xslt' | 'portfolio';

export interface ElectronicRegistryRow {
  id: string;
  number: string;
  uuid: string;
  date: string;
  counterparty: string;
  status: string;
}

export type HizliProviderDocumentRow = Omit<ElectronicRegistryRow, 'id'>;

export function isElectronicDocumentSection(section: HizliBilisimSection): section is ElectronicDocumentSection {
  return Object.hasOwn(electronicDocumentSections, section);
}

export function hizliSectionView(section: HizliBilisimSection) {
  if (section === 'settings' || section === 'xslt') return 'ayarlar';
  if (section === 'portfolio') return 'hizlibilisim';
  return 'edonusum';
}
