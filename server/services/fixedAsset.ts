/**
 * İŞBEY CLOUD — SABİT KIYMET / AMORTİSMAN (2026-12-17 — Logo Cloud uyarlaması)
 * ============================================================================
 * Logo Cloud Standard'daki "Sabit Kıymet" eklentisinin karşılığı: demirbaş
 * kaydı ve **doğrusal (eşit taksitli) amortisman** takvimi.
 *
 * - TASARIM: bu modül yalnız HESAPLAYICIdır. `AccountingLedger`'a fiş YAZMAZ,
 *   mevcut muhasebe/stok/KDV mantığına DOKUNMAZ. Kayıtlar opsiyonel
 *   `fixedAssets` koleksiyonunda tutulur; amortisman türetilir (saklanmaz).
 * - Amortisman: (maliyet − faydalı ömür sonu değer) / faydalı ömür (ay) →
 *   aylık; ay sayısı kısmi olabilir; son ay kalanı kapatır (yuvarlama farkı yok).
 * - Kıymet "DISPOSED" ise takvim, elden çıkış ayına kadar kesilir.
 */

import type { DatabaseState, FixedAsset, FixedAssetScheduleRow } from '../db/schema';
import { isOwnedBy } from '../security/tenantOwnership';

export const FIXED_ASSET_METHODS = ['STRAIGHT_LINE'] as const;
export type FixedAssetMethod = typeof FIXED_ASSET_METHODS[number];

export class FixedAssetError extends Error {
  constructor(public statusCode: number, public code: string, message: string) { super(message); }
}

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export function isRealDate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

const monthsBetween = (start: string, end: string): number => {
  const [sy, sm] = start.split('-').map(Number);
  const [ey, em] = end.split('-').map(Number);
  return (ey - sy) * 12 + (em - sm) + 1;
};

const addMonths = (date: string, months: number): string => {
  const [y, m, d] = date.split('-').map(Number);
  const nd = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(nd.getUTCFullYear(), nd.getUTCMonth() + 1, 0)).getUTCDate();
  nd.setUTCDate(Math.min(d, last));
  return nd.toISOString().slice(0, 10);
};

/** Girdi doğrulama (saf). */
export function validateFixedAssetInput(value: unknown): { ok: boolean; message?: string; normalized?: {
  name: string; category?: string; cost: number; salvageValue: number; usefulLifeMonths: number; acquiredAt: string; code?: string; method: FixedAssetMethod; notes?: string;
} } {
  const v = (value || {}) as Partial<FixedAsset>;
  const name = typeof v.name === 'string' ? v.name.trim() : '';
  if (!name || name.length > 200) return { ok: false, message: 'Demirbaş adı zorunludur (en fazla 200 karakter).' };
  const cost = Number(v.cost);
  if (!Number.isFinite(cost) || cost <= 0) return { ok: false, message: 'Maliyet 0’dan büyük bir sayı olmalıdır.' };
  const salvageValue = v.salvageValue === undefined ? 0 : Number(v.salvageValue);
  if (!Number.isFinite(salvageValue) || salvageValue < 0) return { ok: false, message: 'Hurda/kalıntı değer 0 veya pozitif olmalıdır.' };
  if (salvageValue >= cost) return { ok: false, message: 'Kalıntı değer maliyetten küçük olmalıdır.' };
  const life = Number(v.usefulLifeMonths);
  if (!Number.isInteger(life) || life < 1 || life > 600) return { ok: false, message: 'Faydalı ömür (ay) 1 ile 600 arasında tam sayı olmalıdır.' };
  if (!isRealDate(v.acquiredAt)) return { ok: false, message: 'Edinme tarihi YYYY-AA-GG biçiminde geçerli olmalıdır.' };
  const method = (v.method || 'STRAIGHT_LINE') as FixedAssetMethod;
  if (!FIXED_ASSET_METHODS.includes(method)) return { ok: false, message: 'Amortisman yöntemi STRAIGHT_LINE (doğrusal) olmalıdır.' };
  return {
    ok: true,
    normalized: {
      name, code: typeof v.code === 'string' ? v.code.trim().slice(0, 60) || undefined : undefined,
      category: typeof v.category === 'string' ? v.category.trim().slice(0, 120) || undefined : undefined,
      cost: round2(cost), salvageValue: round2(salvageValue), usefulLifeMonths: life, acquiredAt: v.acquiredAt,
      method, notes: typeof v.notes === 'string' ? v.notes.trim().slice(0, 500) || undefined : undefined,
    },
  };
}

