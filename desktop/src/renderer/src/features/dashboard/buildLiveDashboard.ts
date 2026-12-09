import type { InventoryItem } from '@/features/inventory';
import type { Sale } from '@/features/sales/types';
import type { Timeframe } from '@/lib/timeframe';
import { getSampleDashboard } from './sampleData';
import type { DashboardData, ExpiringProduct, RecentSale, TopProduct } from './types';

const DAY_MS = 86_400_000;

function daysUntilExpiry(isoDate: string, today: Date): number {
  const [year, month, day] = isoDate.split('-').map(Number);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();

  return Math.round((new Date(year ?? 0, (month ?? 1) - 1, day ?? 1).getTime() - start) / DAY_MS);
}

/**
 * Combines the baseline dashboard rollup with live recorded POS sales, refunds,
 * and live inventory expiry dates so Dashboard UI and Agent summaries match 1:1.
 */
export function buildLiveDashboardData(params: {
  readonly timeframe: Timeframe;
  readonly now: Date;
  readonly recordedSales: readonly Sale[];
  readonly refundedSaleIds: ReadonlySet<string>;
  readonly inventoryItems: readonly InventoryItem[];
}): DashboardData {
  const base = getSampleDashboard(params.timeframe, params.now);

  const paidLiveSales = params.recordedSales.filter(
    (sale) => sale.status === 'paid' && !params.refundedSaleIds.has(sale.id),
  );

  const extraRevenueCents = paidLiveSales.reduce((sum, sale) => sum + sale.totalCents, 0);
  const extraOrders = paidLiveSales.length;
  const extraItemsSold = paidLiveSales.reduce((sum, sale) => sum + sale.itemCount, 0);

  const categoryMap = new Map<string, string>();

  for (const item of params.inventoryItems) {
    categoryMap.set(item.id, item.category);
  }

  const extraByCategory = new Map<string, number>();
  const extraByProduct = new Map<string, { name: string; category: string; units: number; cents: number }>();

  for (const sale of paidLiveSales) {
    for (const line of sale.lines ?? []) {
      const category = categoryMap.get(line.itemId) ?? 'Mains';
      const lineRevenue = line.unitPriceCents * line.quantity;
      extraByCategory.set(category, (extraByCategory.get(category) ?? 0) + lineRevenue);

      const currentProd = extraByProduct.get(line.itemId);

      if (currentProd === undefined) {
        extraByProduct.set(line.itemId, {
          name: line.name,
          category,
          units: line.quantity,
          cents: lineRevenue,
        });
      } else {
        extraByProduct.set(line.itemId, {
          ...currentProd,
          units: currentProd.units + line.quantity,
          cents: currentProd.cents + lineRevenue,
        });
      }
    }
  }

  const categories = base.categories.map((row) => ({
    ...row,
    currentCents: row.currentCents + (extraByCategory.get(row.category) ?? 0),
  }));

  const mergedProducts: TopProduct[] = base.topProducts.map((product) => {
    const matchByName = [...extraByProduct.values()].find(
      (entry) => entry.name.toLowerCase() === product.name.toLowerCase(),
    );

    if (matchByName === undefined) return product;

    return {
      ...product,
      unitsSold: product.unitsSold + matchByName.units,
      revenueCents: product.revenueCents + matchByName.cents,
    };
  });

  for (const [itemId, entry] of extraByProduct.entries()) {
    const alreadyMerged = base.topProducts.some(
      (prod) => prod.name.toLowerCase() === entry.name.toLowerCase(),
    );

    if (!alreadyMerged) {
      mergedProducts.push({
        id: itemId,
        name: entry.name,
        category: entry.category,
        unitsSold: entry.units,
        revenueCents: entry.cents,
      });
    }
  }

  mergedProducts.sort((a, b) => b.revenueCents - a.revenueCents);

  const liveExpiring: ExpiringProduct[] = params.inventoryItems
    .flatMap((item) => {
      if (item.expiresOn === null || item.quantity <= 0) return [];
      const daysLeft = daysUntilExpiry(item.expiresOn, params.now);

      if (daysLeft > 7) return [];

      return [
        {
          id: item.id,
          name: item.name,
          quantity: `${String(item.quantity)} ${item.unit}`,
          daysLeft: Math.max(0, daysLeft),
        },
      ];
    })
    .sort((a, b) => a.daysLeft - b.daysLeft)
    .slice(0, 5);

  const liveRecent: RecentSale[] = paidLiveSales.slice(0, 6).map((sale) => ({
    id: sale.id,
    orderNumber: sale.orderNumber,
    soldAt: sale.soldAt,
    itemCount: sale.itemCount,
    payment: sale.payment === 'cash' ? 'cash' : 'card',
    totalCents: sale.totalCents,
  }));

  return {
    metrics: {
      current: {
        revenueCents: base.metrics.current.revenueCents + extraRevenueCents,
        orders: base.metrics.current.orders + extraOrders,
        itemsSold: base.metrics.current.itemsSold + extraItemsSold,
      },
      previous: base.metrics.previous,
    },
    categories,
    topProducts: mergedProducts.slice(0, 5),
    expiring: liveExpiring.length > 0 ? liveExpiring : base.expiring,
    recentSales: [...liveRecent, ...base.recentSales].slice(0, 6),
  };
}
