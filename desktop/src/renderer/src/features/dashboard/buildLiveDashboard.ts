import type { InventoryItem } from '@/features/inventory';
import type { Sale } from '@/features/sales/types';
import type { Timeframe } from '@/lib/timeframe';
import { getSampleDashboard } from './sampleData';
import type {
  CategorySales,
  DashboardData,
  ExpiringProduct,
  RecentSale,
  TopProduct,
} from './types';

const DAY_MS = 86_400_000;

const DEFAULT_RETAIL_CATEGORIES = [
  'Dairy & Fresh',
  'Beverages',
  'Snacks',
  'Pantry',
  'Household',
] as const;

function daysUntilExpiry(isoDate: string, today: Date): number {
  const [year, month, day] = isoDate.split('-').map(Number);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();

  return Math.round((new Date(year ?? 0, (month ?? 1) - 1, day ?? 1).getTime() - start) / DAY_MS);
}

interface TimeframeWindowMs {
  readonly currentStartMs: number;
  readonly previousStartMs: number;
}

function getTimeframeBounds(timeframe: Timeframe, now: Date): TimeframeWindowMs {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

  switch (timeframe) {
    case 'today':
      return {
        currentStartMs: startOfToday,
        previousStartMs: startOfToday - DAY_MS,
      };
    case '7d':
      return {
        currentStartMs: startOfToday - 6 * DAY_MS,
        previousStartMs: startOfToday - 13 * DAY_MS,
      };
    case '30d':
      return {
        currentStartMs: startOfToday - 29 * DAY_MS,
        previousStartMs: startOfToday - 59 * DAY_MS,
      };
    case 'year':
      return {
        currentStartMs: startOfToday - 364 * DAY_MS,
        previousStartMs: startOfToday - 729 * DAY_MS,
      };
  }
}

function computeExpiringProducts(
  inventoryItems: readonly InventoryItem[],
  now: Date,
): ExpiringProduct[] {
  return inventoryItems
    .flatMap((item) => {
      if (item.expiresOn === null || item.quantity <= 0) return [];
      const daysLeft = daysUntilExpiry(item.expiresOn, now);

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
}

function buildPureLiveDashboardData(params: {
  readonly timeframe: Timeframe;
  readonly now: Date;
  readonly recordedSales: readonly Sale[];
  readonly refundedSaleIds: ReadonlySet<string>;
  readonly inventoryItems: readonly InventoryItem[];
}): DashboardData {
  const bounds = getTimeframeBounds(params.timeframe, params.now);

  const paidSales = params.recordedSales.filter(
    (sale) => sale.status === 'paid' && !params.refundedSaleIds.has(sale.id),
  );

  const currentSales: Sale[] = [];
  const previousSales: Sale[] = [];

  for (const sale of paidSales) {
    const soldMs = new Date(sale.soldAt).getTime();

    if (soldMs >= bounds.currentStartMs) {
      currentSales.push(sale);
    } else if (soldMs >= bounds.previousStartMs) {
      previousSales.push(sale);
    }
  }

  const categoryByItemId = new Map<string, string>();
  const knownCategories = new Set<string>();

  for (const item of params.inventoryItems) {
    categoryByItemId.set(item.id, item.category);

    if (item.category.trim() !== '') {
      knownCategories.add(item.category.trim());
    }
  }

  const currentByCat = new Map<string, number>();
  const previousByCat = new Map<string, number>();

  const byProduct = new Map<
    string,
    { name: string; category: string; units: number; cents: number }
  >();

  let currentRevenueCents = 0;
  let currentItemsSold = 0;

  for (const sale of currentSales) {
    currentRevenueCents += sale.totalCents;
    currentItemsSold += sale.itemCount;

    for (const line of sale.lines ?? []) {
      const cat = categoryByItemId.get(line.itemId) ?? 'General';
      knownCategories.add(cat);
      const lineRevenue = line.unitPriceCents * line.quantity;
      currentByCat.set(cat, (currentByCat.get(cat) ?? 0) + lineRevenue);

      const existing = byProduct.get(line.itemId);

      if (existing === undefined) {
        byProduct.set(line.itemId, {
          name: line.name,
          category: cat,
          units: line.quantity,
          cents: lineRevenue,
        });
      } else {
        byProduct.set(line.itemId, {
          ...existing,
          units: existing.units + line.quantity,
          cents: existing.cents + lineRevenue,
        });
      }
    }
  }

  let previousRevenueCents = 0;
  let previousItemsSold = 0;

  for (const sale of previousSales) {
    previousRevenueCents += sale.totalCents;
    previousItemsSold += sale.itemCount;

    for (const line of sale.lines ?? []) {
      const cat = categoryByItemId.get(line.itemId) ?? 'General';
      knownCategories.add(cat);
      const lineRevenue = line.unitPriceCents * line.quantity;
      previousByCat.set(cat, (previousByCat.get(cat) ?? 0) + lineRevenue);
    }
  }

  const categoryLabels =
    knownCategories.size > 0 ? Array.from(knownCategories).slice(0, 6) : [...DEFAULT_RETAIL_CATEGORIES];

  const categories: CategorySales[] = categoryLabels.map((category) => ({
    category,
    currentCents: currentByCat.get(category) ?? 0,
    previousCents: previousByCat.get(category) ?? 0,
  }));

  const topProducts: TopProduct[] = Array.from(byProduct.entries())
    .map(([id, entry]) => ({
      id,
      name: entry.name,
      category: entry.category,
      unitsSold: entry.units,
      revenueCents: entry.cents,
    }))
    .sort((a, b) => b.revenueCents - a.revenueCents)
    .slice(0, 5);

  const recentSales: RecentSale[] = currentSales.slice(0, 6).map((sale) => ({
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
        revenueCents: currentRevenueCents,
        orders: currentSales.length,
        itemsSold: currentItemsSold,
      },
      previous: {
        revenueCents: previousRevenueCents,
        orders: previousSales.length,
        itemsSold: previousItemsSold,
      },
    },
    categories,
    topProducts,
    expiring: computeExpiringProducts(params.inventoryItems, params.now),
    recentSales,
  };
}

/**
 * Builds Dashboard data from live POS sales, refunds, and inventory.
 * Includes seeded demo baseline ONLY when `includeSampleBaseline === true` (`npm run seed`).
 */
export function buildLiveDashboardData(params: {
  readonly timeframe: Timeframe;
  readonly now: Date;
  readonly recordedSales: readonly Sale[];
  readonly refundedSaleIds: ReadonlySet<string>;
  readonly inventoryItems: readonly InventoryItem[];
  readonly includeSampleBaseline?: boolean;
}): DashboardData {
  if (params.includeSampleBaseline !== true) {
    return buildPureLiveDashboardData(params);
  }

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

  const extraByProduct = new Map<
    string,
    { name: string; category: string; units: number; cents: number }
  >();

  for (const sale of paidLiveSales) {
    for (const line of sale.lines ?? []) {
      const category = categoryMap.get(line.itemId) ?? 'Dairy & Fresh';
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

  const liveExpiring = computeExpiringProducts(params.inventoryItems, params.now);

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
