import { randomUUID } from 'node:crypto';
import { storage } from '../db/storage';
import type { BankTransaction, CashTransaction, CurrentTransaction, Customer, DatabaseState, FieldCollection, FieldCollectionReceipt, FieldPaymentMethod } from '../db/schema';
import { bankAccountIdOf, cashRegisterIdOf, isOwnedBy, isOwnedByParent, ownedFields } from '../security/tenantOwnership';
import { normalizeCurrency } from './currencyCashRegister';
import { retailPaymentAccounts } from './retailPaymentAccounts';
// 2026-12-20: kural tabanlı onay kapısı — saha tahsilatı (COLLECTION) kuralı
// eşleşirse sabit 100.000 TL eşiği yerine kural geçerli olur (PENDING_APPROVAL).
import { matchApprovalRules } from './approvalFlow';

export interface CreateFieldCollectionParams {
  tenantId: string;
  customerId: string;
  userId: string;
  userName: string;
  amount: number;
  currency?: 'TRY' | 'USD' | 'EUR';
  paymentMethod: FieldPaymentMethod;
  collectionDate?: string;
  description?: string;
  latitude?: number;
  longitude?: number;
  locationAccuracy?: number;
  signatureFileUrl?: string;
  photoFileUrl?: string;
  clientTransactionId?: string;
  targetCashRegisterId?: string;
  targetBankAccountId?: string;
}

const methods: FieldPaymentMethod[] = ['CASH', 'CREDIT_CARD', 'BANK_TRANSFER', 'CHECK', 'PROMISSORY_NOTE'];

function getCustomer(db: DatabaseState, collection: Pick<FieldCollection, 'tenantId' | 'customerId' | 'currency'>) {
  const customer = db.customers.find(row => row.id === collection.customerId && isOwnedBy(row, collection.tenantId) && !row.deletedAt);
  if (!customer) throw new Error('Tahsilat yapılacak müşteri bulunamadı.');
  if (normalizeCurrency(customer.currency) !== collection.currency) throw new Error('Tahsilatın para birimi cari kartla aynı olmalıdır.');
  return customer;
}

function resolveAccount(db: DatabaseState, collection: FieldCollection, actorId: string) {
  const { tenantId, currency, paymentMethod } = collection;
  const accounts = retailPaymentAccounts(db, tenantId, collection.userId, currency);
  const approver = actorId === collection.userId ? accounts : retailPaymentAccounts(db, tenantId, actorId, currency);
  if (paymentMethod === 'CASH') {
    const owned = accounts.cashRegisters.filter(row => approver.cashRegisters.some(account => account.id === row.id));
    const account = collection.targetCashRegisterId ? owned.find(row => row.id === collection.targetCashRegisterId) : owned.find(row => row.isDefault) ?? owned[0];
    if (!account) throw new Error('Bu firma ve para birimi için kullanılabilir bir kasa seçin.');
    collection.targetCashRegisterId = account.id;
    return { cash: account };
  }
  if (paymentMethod === 'BANK_TRANSFER' || paymentMethod === 'CREDIT_CARD') {
    const owned = accounts.bankAccounts.filter(row => approver.bankAccounts.some(account => account.id === row.id));
    const account = collection.targetBankAccountId ? owned.find(row => row.id === collection.targetBankAccountId) : owned.find(row => row.isDefault) ?? owned[0];
    if (!account) throw new Error('Bu firma ve para birimi için kullanılabilir bir banka hesabı seçin.');
    collection.targetBankAccountId = account.id;
    return { bank: account };
  }
  return {};
}

