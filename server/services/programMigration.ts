import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseState } from '../db/schema';
import { storage } from '../db/storage';
import { assertOwnedWarehouse, isOwnedBy, stockMovementOwnedFields } from '../security/tenantOwnership';
import { normalizeCurrency, formatFinanceAmount } from '../../src/utils/financeCurrency';
import { DEFAULT_CUSTOMER_CITY, DEFAULT_CUSTOMER_TYPE, validateCustomerTaxId } from '../../src/utils/customerRegistration';
import { formatUnitLabel, resolveHizliUnitCode } from '../../src/utils/unitDisplay';
import { migrationFields, migrationLimit, type MigrationInput, type MigrationKind, type MigrationPreview } from '../../src/types/programMigration';
import { recordCustomerVoucher } from './customerVoucher';

const key = (value?: string) => value?.trim().normalize('NFC').toUpperCase() || '';
const identityKeys = (code?: string, ...identifiers: (string | undefined)[]) =>
  [key(code) && `code:${key(code)}`, ...identifiers.map(value => key(value) && `id:${key(value)}`)].filter(Boolean);

export function parseMigrationInput(value: unknown, kind: MigrationKind, tenantId: string): MigrationInput {
  const data = value as Partial<MigrationInput> | null;
  const { source, rows, date, warehouseId } = data || {};
  if (data?.tenantId !== tenantId) throw new MigrationError(409, 'Aktif firma değişti. Dosyayı yeniden önizleyin.');
  if ((source !== 'logo' && source !== 'other') || !Array.isArray(rows) || rows.length < 1 || rows.length > migrationLimit ||
      typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date || date < '0001-01-01' ||
      rows.some(row => !row || typeof row !== 'object' || Array.isArray(row) || Object.entries(row).some(([field, text]) =>
        !Object.hasOwn(migrationFields[kind], field) || typeof text !== 'string' || text.length > 500))) {
    throw new MigrationError(400, 'Kaynak, tarih ve aktarılacak tabloyu kontrol edin.');
  }
  return { source, tenantId, rows, date, warehouseId };
}

export class MigrationError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}

function decimal(value: string | undefined, label: string, places: number, fallback = 0) {
  const text = value?.trim();
  if (!text) return fallback;
  const normalized = text.includes(',') && /^(?:\d{1,3}(?:\.\d{3})+|\d+),\d+$/.test(text)
    ? text.replace(/\./g, '').replace(',', '.') : text;
  const number = Number(normalized);
  if (!/^\d+(?:\.\d+)?$/.test(normalized) || (normalized.split('.')[1]?.length || 0) > places ||
      !Number.isSafeInteger(Math.round(number * 10 ** places))) throw new Error(`${label} geçerli bir pozitif tutar veya sıfır olmalı.`);
  return number;
}

