import { randomUUID } from 'node:crypto';
import type { CurrentTransaction, Customer, DatabaseState } from '../db/schema';
import { storage } from '../db/storage';
import { ownedFields } from '../security/tenantOwnership';
import { customerVoucherLabels, isCustomerVoucherType, isOpeningVoucher, type CustomerVoucherInput, type CustomerVoucherSide } from '../../src/types/customerVoucher';
import { normalizeCurrency } from '../../src/utils/financeCurrency';
import { assertPeriodOpen } from './periodLock';

export class CustomerVoucherError extends Error {
  constructor(public statusCode: number, message: string) { super(message); }
}

export function parseCustomerVoucher(value: unknown): CustomerVoucherInput {
  const input = value as Partial<CustomerVoucherInput> | undefined;
  const id = (candidate: unknown): candidate is string => typeof candidate === 'string' && candidate.trim().length > 0 && candidate.length <= 120;
  if(input?.currency !== undefined && !['TRY','USD','EUR','GBP'].includes(input.currency)) throw new CustomerVoucherError(400,'Geçerli para birimi seçin.');
  const date = input?.date;
  const amount = input?.amount;
  const minor = typeof amount === 'number' ? Math.round(amount * 100) : 0;
  if (!input || !id(input.customerId) || !isCustomerVoucherType(input.type) ||
      (input.side !== 'DEBIT' && input.side !== 'CREDIT') || typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date || date < '0001-01-01' ||
      typeof amount !== 'number' || !Number.isSafeInteger(minor) || minor <= 0 || minor / 100 !== amount ||
      typeof input.description !== 'string' || input.description.length > 300) {
    throw new CustomerVoucherError(400, 'Geçerli bir fiş türü, tarih ve en fazla iki ondalık basamaklı pozitif bir tutar girin.');
  }
  if ((input.type === 'TRANSFER' && (!id(input.counterpartId) || input.counterpartId === input.customerId)) ||
      (input.type !== 'TRANSFER' && input.counterpartId !== undefined) ||
      (input.type === 'DEBIT_VOUCHER' && input.side !== 'DEBIT') || (input.type === 'CREDIT_VOUCHER' && input.side !== 'CREDIT')) {
    throw new CustomerVoucherError(400, 'Fişin borç/alacak yönünü ve virman için farklı bir karşı cari hesabı seçin.');
  }
  return { currency: input.currency, customerId: input.customerId, counterpartId: input.counterpartId, type: input.type, side: input.side,
    date, amount, description: input.description.trim() };
}

export function recordCustomerVoucher(db: DatabaseState, tenantId: string, userId: string, input: CustomerVoucherInput): CurrentTransaction {
  const findCard = (id: string) => {
    const card = db.customers.find(customer => customer.id === id && customer.tenantId === tenantId && !customer.deletedAt);
    if (!card) throw new CustomerVoucherError(404, 'Cari hesap bulunamadı.');
    if (card.active === false || card.status === 'PASSIVE') throw new CustomerVoucherError(409, 'Fiş yalnızca aktif cari hesaplara kaydedilebilir.');
    return card;
  };
  const customer = findCard(input.customerId);
  const counterpart = input.counterpartId ? findCard(input.counterpartId) : undefined;
  if (counterpart && !input.currency && normalizeCurrency(customer.currency) !== normalizeCurrency(counterpart.currency)) {
    throw new CustomerVoucherError(409, 'Virman için iki cari hesabın para birimi aynı olmalı.');
  }

  const owned = ownedFields(tenantId);
  const now = new Date().toISOString();
  const preserveLegacyOpening = (card: Customer) => {
    const current = db.currentTransactions.filter(row => row.customerId === card.id && (row.tenantId || row.companyId) === tenantId);
    const legacy = (db.accountTransactions ?? []).filter(row => row.tenantId === tenantId && row.customerId === card.id &&
      row.transactionType === 'OPENING' && !row.isCancelled && (row.debit > 0 || row.credit > 0));
    const existingOpening = current.some(row => isOpeningVoucher(row.documentType || '') || row.transactionType === 'OPENING' ||
      legacy.some(entry => !!entry.documentNo && entry.documentNo === row.documentNo));
    if (card.id === customer.id && isOpeningVoucher(input.type) && (existingOpening || legacy.length)) {
      throw new CustomerVoucherError(409, 'Bu cari hesabın açılış veya devir fişi zaten kayıtlı.');
    }
    if (existingOpening) return;
    // Önceki API açılışı ayrı deftere yazıyordu. Sonraki bakiye hesabında aynı açılış bir kez yer almalı.
    for (const entry of legacy) {
      db.currentTransactions.push({ ...owned, id: randomUUID(), customerId: card.id, customerCode: card.code, customerTitle: card.title,
        documentNo: entry.documentNo || `DEVIR-${card.code}`, documentType: 'OPENING_BALANCE', date: entry.date, description: entry.description,
        debit: entry.debit || 0, credit: entry.credit || 0, balance: 0, userId, createdAt: entry.createdAt || now });
    }
  };
  preserveLegacyOpening(customer);
  if (counterpart) preserveLegacyOpening(counterpart);

  assertPeriodOpen(db, tenantId, input.date);
  const documentNo = storage.nextSequenceInTransaction(db, 'CAR_VOUCHER');
  const addMovement = (card: Customer, side: CustomerVoucherSide, other?: Customer): CurrentTransaction => {
    const description = [customerVoucherLabels[input.type], other && `${other.code} · ${other.title}`, input.description].filter(Boolean).join(' · ');
    const movement: CurrentTransaction = { ...owned, id: randomUUID(), documentNo, documentType: input.type, date: input.date,
      customerId: card.id, customerCode: card.code, customerTitle: card.title, debit: side === 'DEBIT' ? input.amount : 0,
      currency: input.currency || normalizeCurrency(card.currency),
      credit: side === 'CREDIT' ? input.amount : 0, description, balance: 0, userId, createdAt: now };
    db.currentTransactions.push(movement);
    return movement;
  };
  const movement = addMovement(customer, input.side, counterpart);
  if (counterpart) addMovement(counterpart, input.side === 'DEBIT' ? 'CREDIT' : 'DEBIT', customer);
  return movement;
}
