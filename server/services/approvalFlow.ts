/**
 * İŞBEY CLOUD — ONAY AKIŞI (2026-12-17 — Logo Cloud "Bildirim ve Onay Yönetimi" uyarlaması)
 * ============================================================================
 * Var olan `approvalRules` / `approvalRequests` altyapısını kural tabanlı bir
 * akışa bağlar:
 *   - KURAL: belge türü (INVOICE/EXPENSE/COLLECTION/PAYMENT/PURCHASE_ORDER) +
 *     tutar aralığı [minAmount, maxAmount] → onaycı rolü (MANAGER /
 *     GENERAL_MANAGER / OWNER / ACCOUNTANT) + sıra (approvalOrder) + aktiflik.
 *   - EŞLEŞME: `matchApprovalRules(db, tenantId, documentType, amount)`:
 *     aktif kurallardan tutara uyanı, `approvalOrder` küçükten büyüğe sıralı
 *     döndürür. Kural yoksa `{ required: false }` — akış serbesttir (eski
 *     davranış birebir korunur).
 *   - KAPI: `assertDocumentApproved(db, tenantId, documentType, amount, approvalRequestId)`:
 *     kural eşleşiyorsa, o belge için APPROVED bir onay talebi yoksa AÇIK hata
 *     (409 APPROVAL_REQUIRED) verir. Kural yoksa hiçbir şey istemez.
 *   - TÜM fonksiyonlar SAF (storage'a yazmaz, ağa çıkmaz).
 *
 * NOT: Mevcut `ApprovalEngine` DEĞİŞMEDİ. Bu modül yalnız kural eşleştirme +
 * karar kapısı sağlar; talep/karar kaydı `ApprovalEngine` üzerinden yapılır.
 */

import type { ApprovalRequest, ApprovalRule, DatabaseState } from '../db/schema';

export type ApprovalDocumentType = ApprovalRule['documentType'];

export class ApprovalFlowError extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message); }
}

export const APPROVAL_DOCUMENT_TYPES: ApprovalDocumentType[] = ['INVOICE', 'EXPENSE', 'COLLECTION', 'PAYMENT', 'PURCHASE_ORDER'];
export const APPROVAL_ROLES: ApprovalRule['approverRole'][] = ['MANAGER', 'GENERAL_MANAGER', 'OWNER', 'ACCOUNTANT'];

function owned(r: { tenantId?: string }, tenantId: string): boolean {
  return (r.tenantId || '') === tenantId || (!r.tenantId && tenantId === 'tnt-isbey');
}

export interface ApprovalMatchResult {
  /** Kural eşleşti mi? false = bu belge için onay zorunlu değil. */
  required: boolean;
  /** Eşleşen kurallar (approvalOrder sırasıyla). */
  rules: ApprovalRule[];
  /** İlk (en düşük sıralı) kuraldan gelen beklenen onaycı rolü. */
  requiredRole?: ApprovalRule['approverRole'];
}

/** Tutara uyan, aktif kuralları sırayla döndürür. Kural yoksa required=false. */
export function matchApprovalRules(
  db: Pick<DatabaseState, 'approvalRules'>,
  tenantId: string,
  documentType: string,
  amount: number,
): ApprovalMatchResult {
  const amt = Number(amount);
  const rules = (db.approvalRules || [])
    .filter(r => owned(r, tenantId) && r.isActive !== false && r.documentType === documentType)
    .filter(r => Number.isFinite(amt) && amt >= Number(r.minAmount) && amt <= Number(r.maxAmount))
    .sort((a, b) => Number(a.approvalOrder || 0) - Number(b.approvalOrder || 0) || String(a.createdAt).localeCompare(String(b.createdAt)));
  return { required: rules.length > 0, rules, requiredRole: rules[0]?.approverRole };
}

/** Belge için APPROVED bir onay talebi var mı? (tenant + tür eşleşmeli) */
export function approvedRequestFor(
  db: Pick<DatabaseState, 'approvalRequests'>,
  tenantId: string,
  documentType: string,
  entityId: string | undefined,
  documentNo: string | undefined,
): ApprovalRequest | undefined {
  if (!entityId && !documentNo) return undefined;
  return (db.approvalRequests || []).find(r =>
    owned(r, tenantId) && r.status === 'APPROVED' && r.entityType === documentType
    && (entityId ? r.entityId === entityId : true)
    && (documentNo ? r.documentNo === documentNo : true));
}

