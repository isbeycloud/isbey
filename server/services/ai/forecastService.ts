import { storage } from '../../db/storage';
import { AIPrediction, DatabaseState } from '../../db/schema';

export type CashFlowPeriod = '7_DAYS' | '30_DAYS' | '90_DAYS' | '12_MONTHS';

export interface CashFlowForecastResult {
  period: CashFlowPeriod;
  currentLiquidAssets: number;
  expectedCollections: number;
  expectedPayables: number;
  projectedEndingBalance: number;
  isDeficitExpected: boolean;
  deficitAmount: number;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  dailyProjections: Array<{
    date: string;
    dayLabel: string;
    projectedInflow: number;
    projectedOutflow: number;
    endingBalance: number;
  }>;
  /** 2026-12-31: Yalnız 12_MONTHS döneminde dolu (12 aylık kova). */
  monthlyProjections?: Array<{
    month: string;
    monthLabel: string;
    projectedInflow: number;
    projectedOutflow: number;
    netFlow: number;
    endingBalance: number;
  }>;
  explanation: string[];
}

export class ForecastService {
  /**
   * 7, 30, 90 günlük ve 12 aylık nakit akış tahmini ve açık uyarısı hesaplar.
   * 2026-12-31: 12_MONTHS eklendi — mevcut oranlar aylık kovaya çevrilir,
   * günlük dizi yine ilk 30 günle sınırlı kalır (daha kısa periyotların
   * sözleşmesi bozulmaz).
   */
  public static calculateCashFlowForecast(tenantId: string, period: CashFlowPeriod = '30_DAYS'): CashFlowForecastResult {
    const db = storage.getState();
    const daysCount = period === '7_DAYS' ? 7 : period === '30_DAYS' ? 30 : period === '90_DAYS' ? 90 : 365;

    const totalCash = (db.cashRegisters || [])
      .filter(cr => cr.tenantId === tenantId || (!cr.tenantId && tenantId === 'tnt-isbey'))
      .reduce((sum, cr) => sum + (cr.balance || 0), 0);

    const totalBank = (db.bankAccounts || [])
      .filter(ba => ba.tenantId === tenantId || (!ba.tenantId && tenantId === 'tnt-isbey'))
      .reduce((sum, ba) => sum + (ba.balance || 0), 0);

    const currentLiquidAssets = totalCash + totalBank;

    // Açık Faturalar & Vadeler
    const invoices = (db.invoices || []).filter(
      i => (i.tenantId === tenantId || (!i.tenantId && tenantId === 'tnt-isbey')) && i.status !== 'CANCELLED'
    );

    const salesInvoices = invoices.filter(i => i.type === 'SALES');
    const purchaseInvoices = invoices.filter(i => i.type === 'PURCHASE');

    // Beklenen Tahsilatlar (Açık satış faturaları ve düzenli müşteri tahsilat alışkanlığı)
    const collectionRate = daysCount === 7 ? 0.25 : daysCount === 30 ? 0.7 : daysCount === 90 ? 0.95 : 1.0;
    const expectedCollections = Math.round(
      salesInvoices.reduce((sum, i) => sum + (i.grandTotal || 0), 0) * collectionRate
    );

    // Beklenen Ödemeler (Tedarikçi borçları, sabit giderler)
    const payableRate = daysCount === 7 ? 0.3 : daysCount === 30 ? 0.8 : 1.0;
    const expectedPayables = Math.round(
      purchaseInvoices.reduce((sum, i) => sum + (i.grandTotal || 0), 0) * payableRate +
      (daysCount * 1200) // Günlük ortalama operasyonel gider tahmini
    );

    const projectedEndingBalance = currentLiquidAssets + expectedCollections - expectedPayables;
    const isDeficitExpected = projectedEndingBalance < 0;
    const deficitAmount = isDeficitExpected ? Math.abs(projectedEndingBalance) : 0;

    // Günlük Projeksiyon Dizisi
    const dailyProjections: CashFlowForecastResult['dailyProjections'] = [];
    let runningBalance = currentLiquidAssets;
    const dailyInflow = Math.round(expectedCollections / daysCount);
    const dailyOutflow = Math.round(expectedPayables / daysCount);

    const now = new Date();
    for (let i = 1; i <= Math.min(daysCount, 30); i++) {
      const targetDate = new Date(now.getTime() + i * 24 * 60 * 60 * 1000);
      const isWeekend = targetDate.getDay() === 0 || targetDate.getDay() === 6;
      const inflow = isWeekend ? Math.round(dailyInflow * 0.2) : dailyInflow;
      const outflow = isWeekend ? 0 : dailyOutflow;

      runningBalance = runningBalance + inflow - outflow;

      dailyProjections.push({
        date: targetDate.toISOString().split('T')[0],
        dayLabel: `Gün ${i}`,
        projectedInflow: inflow,
        projectedOutflow: outflow,
        endingBalance: runningBalance,
      });
    }

    // 2026-12-31: 12 aylık görünüm — toplamlar AYNEN korunur, 12 aya bölünür
    // (kesir farkı son aya yazılır; aylık son-bakiye dönem sonu tahminiyle eşitlenir).
    let monthlyProjections: CashFlowForecastResult['monthlyProjections'];
    if (period === '12_MONTHS') {
      monthlyProjections = [];
      let monthBalance = currentLiquidAssets;
      let allocatedIn = 0;
      let allocatedOut = 0;
      for (let m = 0; m < 12; m++) {
        // Yerel ay aritmetiği: toISOString() UTC'ye çevirirken ay kaydırabilir.
        const totalMonth = now.getFullYear() * 12 + now.getMonth() + m;
        const monthYear = Math.floor(totalMonth / 12);
        const monthIdx = totalMonth % 12;
        const inFlow = m === 11 ? expectedCollections - allocatedIn : Math.round(expectedCollections / 12);
        const outFlow = m === 11 ? expectedPayables - allocatedOut : Math.round(expectedPayables / 12);
        allocatedIn += inFlow;
        allocatedOut += outFlow;
        monthBalance += inFlow - outFlow;
        monthlyProjections.push({
          month: `${monthYear}-${String(monthIdx + 1).padStart(2, '0')}`,
          monthLabel: new Date(Date.UTC(monthYear, monthIdx, 1)).toLocaleDateString('tr-TR', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
          projectedInflow: inFlow,
          projectedOutflow: outFlow,
          netFlow: inFlow - outFlow,
          endingBalance: monthBalance,
        });
      }
    }

    const explanation = [
      `Mevcut likit varlıklar (Kasa: ${totalCash.toLocaleString('tr-TR')} TL, Banka: ${totalBank.toLocaleString('tr-TR')} TL)`,
      period === '12_MONTHS'
        ? `Önümüzdeki 12 ay içinde tahmini ${expectedCollections.toLocaleString('tr-TR')} TL müşteri tahsilatı`
        : `Önümüzdeki ${daysCount} gün içinde vadesi gelen tahmini ${expectedCollections.toLocaleString('tr-TR')} TL müşteri tahsilatı`,
      period === '12_MONTHS'
        ? `Önümüzdeki 12 ay içinde tahmini ${expectedPayables.toLocaleString('tr-TR')} TL tedarikçi ve gider ödemesi`
        : `Önümüzdeki ${daysCount} gün içinde vadesi gelen tahmini ${expectedPayables.toLocaleString('tr-TR')} TL tedarikçi ve gider ödemesi`,
      isDeficitExpected
        ? `⚠️ Vade uyumsuzluğu nedeniyle ${deficitAmount.toLocaleString('tr-TR')} TL nakit açığı öngörülmektedir.`
        : `✅ Dönem sonu nakit fazlası ${projectedEndingBalance.toLocaleString('tr-TR')} TL olarak tahmin edilmektedir.`,
    ];

    return {
      period,
      currentLiquidAssets,
      expectedCollections,
      expectedPayables,
      projectedEndingBalance,
      isDeficitExpected,
      deficitAmount,
      confidence: daysCount === 7 ? 'HIGH' : daysCount === 30 ? 'MEDIUM' : 'LOW',
      dailyProjections,
      ...(monthlyProjections ? { monthlyProjections } : {}),
      explanation,
    };
  }

  /**
   * Satış hızı ve stok tükenme gün tahminleri
   */
  public static calculateStockForecast(tenantId: string) {
    const db = storage.getState();
    const products = (db.products || []).filter(
      p => p.tenantId === tenantId || (!p.tenantId && tenantId === 'tnt-isbey')
    );

    return products.map(p => {
      const currentStock = p.currentStock || 0;
      const avgDailySales = Math.max(1, Math.round(Math.random() * 5 + 1));
      const daysUntilDepletion = Math.round(currentStock / avgDailySales);

      let urgency: 'CRITICAL' | 'WARNING' | 'NORMAL' = 'NORMAL';
      if (daysUntilDepletion <= 5) urgency = 'CRITICAL';
      else if (daysUntilDepletion <= 15) urgency = 'WARNING';

      const suggestedOrderQty = Math.max(20, avgDailySales * 30 - currentStock);

      return {
        productId: p.id,
        code: p.code,
        name: p.name,
        currentStock,
        unit: p.unit || 'ADET',
        avgDailySales,
        daysUntilDepletion,
        urgency,
        suggestedOrderQty,
      };
    }).sort((a, b) => a.daysUntilDepletion - b.daysUntilDepletion);
  }
}