function postCollection(db: DatabaseState, collection: FieldCollection, customer: Customer, actorId: string, now: string, account: ReturnType<typeof resolveAccount>) {
  const { tenantId, id, collectionNumber, collectionDate, amount, currency, paymentMethod, userName } = collection;
  const description = `Saha tahsilatı (${paymentMethod}) · ${userName} · ${collection.description || ''}`;
  const entry = {
    ...ownedFields(tenantId), documentNo: collectionNumber, date: collectionDate, customerId: customer.id,
    customerTitle: customer.title, description, userId: actorId, createdAt: now,
  };
  const current: CurrentTransaction = {
    ...entry, id: randomUUID(), customerCode: customer.code, documentType: 'COLLECTION', transactionType: 'TAHSILAT',
    debit: 0, credit: amount, balance: 0, paymentMethod, maturityDate: collectionDate, dueDate: collectionDate,
  };
  db.currentTransactions.push(current);
  collection.currentTransactionId = current.id;
  const financial = {
    ...entry, id: randomUUID(), relatedDocumentId: id, relatedAccountTxId: current.id, direction: 'IN' as const,
    category: 'SAHA_TAHSILAT', amount, currency,
  };
  if (account.cash) {
    db.cashTransactions.push({ ...financial, cashRegisterId: account.cash.id, cashRegisterName: account.cash.name, type: 'COLLECTION' });
    collection.cashTransactionId = financial.id;
  }
  if (account.bank) {
    db.bankTransactions.push({ ...financial, bankAccountId: account.bank.id, bankAccountName: account.bank.accountName,
      type: paymentMethod === 'CREDIT_CARD' ? 'POS_COLLECTION' : 'HAVALE_EFT_IN' });
    collection.bankTransactionId = financial.id;
  }
}
function reverseCollection(db: DatabaseState, collection: FieldCollection, actorId: string, now: string, reason: string) {
  const { tenantId, id, collectionNumber, customerId } = collection;
  const current = db.currentTransactions.find(row => row.id === collection.currentTransactionId &&
    row.customerId === customerId && isOwnedByParent(row, tenantId, db.customers, () => row.customerId));
  const date = now.slice(0, 10);
  const reversal = {
    ...ownedFields(tenantId), documentNo: collectionNumber, date, userId: actorId,
    description: `Saha tahsilatı iptali · ${reason}`, createdAt: now,
  };
  const reverseCurrent = current && { ...current, ...reversal, id: randomUUID(), documentType: 'PAYMENT' as const,
    transactionType: 'IPTAL', debit: current.credit, debt: undefined, credit: 0, balance: 0, maturityDate: date, dueDate: date };
  if (reverseCurrent) db.currentTransactions.push(reverseCurrent);

  // Eski kayıtlar belge bağlantısı taşımayabilir. Yalnız ilgili yöntem, cari,
  // firma ve tahsilat numarasıyla doğrulanabilen eski hareket geri alınır.
  const matches = (row: CashTransaction | BankTransaction, originalId?: string) =>
    !row.isCancelled && row.customerId === customerId && row.direction !== 'OUT' &&
    (row.relatedDocumentId ? row.relatedDocumentId === id : originalId ? row.id === originalId :
      row.documentNo === collectionNumber && row.type === 'INCOME' &&
      ['SAHA_TAHSILAT', 'HAVALE_EFT', 'POS_TAHSILAT'].includes(row.category || ''));
  const financial = { ...reversal, id: randomUUID(), relatedDocumentId: id, relatedAccountTxId: reverseCurrent?.id,
    direction: 'OUT' as const, category: 'SAHA_TAHSILAT_IPTAL' };
  if (collection.paymentMethod === 'CASH') {
    const original = db.cashTransactions.find(row => matches(row, collection.cashTransactionId) &&
      isOwnedByParent(row, tenantId, db.cashRegisters, cashRegisterIdOf) &&
      db.cashRegisters.some(account => account.id === row.cashRegisterId && isOwnedBy(account, tenantId)));
    if (original) {
      original.direction = 'IN';
      db.cashTransactions.push({ ...original, ...financial, type: 'PAYMENT' });
    }
  }
  if (collection.paymentMethod === 'BANK_TRANSFER' || collection.paymentMethod === 'CREDIT_CARD') {
    const original = db.bankTransactions.find(row => matches(row, collection.bankTransactionId) &&
      isOwnedByParent(row, tenantId, db.bankAccounts, bankAccountIdOf) &&
      db.bankAccounts.some(account => account.id === row.bankAccountId && isOwnedBy(account, tenantId)));
    if (original) {
      original.direction = 'IN';
      db.bankTransactions.push({ ...original, ...financial, type: 'HAVALE_EFT_OUT' });
    }
  }
}