/**
 * ONAY KAPISI: kural eşleşiyorsa belge için onaylanmış talep olmadan geçiş yok.
 * Kural yoksa no-op.
 *  - `approvalRequestId` verilmişse: o talep bu firmaya ait, entityType eşleşiyor
 *    ve durumu APPROVED mı? (en kesin yol)
 *  - verilmemişse: aynı türde, entityId/documentNo eşleşen APPROVED talep aranır.
 */
export function assertDocumentApproved(
  db: Pick<DatabaseState, 'approvalRules' | 'approvalRequests'>,
  tenantId: string,
  documentType: string,
  amount: number,
  document: { approvalRequestId?: string; entityId?: string; documentNo?: string },
): void {
  const match = matchApprovalRules(db, tenantId, documentType, amount);
  if (!match.required) return;
  let approved: ApprovalRequest | undefined;
  if (document.approvalRequestId) {
    const byId = (db.approvalRequests || []).find(r => r.id === document.approvalRequestId && owned(r, tenantId));
    approved = byId && byId.status === 'APPROVED' && byId.entityType === documentType ? byId : undefined;
  } else {
    approved = approvedRequestFor(db, tenantId, documentType, document.entityId, document.documentNo);
  }
  const isOrderOrMoneyMovement = documentType === 'PURCHASE_ORDER' || documentType === 'COLLECTION' || documentType === 'PAYMENT';
  if (!approved || (isOrderOrMoneyMovement && (approved.amount == null
    || Math.round(Number(approved.amount) * 100) !== Math.round(amount * 100)))) {
    throw new ApprovalFlowError(409, 'APPROVAL_REQUIRED',
      `Bu belge (${document.documentNo || document.entityId || ''}) için onay gerekiyor (gereken onaycı: ${match.requiredRole || 'yönetici'}). Önce onay merkezinden onay alın.`);
  }
}

export interface ApprovalRuleInput {
  documentType?: unknown; minAmount?: unknown; maxAmount?: unknown;
  approverRole?: unknown; approvalOrder?: unknown; isActive?: unknown;
}

/** Kural girdisi doğrulama (saf). */
export function validateApprovalRuleInput(value: ApprovalRuleInput): { ok: boolean; message?: string;
  normalized?: { documentType: ApprovalDocumentType; minAmount: number; maxAmount: number; approverRole: ApprovalRule['approverRole']; approvalOrder: number; isActive: boolean } } {
  const documentType = value?.documentType as ApprovalDocumentType;
  if (!APPROVAL_DOCUMENT_TYPES.includes(documentType)) return { ok: false, message: `Belge türü şunlardan biri olmalı: ${APPROVAL_DOCUMENT_TYPES.join(', ')}.` };
  const minAmount = Number(value?.minAmount);
  const maxAmount = Number(value?.maxAmount);
  if (!Number.isFinite(minAmount) || minAmount < 0) return { ok: false, message: 'Alt tutar negatif olmayan bir sayı olmalıdır.' };
  if (!Number.isFinite(maxAmount) || maxAmount <= 0) return { ok: false, message: 'Üst tutar 0’dan büyük bir sayı olmalıdır.' };
  if (maxAmount < minAmount) return { ok: false, message: 'Üst tutar alt tutardan küçük olamaz.' };
  const approverRole = value?.approverRole as ApprovalRule['approverRole'];
  if (!APPROVAL_ROLES.includes(approverRole)) return { ok: false, message: `Onaycı rolü şunlardan biri olmalı: ${APPROVAL_ROLES.join(', ')}.` };
  const order = value?.approvalOrder === undefined ? 1 : Number(value.approvalOrder);
  if (!Number.isInteger(order) || order < 1 || order > 99) return { ok: false, message: 'Sıra 1-99 arasında tam sayı olmalıdır.' };
  const isActive = value?.isActive !== false;
  return { ok: true, normalized: { documentType, minAmount, maxAmount, approverRole, approvalOrder: order, isActive } };
}