/**
 * Doğrusal amortisman takvimi (saf). `asOf` verilirse yalnız o tarihe kadar
 * türetilen aylar `elapsed` olarak işaretlenir. Son ay kalanı kapatır.
 */
export function straightLineSchedule(asset: Pick<FixedAsset, 'cost' | 'salvageValue' | 'usefulLifeMonths' | 'acquiredAt' | 'status' | 'disposedAt'>, asOf?: string): FixedAssetScheduleRow[] {
  const months = Math.max(1, Math.floor(Number(asset.usefulLifeMonths) || 1));
  const base = round2((Number(asset.cost) || 0) - (Number(asset.salvageValue) || 0));
  if (base <= 0) return [];
  // Elden çıkış tarihi varsa takvim o aya kadar kesilir.
  let limit = months;
  if (asset.status === 'DISPOSED' && asset.disposedAt && isRealDate(asset.disposedAt) && asset.disposedAt >= asset.acquiredAt) {
    limit = Math.min(months, Math.max(1, monthsBetween(asset.acquiredAt, asset.disposedAt)));
  }
  const monthly = Math.floor((base / months) * 100) / 100;
  const rows: FixedAssetScheduleRow[] = [];
  let accumulated = 0;
  for (let i = 0; i < limit; i++) {
    const amount = i === months - 1 ? round2(base - accumulated) : monthly;
    accumulated = round2(accumulated + amount);
    const periodDate = addMonths(asset.acquiredAt, i);
    rows.push({
      no: i + 1, date: periodDate, amount,
      accumulated: Math.min(base, accumulated), bookValue: Math.max(round2(Number(asset.salvageValue) || 0), round2((Number(asset.cost) || 0) - accumulated)),
      elapsed: !!asOf && periodDate <= asOf,
    });
  }
  return rows;
}

/** Bir kıymetin as-of tarihine göre özeti (saf). */
export function assetSummary(asset: FixedAsset, asOf: string): {
  monthlyAmount: number; monthsTotal: number; monthsElapsed: number; accumulated: number; bookValue: number; remainingMonths: number; fullyDepreciated: boolean;
} {
  const rows = straightLineSchedule(asset, asOf);
  const elapsed = rows.filter(r => r.elapsed);
  const accumulated = round2(elapsed.reduce((s, r) => s + r.amount, 0));
  const cost = Number(asset.cost) || 0;
  const salvage = Number(asset.salvageValue) || 0;
  const monthsTotal = Math.max(1, Math.floor(Number(asset.usefulLifeMonths) || 1));
  const monthlyAmount = rows.length ? rows[0].amount : 0;
  const bookValue = Math.max(salvage, round2(cost - accumulated));
  return {
    monthlyAmount, monthsTotal, monthsElapsed: elapsed.length, accumulated, bookValue,
    remainingMonths: Math.max(0, monthsTotal - elapsed.length),
    fullyDepreciated: elapsed.length >= monthsTotal && bookValue <= salvage + 0.005,
  };
}

export function ownedFixedAssets(db: Pick<DatabaseState, 'fixedAssets'>, tenantId: string): FixedAsset[] {
  return (db.fixedAssets || []).filter(a => a.tenantId === tenantId || isOwnedBy(a as { tenantId?: string; companyId?: string }, tenantId));
}

export interface DecorateOptions { today?: string; asOf?: string }

/** Liste yanıtı için kıymet + türetilmiş takvim/özet. */
export function decorateFixedAssets(assets: FixedAsset[], opts: DecorateOptions = {}) {
  const today = opts.today || new Date().toISOString().slice(0, 10);
  const asOf = opts.asOf || today;
  return assets.map(a => {
    const summary = assetSummary(a, asOf);
    return { ...a, summary, schedule: opts.asOf === undefined ? undefined : straightLineSchedule(a, asOf) };
  }).sort((a, b) => String(b.acquiredAt).localeCompare(String(a.acquiredAt)) || String(b.name).localeCompare(String(a.name), 'tr'));
}
