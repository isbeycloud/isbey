/**
 * İŞBEY CLOUD — Fiyat Listesi Fiyatlama Hook'u
 * ============================================
 * 2026-10-12: Fiyat listesi mantığının TEK istemci kopyası.
 *
 * NEDEN HOOK: Aynı davranış beş ayrı belge ekranında gerekir (fatura, teklif,
 * sipariş, irsaliye, POS). Kopyalansaydı "cari değişince fiyat yenilenir mi",
 * "elle girilen fiyat korunur mu" gibi kararlar ekran ekran kayabilir ve aynı
 * cari farklı belgelerde farklı fiyat görebilirdi.
 *
 * SORUMLULUKLAR:
 *  - Tenant'ın aktif fiyat listelerini yükler (hata belgeyi ENGELLEMEZ).
 *  - Bir satır eklendiğinde doğru birim fiyatı çözer (bkz. utils/priceResolver).
 *  - Cari/liste değişince, kullanıcının ELLE DOKUNMADIĞI satırları yeniden
 *    fiyatlar; elle düzenlenen fiyat asla sessizce ezilmez.
 *
 * Elle girilen veya seçilen fiyat satırda işaretlenir. Tutarı otomatik
 * fiyatla aynı olsa bile cari değişikliğinde kullanıcının seçimi korunur.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Customer, PriceList, Product, ProductVariant } from '../types';
import { api } from '../services/api';
import { resolveUnitPrice } from '../utils/priceResolver';

interface UsePriceListPricingParams {
  /** Modal açık mı — liste yükleme ve iz sıfırlama buna bağlıdır. */
  isOpen: boolean;
  /** Seçili cari; carinin `priceListId` alanı fiyatı belirler. */
  customer: Customer | null;
  /** Alış belgesi mi? true ise fiyat listesi UYGULANMAZ. */
  isPurchase?: boolean;
}

type PricedLine = {
  productId: string; variantId?: string; unitPrice: number; discount1: number; priceListId?: string; priceLocked?: boolean;
};

export function usePriceListPricing({
  isOpen,
  customer,
  isPurchase = false,
}: UsePriceListPricingParams) {
  const [priceLists, setPriceLists] = useState<PriceList[]>([]);

  const products = useRef(new Map<string, Product>());

  useEffect(() => {
    if (!isOpen) {
      products.current.clear();
      setPriceLists([]);
      return;
    }
    let active = true;
    api.getPriceLists({ activeOnly: true })
      .then(res => { if (active && res.success) setPriceLists(res.priceLists); })
      .catch(err => console.error(err));
    return () => { active = false; };
  }, [isOpen]);

  const resolvePrice = useCallback(
    (product: Product, variant?: ProductVariant | null) => {
      const resolved = resolveUnitPrice(product, priceLists, customer, isPurchase, variant);
      return {
        unitPrice: resolved.unitPrice,
        priceListId: resolved.priceListId,
        discountRate: resolved.discountRate,
      };
    },
    [priceLists, customer, isPurchase]
  );

  const trackProduct = useCallback((product: Product) => {
    products.current.set(product.id, product);
  }, []);

  const repriceItems = useCallback(
    <T extends PricedLine>(items: T[], calculate: (item: T) => T = item => item, canReprice: (item: T) => boolean = () => true): T[] => {
      let changed = false;
      const next = items.map(item => {
        const product = products.current.get(item.productId);
        if (!product || item.priceLocked || !canReprice(item)) return item;
        const variant = item.variantId ? product.variants?.find(v => v.id === item.variantId) : undefined;
        if (item.variantId && !variant) return item;
        const { unitPrice, priceListId, discountRate } = resolvePrice(product, variant);
        if (unitPrice === item.unitPrice && priceListId === item.priceListId && discountRate === item.discount1) return item;
        changed = true;
        return calculate({ ...item, unitPrice, priceListId, discount1: discountRate });
      });
      return changed ? next : items;
    },
    [resolvePrice]
  );

  return { priceLists, resolvePrice, trackProduct, repriceItems };
}
