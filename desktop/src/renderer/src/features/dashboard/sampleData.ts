import type { Timeframe } from '@/lib/timeframe';
import type { DashboardData, ExpiringProduct, RecentSale } from './types';

/**
 * SAMPLE DATA ONLY. There is no POS ledger yet, so the dashboard renders these
 * placeholder figures. Replace `getSampleDashboard` with a typed IPC call to
 * the core process (SQLite rollups) once orders are recorded.
 */

/** How much bigger each timeframe is than a single day. */
const SCALE: Readonly<Record<Timeframe, number>> = { today: 1, '7d': 7, '30d': 30, year: 330 };

const BASE_CATEGORIES = [
  { category: 'Dairy & Fresh', currentCents: 182_000, previousCents: 164_500 },
  { category: 'Beverages', currentCents: 96_400, previousCents: 101_200 },
  { category: 'Snacks', currentCents: 58_300, previousCents: 49_900 },
  { category: 'Pantry', currentCents: 41_700, previousCents: 38_200 },
  { category: 'Household', currentCents: 27_600, previousCents: 29_100 },
] as const;

const BASE_PRODUCTS = [
  { id: 'p1', name: 'Organic Whole Milk 1L', category: 'Dairy & Fresh', unitsSold: 42, priceCents: 449 },
  { id: 'p2', name: 'Cold Brew Coffee 330ml', category: 'Beverages', unitsSold: 55, priceCents: 399 },
  { id: 'p3', name: 'Sea Salt Kettle Chips 150g', category: 'Snacks', unitsSold: 37, priceCents: 349 },
  { id: 'p4', name: 'Extra Virgin Olive Oil 500ml', category: 'Pantry', unitsSold: 18, priceCents: 1_199 },
  { id: 'p5', name: 'Recycled Paper Towels 6pk', category: 'Household', unitsSold: 21, priceCents: 899 },
] as const;

const EXPIRING: readonly ExpiringProduct[] = [
  { id: 'e1', name: 'Artisan Sourdough Loaf', quantity: '4 loaves', daysLeft: 0 },
  { id: 'e2', name: 'Greek Yogurt 500g', quantity: '6 tubs', daysLeft: 1 },
  { id: 'e3', name: 'Organic Whole Milk 1L', quantity: '24 cartons', daysLeft: 2 },
  { id: 'e4', name: 'Pressed Orange Juice 1L', quantity: '14 btl', daysLeft: 3 },
  { id: 'e5', name: 'Roasted Almond Trail Mix', quantity: '28 packs', daysLeft: 5 },
];

function recentSales(now: Date): readonly RecentSale[] {
  const minutesAgo = [3, 11, 18, 26, 41, 58];
  const totals = [3_250, 1_450, 5_870, 900, 2_600, 4_120];
  const items = [3, 1, 6, 1, 2, 4];

  return minutesAgo.map((minutes, index) => ({
    id: `s${String(index)}`,
    orderNumber: `#${String(1048 - index)}`,
    soldAt: new Date(now.getTime() - minutes * 60_000).toISOString(),
    itemCount: items[index] ?? 1,
    payment: index % 3 === 1 ? 'cash' : 'card',
    totalCents: totals[index] ?? 0,
  }));
}

export function getSampleDashboard(timeframe: Timeframe, now: Date): DashboardData {
  const scale = SCALE[timeframe];

  const categories = BASE_CATEGORIES.map((row) => ({
    category: row.category,
    currentCents: row.currentCents * scale,
    previousCents: row.previousCents * scale,
  }));

  const revenueCents = categories.reduce((sum, row) => sum + row.currentCents, 0);
  const previousRevenueCents = categories.reduce((sum, row) => sum + row.previousCents, 0);

  return {
    metrics: {
      current: { revenueCents, orders: 148 * scale, itemsSold: 412 * scale },
      previous: { revenueCents: previousRevenueCents, orders: 139 * scale, itemsSold: 398 * scale },
    },
    categories,
    topProducts: BASE_PRODUCTS.map((product) => ({
      id: product.id,
      name: product.name,
      category: product.category,
      unitsSold: product.unitsSold * scale,
      revenueCents: product.unitsSold * scale * product.priceCents,
    })),
    expiring: EXPIRING,
    recentSales: recentSales(now),
  };
}
