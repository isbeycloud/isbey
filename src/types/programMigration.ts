export const migrationFields = {
  customers: {
    code: ['Cari kodu', 'Cari Hesap Kodu', 'Hesap Kodu', 'CODE'],
    title: ['Cari unvanı', 'Cari Hesap Unvanı', 'Cari Hesap Açıklaması', 'Hesap Unvanı', 'Ünvan', 'Unvan', 'DEFINITION_'],
    taxNumber: ['VKN / TCKN', 'Vergi Numarası', 'Vergi No', 'Vergi Kimlik Numarası', 'VKN', 'TCKN', 'T.C. Kimlik No', 'TAXNR'],
    taxOffice: ['Vergi dairesi', 'TAXOFFICE'], phone: ['Telefon', 'Telefon 1', 'TELNRS1'],
    email: ['E-posta', 'E-Mail', 'EMAILADDR'], address: ['Adres', 'Adres 1', 'ADDR1'],
    city: ['İl', 'Şehir', 'CITY'], district: ['İlçe', 'TOWN', 'DISTRICT'],
    currency: ['Para birimi', 'Döviz', 'Döviz Kodu'],
    openingDebit: ['Açılış borç bakiyesi', 'Borç Bakiyesi', 'Bakiye Borç', 'Borç Bakiye'],
    openingCredit: ['Açılış alacak bakiyesi', 'Alacak Bakiyesi', 'Bakiye Alacak', 'Alacak Bakiye'],
  },
  products: {
    code: ['Stok kodu', 'Malzeme Kodu', 'Ürün Kodu', 'CODE'],
    name: ['Ürün adı', 'Stok Açıklaması', 'Malzeme Açıklaması', 'Malzeme Adı', 'NAME'],
    barcode: ['Barkod', 'Barkod Numarası', 'BARCODE'], unit: ['Birim', 'Ana Birim', 'Ana Birim Kodu'],
    purchasePrice: ['Alış fiyatı', 'Alış Birim Fiyatı'], salePrice: ['Satış fiyatı', 'Satış Birim Fiyatı'],
    vatRate: ['KDV oranı', 'KDV', 'VAT'], currentStock: ['Açılış stoğu', 'Envanter Miktarı', 'Fiili Stok', 'Mevcut Stok'],
  },
} as const;

export type MigrationKind = keyof typeof migrationFields;
export type MigrationSource = 'logo' | 'other';
export const migrationLimit = 2000;
export interface MigrationInput {
  source: MigrationSource;
  tenantId: string;
  rows: Record<string, string>[];
  date: string;
  warehouseId?: string;
}

export interface MigrationPreview {
  revision: string;
  ready: number;
  rows: { line: number; code: string; title: string; details: string; state: 'ready' | 'duplicate' | 'error'; message: string }[];
}
