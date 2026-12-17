/**
 * İŞBEY CLOUD — NİŞ BELGE TÜRLERİ (2026-12-17 — Logo Cloud uyarlaması)
 * ======================================================================
 * Logo Cloud'daki "ihraç kayıtlı, teşvikli ithalat/ihracat, fason, konsinye,
 * numune, proforma, dahili sevk, kur farkı faturaları" karşılığı.
 * SADECE BİLGİ AMAÇLI SINIFLANDIRMADIR: GİB `InvoiceTypeCode`'u (invoiceCategory)
 * DEĞİŞTİRMEZ, KDV/stok/cari hesap formülüne GİRMEZ. OPSİYONEL — boşsa
 * mevcut davranış birebir korunur.
 */

export const invoiceSubTypes = [
  ['NORMAL', 'Normal'],
  ['IHRAC_KAYITLI', 'İhraç Kayıtlı'],
  ['TESVIKLI_ITHALAT', 'Teşvikli İthalat'],
  ['TESVIKLI_IHRACAT', 'Teşvikli İhracat'],
  ['FASON', 'Fason'],
  ['KONSINYE', 'Konsinye'],
  ['NUMUNE', 'Numune'],
  ['PROFORMA', 'Proforma'],
  ['DAHILI_SEVK', 'Dahili Sevk'],
  ['KUR_FARKI', 'Kur Farkı'],
  ['YATIRIM_TESVIK', 'Yatırım Teşvik'],
  ['ILAC_TIBBI_CIHAZ', 'İlaç / Tıbbi Cihaz'],
  ['TEKNOLOJIK_DESTEK', 'Teknolojik Destek'],
] as const;

export type InvoiceSubTypeCode = typeof invoiceSubTypes[number][0];

export const isInvoiceSubType = (value: unknown): value is InvoiceSubTypeCode =>
  typeof value === 'string' && invoiceSubTypes.some(([code]) => code === value);

export const invoiceSubTypeLabel = (code?: string): string =>
  invoiceSubTypes.find(([c]) => c === code)?.[1] || '';
