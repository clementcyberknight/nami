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
  { category: 'Mains', currentCents: 182_000, previousCents: 164_500 },
  { category: 'Drinks', currentCents: 96_400, previousCents: 101_200 },
  { category: 'Starters', currentCents: 58_300, previousCents: 49_900 },
  { category: 'Desserts', currentCents: 41_700, previousCents: 38_200 },
  { category: 'Sides', currentCents: 27_600, previousCents: 29_100 },
] as const;

const BASE_PRODUCTS = [
  { id: 'p1', name: 'Grilled chicken bowl', category: 'Mains', unitsSold: 42, priceCents: 1_450 },
  { id: 'p2', name: 'Classic burger', category: 'Mains', unitsSold: 37, priceCents: 1_300 },
  { id: 'p3', name: 'Iced latte', category: 'Drinks', unitsSold: 55, priceCents: 450 },
  { id: 'p4', name: 'Chilli wings', category: 'Starters', unitsSold: 28, priceCents: 900 },
  { id: 'p5', name: 'Chocolate lava cake', category: 'Desserts', unitsSold: 21, priceCents: 750 },
] as const;

const EXPIRING: readonly ExpiringProduct[] = [
  { id: 'e1', name: 'Fresh cream', quantity: '4 L', daysLeft: 0 },
  { id: 'e2', name: 'Chicken breast', quantity: '6 kg', daysLeft: 1 },
  { id: 'e3', name: 'Romaine lettuce', quantity: '12 heads', daysLeft: 2 },
  { id: 'e4', name: 'Burger buns', quantity: '40 pcs', daysLeft: 3 },
  { id: 'e5', name: 'Mozzarella', quantity: '3 kg', daysLeft: 5 },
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
