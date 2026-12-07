/**
 * BANKA EKSTRESİ — ONAYLI YAZMA (2026-12-07)
 * ==========================================
 * `planStatementImport` planını YAZAR. Karar vermez: hangi satırın yazılacağı
 * önizlemede (`state === 'ready'`) belirlenmiştir; burada yalnız uygulanır.
 *
 * HER SATIR KENDİ TRANSACTION'INDA yazılır ve transaction içinde mükerrer
 * kontrolü YENİDEN yapılır. Böylece iki kullanıcı aynı ekstreyi aynı anda
 * onaylarsa ikinci kayıt oluşmaz (yarış koşulu kapanır) ve bir satırın hatası
 * diğerlerini geri almaz — hata satır bazında raporlanır.
 *
 * CARİ FİŞİ: `recordCustomerVoucher` kullanılır (yetkili defter
 * `currentTransactions`). Banka hareketi ayrı kayıttır; iki kayıt AYNI
 * transaction'da yazılır ki yarım kalan durum oluşmasın.
 */
import type { BankAccount, DatabaseState } from '../../db/schema';
import { storage } from '../../db/storage';
import { isOwnedBy } from '../../security/tenantOwnership';
import { recordCustomerVoucher } from '../customerVoucher';
import { normalizeCurrency } from '../../../src/utils/financeCurrency';
import { markRow } from './importJob';
import {
  bankTransactionStatementKey, buildBankTransaction, buildOpeningTransaction, statementRowKey,
  type StatementImportPreview, type StatementImportPreviewRow,
} from './statementImport';

const CARI_FISI_TURLERI = new Set(['TRANSFER_IN', 'TRANSFER_OUT', 'POS_COLLECTION', 'CHEQUE']);
const existingMovementMessage = 'Bu hareket aynı hesapta onaylanan adette zaten kayıtlı.';

export interface StatementApplyResult {
  written: Array<{ line: number; bankTransactionId: string; documentNo: string; voucherId?: string; voucherDocumentNo?: string }>;
  skipped: Array<{ line: number; message: string }>;
  failed: Array<{ line: number; message: string }>;
  opening?: { bankTransactionId: string; minor: number };
}

function accountOf(db: DatabaseState, tenantId: string, bankAccountId: string): BankAccount | undefined {
  return (db.bankAccounts || []).find(b => b.id === bankAccountId && isOwnedBy(b, tenantId));
}

function requestedOccurrenceExists(db: DatabaseState, bankAccountId: string, line: StatementImportPreviewRow): boolean {
  const key = statementRowKey(line);
  let count = 0;
  for (const tx of db.bankTransactions || []) {
    if (tx.bankAccountId !== bankAccountId || tx.isCancelled || bankTransactionStatementKey(tx) !== key) continue;
    if (++count >= line.targetOccurrence!) return true;
  }
  return false;
}

/** Cari fişi yönü: giriş = tahsilat (alacak), çıkış = ödeme (borç). */
export function voucherFor(line: StatementImportPreviewRow): { type: 'DEBIT_VOUCHER' | 'CREDIT_VOUCHER'; side: 'DEBIT' | 'CREDIT' } | null {
  if (!line.customerMatched || !line.matchedCustomerId || !CARI_FISI_TURLERI.has(line.kind)) return null;
  if (line.direction === 'IN') return { type: 'CREDIT_VOUCHER', side: 'CREDIT' };
  if (line.direction === 'OUT') return { type: 'DEBIT_VOUCHER', side: 'DEBIT' };
  return null;
}

export interface StatementApplyInput {
  tenantId: string;
  userId: string;
  username: string;
  bankAccountId: string;
  accountCurrency: string;
  jobId: string;
  transferDate: string;
  preview: StatementImportPreview;
  writeOpeningBalance?: boolean;
}