export function planMigration(db: DatabaseState, kind: MigrationKind, input: MigrationInput, allowOpening: boolean) {
  const { tenantId, rows, date, source } = input;
  const sourceName = source === 'logo' ? 'Logo' : 'Program';
  const warehouse = kind === 'products' ? assertOwnedWarehouse(db.warehouses, input.warehouseId, tenantId) : undefined;
  const existing = new Set(kind === 'customers'
    ? db.customers.filter(card => isOwnedBy(card, tenantId)).flatMap(card => identityKeys(card.code, card.taxNumber?.replace(/\D/g, ''), card.nationalId?.replace(/\D/g, '')))
    : db.products.filter(card => isOwnedBy(card, tenantId)).flatMap(card => identityKeys(card.code, card.barcode,
      ...(card.barcodes || []).map(row => row.barcode), ...(card.variants || []).map(row => row.barcode))));
  const candidates = new Map<number, { keys: string[]; write: (now: string, userId: string) => void }>();
  const preview: MigrationPreview['rows'] = rows.map((row, index) => {
    const line = index + 2;
    const code = row.code?.trim() ?? '';
    const title = (kind === 'customers' ? row.title : row.name)?.trim() ?? '';
    const entry = { line, code, title, details: '', state: 'ready' as MigrationPreview['rows'][number]['state'], message: '' };
    try {
      if (!code || !title || code.length > 80 || title.length > 250) throw new Error('Kodu ve adı kontrol edin.');
      if (kind === 'customers') {
        const identity = validateCustomerTaxId(row.taxNumber);
        if (identity.error) throw new Error(identity.error);
        const debit = decimal(row.openingDebit, 'Açılış borcu', 2);
        const credit = decimal(row.openingCredit, 'Açılış alacağı', 2);
        if (debit && credit) throw new Error('Açılış bakiyesi için tek bir borç veya alacak tutarı girin.');
        if ((debit || credit) && !allowOpening) throw new Error('Açılış bakiyesi için cari düzenleme yetkisi gerekli.');
        const currency = normalizeCurrency(row.currency);
        if (!['TRY', 'USD', 'EUR', 'GBP'].includes(currency)) throw new Error('Para birimini TRY, USD, EUR veya GBP olarak yazın.');
        entry.details = debit ? `${formatFinanceAmount(debit, currency)} borç` : credit ? `${formatFinanceAmount(credit, currency)} alacak` : currency;
        candidates.set(line, { keys: identityKeys(code, identity.value), write(now, userId) {
          const customerId = randomUUID();
          db.customers.push({ id: customerId, tenantId, companyId: tenantId, code, title, taxNumber: identity.value.length === 10 ? identity.value : '',
            nationalId: identity.value.length === 11 ? identity.value : '', taxOffice: row.taxOffice?.trim(), phone: row.phone?.trim(),
            email: row.email?.trim(), address: row.address?.trim(), city: row.city?.trim() || DEFAULT_CUSTOMER_CITY, district: row.district?.trim(),
            currency, type: DEFAULT_CUSTOMER_TYPE, balance: 0, totalDebit: 0, totalCredit: 0, active: true, createdAt: now, updatedAt: now });
          if (debit || credit) recordCustomerVoucher(db, tenantId, userId, { customerId, type: 'CARRY_FORWARD', side: debit ? 'DEBIT' : 'CREDIT',
            amount: debit || credit, date, description: `${sourceName} geçişi` });
        } });
      } else if (warehouse) {
        const purchasePrice = decimal(row.purchasePrice, 'Alış fiyatı', 4);
        const salePrice = decimal(row.salePrice, 'Satış fiyatı', 4);
        const vatRate = decimal(row.vatRate?.trim().replace(/^(%)\s*|\s*%$/g, ''), 'KDV', 2, 20);
        if (vatRate > 100) throw new Error('KDV oranı 0 ile 100 arasında olmalı.');
        const currentStock = decimal(row.currentStock, 'Açılış stoğu', 3);
        const barcode = row.barcode?.trim();
        const sourceUnit = row.unit?.trim();
        const unit = sourceUnit?.toUpperCase() === 'ADT' ? 'Adet' : formatUnitLabel(resolveHizliUnitCode(sourceUnit) || sourceUnit);
        const price = (value: number) => value.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
        entry.details = `${currentStock.toLocaleString('tr-TR')} ${unit} · Alış ${price(purchasePrice)} ₺ · Satış ${price(salePrice)} ₺ · KDV %${vatRate.toLocaleString('tr-TR')}`;
        candidates.set(line, { keys: identityKeys(code, barcode), write(now, userId) {
          const productId = randomUUID();
          db.products.push({ id: productId, tenantId, code, name: title, barcode, unit, purchasePrice, salePrice, vatRate, currentStock: 0,
            warehouseId: warehouse.id, warehouseName: warehouse.name, criticalStock: 0, active: true, createdAt: now, updatedAt: now });
          if (currentStock) db.stockMovements.push({ id: randomUUID(), ...stockMovementOwnedFields(tenantId, warehouse), productId, productCode: code,
            productName: title, documentNo: storage.nextSequenceInTransaction(db, 'PROGRAM_STOCK_OPENING'), documentType: 'ADJUSTMENT',
            movementType: 'COUNT_ADJUSTMENT', quantity: currentStock, direction: 'IN', unitPrice: purchasePrice,
            totalAmount: currentStock * purchasePrice, date, notes: `${sourceName} geçişi · Açılış stoğu`, userId, createdAt: now });
        } });
      }
    } catch (reason) {
      entry.state = 'error';
      entry.message = (reason as Error).message;
    }
    return entry;
  });

  const counts = new Map<string, number>();
  for (const { keys } of candidates.values()) for (const id of keys) counts.set(id, (counts.get(id) || 0) + 1);
  for (const row of preview) {
    const candidate = candidates.get(row.line);
    if (!candidate) continue;
    if (candidate.keys.some(id => existing.has(id) || (counts.get(id) || 0) > 1)) {
      row.state = 'duplicate';
      row.message = candidate.keys.some(id => existing.has(id)) ? 'Kod veya kimlik ERP’de kayıtlı.' : 'Kod veya kimlik dosyada birden fazla satırda geçiyor.';
      candidates.delete(row.line);
    }
  }
  const revision = createHash('sha256').update(JSON.stringify([kind, input, warehouse?.name, preview])).digest('hex');
  const result: MigrationPreview = { revision, ready: candidates.size, rows: preview };
  return { result, write(userId: string) {
    const now = new Date().toISOString();
    for (const candidate of candidates.values()) candidate.write(now, userId);
  } };
}
