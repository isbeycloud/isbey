/**
 * İŞBEY CLOUD — PLAN KATALOĞU EŞİTLEME (2026-12-23, karar D1)
 * ===========================================================================
 * Kullanıcı kararı: "Planları eşitle, `subscriptionPlans` ana kaynak olsun."
 *
 * SORUN: İki ayrı plan koleksiyonu vardı:
 *   • `db.plans`             → PlanCatalogItem[]  (companiess.ts + services.ts)
 *   • `db.subscriptionPlans` → SubscriptionPlan[] (e-belge, abonelik, SaaS)
 * Aynı "STARTER/PRO/ENTERPRISE" paketleri iki yerde AYRI fiyat/limit taşıyordu
 * (ör. plans: STARTER 950 TL, subscriptionPlans: STARTER 390 TL; `plans`de
 * `includedServices`, `subscriptionPlans`de `activeModules`). Faturalandırma,
 * şirket açılışında "hangi servisler", abonelik süresini/limitini iki farklı
 * değerden okuyabiliyordu.
 *
 * KARAR: Tek kanonik kaynak `subscriptionPlans`. `db.plans` YALNIZ türetilmiş
 * görünümdür: `syncPlanCatalog` onu `subscriptionPlans`ten üretir; şekil
 * korunur (code/name/includedServices/monthlyPrice... okunabilir). Böylece:
 *   - `companies.ts` şirket açılışında servisleri kanonik kaynaktan okur.
 *   - `services.ts` (admin/services/plans) yazmaları `subscriptionPlans`'e
 *     da yansır (tek yazma yolu).
 *
 * SAF FONKSİYONLAR test için ayrı: `derivePlanCatalog`, `syncPlanCatalogInDraft`.
 */
import type { DatabaseState, PlanCatalogItem, SubscriptionPlan, TenantPlan } from '../db/schema';

/** `SubscriptionPlan.activeModules` → `PlanCatalogItem.includedServices` (birebir aynı kodlar). */
function includedServicesOf(plan: SubscriptionPlan): string[] {
  if (Array.isArray(plan.activeModules) && plan.activeModules.length > 0) return [...plan.activeModules];
  if (Array.isArray((plan as any).includedServices)) return [...(plan as any).includedServices];
  return [];
}

/** Bir `SubscriptionPlan`dan `PlanCatalogItem` görünümü üretir (şekil tek yerde). */
export function derivePlanItem(plan: SubscriptionPlan): PlanCatalogItem {
  return {
    id: plan.id,
    code: (plan.slug || '').toUpperCase() as TenantPlan,
    name: plan.name,
    description: plan.description || '',
    monthlyPrice: Number(plan.monthlyPrice) || 0,
    annualPrice: Number(plan.yearlyPrice) || 0,
    maxUsers: Number(plan.maxUsers) || 0,
    maxBranches: Number(plan.maxCompanies) || 0,
    maxWarehouses: Number(plan.maxCompanies) || 0,
    maxInvoicesPerMonth: Number(plan.maxInvoicesPerMonth) || 0,
    storageLimitMb: Number(plan.storageLimitMb) || 0,
    includedServices: includedServicesOf(plan),
    ...(plan.isPopular ? { isPopular: true } : {}),
  };
}

/**
 * `subscriptionPlans`ten `plans` kataloğunu TÜRETİR (kanonik kaynaktan).
 * Eski kayıtta yalnız `plans` dolu, `subscriptionPlans` boş olabilir — o
 * hâlde `subscriptionPlans` doldurulmaz (kanonik kaynak olduğu için ona
 * dokunulmaz); yalnız eşleşen `plans` öğeleri kanonikle değiştirilir.
 * Sıralama: `displayOrder` → id.
 */
export function derivePlanCatalog(subscriptionPlans: SubscriptionPlan[] | undefined): PlanCatalogItem[] {
  const list = (subscriptionPlans || []).slice().sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0));
  return list.map(derivePlanItem);
}

/**
 * Bir draft üzerinde `plans` görünümünü kanonik `subscriptionPlans`le EŞİTLER.
 * `subscriptionPlans` boşsa DOKUNMAZ (eski DB'deki tek koleksiyonlu veri
 * kaybolmasın). Aksi hâlde `plans` = türetilmiş katalog.
 */
export function syncPlanCatalogInDraft(db: DatabaseState): boolean {
  if (!Array.isArray(db.subscriptionPlans) || db.subscriptionPlans.length === 0) return false;
  const derived = derivePlanCatalog(db.subscriptionPlans);
  db.plans = derived;
  return true;
}

/**
 * `db.plans` (eski uç) yazmasını kanonik `subscriptionPlans`e UYGULAR.
 * Admin/services/plans POST'undaki bir paket güncellemesi iki koleksiyonda
 * farklı kalmamalı: kanonik kayıt güncellenir. Eski `plan` verilirse yeni
 * `SubscriptionPlan` oluşturulur (`slug`, `status`, dönem alanları varsayılan).
 */
export function upsertSubscriptionPlanFromCatalog(
  db: DatabaseState,
  input: Partial<PlanCatalogItem> & { id?: string; code?: string },
): SubscriptionPlan {
  if (!Array.isArray(db.subscriptionPlans)) db.subscriptionPlans = [];
  const code = String(input.code || input.id || '').trim();
  const existing = db.subscriptionPlans.find(
    p => (input.id && p.id === input.id) || (code && String(p.slug).toUpperCase() === code.toUpperCase()),
  );
  if (existing) {
    if (input.name) existing.name = input.name;
    if (input.description !== undefined) existing.description = input.description;
    if (input.monthlyPrice !== undefined) existing.monthlyPrice = Number(input.monthlyPrice) || 0;
    if (input.annualPrice !== undefined) existing.yearlyPrice = Number(input.annualPrice) || 0;
    if (input.maxUsers !== undefined) existing.maxUsers = Number(input.maxUsers) || 0;
    if (input.maxInvoicesPerMonth !== undefined) existing.maxInvoicesPerMonth = Number(input.maxInvoicesPerMonth) || 0;
    if (input.storageLimitMb !== undefined) existing.storageLimitMb = Number(input.storageLimitMb) || 0;
    if (Array.isArray(input.includedServices)) existing.activeModules = [...input.includedServices];
    existing.updatedAt = new Date().toISOString();
    return existing;
  }
  const now = new Date().toISOString();
  const created: SubscriptionPlan = {
    id: input.id || `plan-${Date.now()}`,
    name: input.name || code || 'Yeni Paket',
    slug: (code || 'STARTER').toUpperCase(),
    description: input.description || '',
    monthlyPrice: Number(input.monthlyPrice) || 0,
    yearlyPrice: Number(input.annualPrice) || 0,
    currency: 'TRY',
    trialDays: 14,
    status: 'ACTIVE',
    displayOrder: (db.subscriptionPlans.length || 0) + 1,
    maxUsers: Number(input.maxUsers) || 5,
    maxCompanies: Number(input.maxBranches) || 1,
    maxProducts: 0,
    maxCustomers: 0,
    maxInvoicesPerMonth: Number(input.maxInvoicesPerMonth) || 1000,
    includedCredits: 0,
    storageLimitMb: Number(input.storageLimitMb) || 2048,
    activeModules: Array.isArray(input.includedServices) ? [...input.includedServices] : [],
    createdAt: now,
    updatedAt: now,
  };
  db.subscriptionPlans.push(created);
  return created;
}