function audit(collection: FieldCollection, userId: string, username: string, action: string, details: string) {
  storage.addAuditLog({ ...ownedFields(collection.tenantId), userId, username, action, module: 'SAHA_TAHSILAT',
    documentNo: collection.collectionNumber, ipAddress: '', details });
}

export class FieldCollectionService {
  static async createCollection(params: CreateFieldCollectionParams): Promise<{ collection: FieldCollection; receipt: FieldCollectionReceipt }> {
    const { tenantId, customerId, userId, userName, paymentMethod, currency = 'TRY', clientTransactionId = randomUUID() } = params;
    const minor = Math.round(params.amount * 100);
    if (!customerId || !Number.isFinite(params.amount) || !Number.isSafeInteger(minor) || minor <= 0 ||
      Math.abs(params.amount - minor / 100) > 1e-8 || !methods.includes(paymentMethod) || !['TRY', 'USD', 'EUR'].includes(currency)) {
      throw new Error('Geçerli bir cari, tutar, para birimi ve ödeme yöntemi girin.');
    }
    if (typeof clientTransactionId !== 'string' || !clientTransactionId.trim() || clientTransactionId.length > 128) {
      throw new Error('Geçersiz tahsilat işlem kimliği.');
    }
    return storage.runTransactionForTenant(tenantId, db => {
      db.fieldCollections ??= [];
      db.fieldCollectionReceipts ??= [];
      const existing = db.fieldCollections.find(row => row.tenantId === tenantId && row.clientTransactionId === clientTransactionId);
      if (existing) {
        if (existing.userId !== userId || existing.customerId !== customerId || existing.amount !== minor / 100 ||
          existing.currency !== currency || existing.paymentMethod !== paymentMethod) throw new Error('Tahsilat işlem kimliği başka bir kayıt için kullanılmış.');
        const receipt = db.fieldCollectionReceipts.find(row => row.collectionId === existing.id && row.tenantId === tenantId);
        if (!receipt) throw new Error('Tahsilat makbuzu bulunamadı.');
        return { collection: existing, receipt };
      }
      const customer = getCustomer(db, { tenantId, customerId, currency });
      const now = new Date().toISOString();
      const collectionDate = params.collectionDate || now.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(collectionDate) || !Number.isFinite(Date.parse(collectionDate)) ||
        new Date(collectionDate).toISOString().slice(0, 10) !== collectionDate) throw new Error('Geçerli bir tahsilat tarihi girin.');
      db.sequences.FIELD_COLLECTION ??= { prefix: 'THS', year: new Date().getFullYear(), lastNumber: 0, length: 6 };
      const collectionNumber = storage.nextSequenceInTransaction(db, 'FIELD_COLLECTION');
      const receiptNumber = collectionNumber.replace(/^[^-]+/, 'MAK');
      const amount = minor / 100;
      // 2026-12-20: kural tabanlı onay kapısı (İş B). COLLECTION kuralı eşleşiyorsa
      // sabit eşik DEVRE DIŞI; talep APPROVED olmadan tahsilat cari/kasaya YAZILMAZ
      // (PENDING_APPROVAL). Kural yoksa eski davranış birebir: <100.000 TL otomatik.
      const approvalRequired = matchApprovalRules(db, tenantId, 'COLLECTION', amount).required;
      const isApproved = approvalRequired ? false : amount < 100000;
      const hasLocation = typeof params.latitude === 'number' && Number.isFinite(params.latitude) && Math.abs(params.latitude) <= 90 &&
        typeof params.longitude === 'number' && Number.isFinite(params.longitude) && Math.abs(params.longitude) <= 180;
      const collection: FieldCollection = {
        ...ownedFields(tenantId), id: randomUUID(), collectionNumber, receiptNumber, customerId, customerTitle: customer.title,
        userId, userName, amount, currency, paymentMethod, collectionDate, description: params.description || 'Saha Tahsilatı',
        latitude: hasLocation ? params.latitude : undefined, longitude: hasLocation ? params.longitude : undefined,
        locationAccuracy: hasLocation && typeof params.locationAccuracy === 'number' && Number.isFinite(params.locationAccuracy) &&
          params.locationAccuracy >= 0 ? params.locationAccuracy : undefined,
        signatureFileUrl: params.signatureFileUrl, photoFileUrl: params.photoFileUrl,
        targetCashRegisterId: params.targetCashRegisterId, targetBankAccountId: params.targetBankAccountId,
        status: isApproved ? 'CONFIRMED' : 'PENDING_APPROVAL', isApproved,
        approvedBy: isApproved ? 'SYSTEM' : undefined, approvedAt: isApproved ? now : undefined,
        clientTransactionId, syncStatus: 'SYNCED', createdAt: now, updatedAt: now,
      };
      const account = resolveAccount(db, collection, userId);
      if (isApproved) postCollection(db, collection, customer, userId, now, account);
      const receipt: FieldCollectionReceipt = {
        id: randomUUID(), collectionId: collection.id, collectionNumber, receiptNumber, tenantId,
        companyTitle: db.tenants.find(row => row.id === tenantId)!.name, customerTitle: customer.title,
        amount, currency, paymentMethod, collectedBy: userName, signedAt: now, notes: collection.description, createdAt: now,
      };
      db.fieldCollections.push(collection);
      db.fieldCollectionReceipts.push(receipt);
      audit(collection, userId, userName, 'FIELD_COLLECTION_CREATED', `${customer.title} · ${amount} ${currency} · ${paymentMethod}`);
      return { collection, receipt };
    });
  }

  static async approveCollection(id: string, tenantId: string, actorId: string, username = actorId): Promise<FieldCollection> {
    return storage.runTransactionForTenant(tenantId, db => {
      const collection = db.fieldCollections?.find(row => row.id === id && row.tenantId === tenantId);
      if (!collection) throw new Error('Tahsilat kaydı bulunamadı.');
      if (collection.status !== 'PENDING_APPROVAL') throw new Error('Bu tahsilat onay bekleyen durumda değil.');
      const customer = getCustomer(db, collection);
      const account = resolveAccount(db, collection, actorId);
      const now = new Date().toISOString();
      postCollection(db, collection, customer, actorId, now, account);
      Object.assign(collection, { status: 'CONFIRMED', isApproved: true, approvedBy: username, approvedAt: now, updatedAt: now });
      audit(collection, actorId, username, 'FIELD_COLLECTION_APPROVED', 'Saha tahsilatı onaylandı.');
      return collection;
    });
  }

  static async cancelCollection(id: string, tenantId: string, reason: string, actorId: string, username = actorId): Promise<FieldCollection> {
    return storage.runTransactionForTenant(tenantId, db => {
      const collection = db.fieldCollections?.find(row => row.id === id && row.tenantId === tenantId);
      if (!collection) throw new Error('Tahsilat kaydı bulunamadı.');
      if (collection.status === 'CANCELLED') throw new Error('Bu tahsilat zaten iptal edilmiş.');
      const now = new Date().toISOString();
      if (collection.status === 'CONFIRMED') reverseCollection(db, collection, actorId, now, reason);
      Object.assign(collection, { status: 'CANCELLED', description: `[İPTAL: ${reason}] ${collection.description || ''}`, updatedAt: now });
      audit(collection, actorId, username, 'FIELD_COLLECTION_CANCELLED', reason);
      return collection;
    });
  }
}