export async function applyStatementImport(input: StatementApplyInput): Promise<StatementApplyResult> {
  const { tenantId, bankAccountId, preview, userId, username } = input;
  const result: StatementApplyResult = { written: [], skipped: [], failed: [] };

  const yazilacak = preview.rows.filter(r => r.state === 'ready');

  /**
   * ⚠️ AÇILIŞ ÖNCE YAZILIR. Ekstre açılışı, ilk satırdan ÖNCEKİ bakiyedir;
   * satırlar yazıldıktan sonra "hesapta hareket var" kapısı açılışı reddederdi
   * (ölçüldü: açılış hiç yazılmıyordu). Sıra bu yüzden burada sabittir.
   */
  if (input.writeOpeningBalance && preview.openingBalance.writable && preview.openingBalance.minor !== null) {
    try {
      const yazildi = await storage.runTransaction(draft => {
        const account = accountOf(draft, tenantId, bankAccountId);
        if (!account) throw new Error('Banka hesabı bulunamadı.');
        if (normalizeCurrency(account.currency) !== input.accountCurrency) throw new Error('Banka hesabının para birimi değişti.');
        const hareketVar = (draft.bankTransactions || []).some(t => t.bankAccountId === bankAccountId && !t.isCancelled);
        if (hareketVar) throw new Error('Hesapta kayıtlı hareket var; açılış bakiyesi ikinci kez yazılmaz.');
        const documentNo = storage.nextSequenceInTransaction(draft, 'BANK_TX');
        const tx = buildOpeningTransaction({
          tenantId, account, minor: preview.openingBalance.minor!, date: input.transferDate, documentNo, userId, username,
        });
        draft.bankTransactions.push(tx);
        storage.addAuditLog({
          tenantId, userId, username, action: 'CREATE', module: 'BANK', documentNo, ipAddress: '',
          details: `Ekstre aktarımı · açılış bakiyesi ${(preview.openingBalance.minor! / 100).toFixed(2)} ${account.currency}`,
        });
        return tx;
      });
      result.opening = { bankTransactionId: yazildi.id, minor: preview.openingBalance.minor };
    } catch (error) {
      result.failed.push({
        line: 0,
        message: `Açılış bakiyesi yazılamadı: ${error instanceof Error ? error.message : 'bilinmeyen hata'}`,
      });
    }
  }

  for (const line of yazilacak) {
    try {
      const yazildi = await storage.runTransaction(async draft => {
        const account = accountOf(draft, tenantId, bankAccountId);
        if (!account) throw new Error('Banka hesabı bulunamadı veya bu firmaya ait değil.');
        if (normalizeCurrency(account.currency) !== line.currency) throw new Error('Banka hesabının para birimi değişti.');
        if (requestedOccurrenceExists(draft, bankAccountId, line)) {
          await markRow({ tenantId, jobId: input.jobId, key: line.key, status: 'SKIPPED', message: existingMovementMessage });
          return null;
        }

        const cari = line.matchedCustomerId
          ? draft.customers.find(c => c.id === line.matchedCustomerId && c.tenantId === tenantId && !c.deletedAt)
          : undefined;
        if (line.matchedCustomerId && (!cari || normalizeCurrency(cari.currency) !== line.currency)) {
          throw new Error('Eşleşen cari veya para birimi değişti. Bu satırı yeniden önizleyin.');
        }

        const documentNo = storage.nextSequenceInTransaction(draft, 'BANK_TX');
        const bankTx = buildBankTransaction({
          tenantId, draft, account, line, documentNo, userId, username,
          description: line.description || `Ekstre aktarımı · ${line.kind}`,
          customer: cari ? { id: cari.id, title: cari.title } : undefined,
        });
        draft.bankTransactions.push(bankTx);

        // ── Cari fişi — YETKİLİ DEFTER (`currentTransactions`) ──
        let voucher: { id: string; documentNo: string } | undefined;
        const yon = voucherFor({ ...line, customerMatched: !!cari });
        if (cari && yon) {
          const row = recordCustomerVoucher(draft, tenantId, userId, {
            customerId: cari.id,
            type: yon.type,
            side: yon.side,
            date: line.date!,
            amount: (line.amountMinor ?? 0) / 100,
            description: `Banka ekstresi · ${documentNo} · ${line.description || line.kind}`.slice(0, 300),
          });
          voucher = { id: row.id, documentNo: row.documentNo };
        }

        storage.addAuditLog({
          tenantId, userId, username, action: 'CREATE', module: 'BANK',
          documentNo, ipAddress: '',
          details: `Ekstre aktarımı · satır ${line.line} · ${line.kind} · ${line.direction} `
            + `${((line.amountMinor ?? 0) / 100).toFixed(2)} ${line.currency}`
            + (cari ? ` · cari ${cari.code}` : ' · cari eşleşmedi')
            + (voucher ? ` · fiş ${voucher.documentNo}` : ''),
        });

        await markRow({ tenantId, jobId: input.jobId, key: line.key, status: 'WRITTEN' });
        return { bankTx, voucher };
      });

      if (!yazildi) {
        result.skipped.push({ line: line.line, message: existingMovementMessage });
        continue;
      }
      result.written.push({
        line: line.line,
        bankTransactionId: yazildi.bankTx.id,
        documentNo: yazildi.bankTx.documentNo || '',
        voucherId: yazildi.voucher?.id,
        voucherDocumentNo: yazildi.voucher?.documentNo,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Satır yazılamadı.';
      await markRow({ tenantId, jobId: input.jobId, key: line.key, status: 'FAILED', message });
      result.failed.push({ line: line.line, message });
    }
  }

  return result;
}
