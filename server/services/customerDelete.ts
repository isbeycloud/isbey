/**
 * İŞBEY CLOUD — CARİ SİLME / PASİFE ALMA KURALI (2026-12-22)
 * ===========================================================================
 * Kullanıcı kuralı (birebir):
 *   "cari hesap işlem yoksa direkt silinsin, işlem varsa devre dışı bırak"
 *
 * Yani silme kararı KULLANICIYA SORULMAZ:
 *   • Cariye ait HİÇ cari hareketi yoksa  → direkt silinir (soft delete:
 *     `deletedAt` + `active=false`; kayıt diskte kalır ama hiçbir listede
 *     görünmez ve yeni belgeye seçilemez).
 *   • En az bir cari hareketi varsa       → DEVRE DIŞI bırakılır
 *     (`active=false`, `status='PASSIVE'`; `deletedAt` YAZILMAZ — kart
 *     geçmişiyle birlikte korunur).
 *
 * ⚠️ NEDEN SESSİZ SİLME YASAK: Cariye bağlı fatura/ekstre/çek varsa kaydı
 * silmek geçmiş belgeleri "sahipsiz" bırakır; ekstre ve mutabakat tutmaz.
 * Bu yüzden hareket varsa silme DEĞİL pasife alma yapılır ve sonuç açıkça
 * söylenir (`mode: 'DELETED' | 'DEACTIVATED'`).
 *
 * Hareket kaynağı olarak YALNIZ gerçek cari hareketleri sayılır:
 *   - `currentTransactions` (cari hareket — borç/alacak)
 *   - `accountTransactions` (muhasebe/cari fişleri)
 * Fatura/teklif/çek gibi cari bakiyeyi etkilemeyen taslak belgeler silmeyi
 * engellemez; ancak cari hareketi üretmiş her belge zaten `currentTransactions`
 * içinde görünür.
 *
 * SAF DEĞİL: yalnız `runTransaction` içinde çağrılır; storage'a kendisi yazmaz.
 */
import type { Customer, DatabaseState } from '../db/schema';
import { isOwnedBy } from '../security/tenantOwnership';

export interface CustomerDeleteResult {
  /** 'DELETED' = hiç hareket yok, doğrudan silindi. 'DEACTIVATED' = hareket var, pasife alındı. */
  mode: 'DELETED' | 'DEACTIVATED';
  /** Kartın son hâli (güncellenmiş kopya). */
  customer: Customer;
  /** Bilgilendirme mesajı — kullanıcıya AYNEN gösterilir. */
  message: string;
  /** Hareket varsa sayısı (bilgi amaçlı). */
  movementCount: number;
}

/** Tenant'a ait cari kartını bulur (silmeyi bekleyen kayıt — `deletedAt` varsa bulunmaz). */
export function findCustomerForDelete(db: DatabaseState, customerId: string, tenantId: string): Customer | undefined {
  return (db.customers || []).find(
    c => c.id === customerId &&
      isOwnedBy(c, tenantId) &&
      !c.deletedAt
  );
}

/**
 * Cari kartına bağlı GERÇEK carî hareketi var mı? Varsa sayısını döner.
 * `currentTransactions` + `accountTransactions` (iptal edilmemişler) taranır.
 */
export function countCustomerMovements(db: DatabaseState, customerId: string, tenantId: string): number {
  let count = 0;
  for (const t of db.currentTransactions || []) {
    if (t.customerId !== customerId) continue;
    if (!isOwnedBy(t as { tenantId?: string; companyId?: string }, tenantId)) continue;
    count++;
  }
  for (const t of db.accountTransactions || []) {
    if (t.customerId !== customerId) continue;
    if (!isOwnedBy(t as { tenantId?: string; companyId?: string }, tenantId)) continue;
    if (t.isCancelled) continue;
    count++;
  }
  return count;
}

/**
 * Kullanıcı kuralını uygular: hareket yoksa direkt sil, varsa devre dışı bırak.
 * `db` çağıranın transaction draft'ıdır (yalnız bu nesne üzerinde çalışır).
 */
export function applyCustomerDelete(
  db: DatabaseState,
  customer: Customer,
  tenantId: string,
  deletedBy: string,
  now: string = new Date().toISOString(),
): CustomerDeleteResult {
  const movementCount = countCustomerMovements(db, customer.id, tenantId);
  if (movementCount > 0) {
    // Hareket var → devre dışı bırak. Kayıt geçmişiyle korunur.
    customer.active = false;
    customer.status = 'PASSIVE';
    customer.updatedAt = now;
    return {
      mode: 'DEACTIVATED',
      customer,
      movementCount,
      message: `${customer.title} carisine ait ${movementCount} cari hareket var; kart silinmedi, devre dışı bırakıldı. Geçmiş kayıtlar korunur.`,
    };
  }
  // Hareket yok → doğrudan silinir (soft delete; listede ve seçimlerde görünmez).
  customer.deletedAt = now;
  customer.deletedBy = deletedBy;
  customer.active = false;
  customer.status = 'PASSIVE';
  customer.updatedAt = now;
  return {
    mode: 'DELETED',
    customer,
    movementCount: 0,
    message: `${customer.title} carisinin hareketi olmadığından doğrudan silindi.`,
  };
}
