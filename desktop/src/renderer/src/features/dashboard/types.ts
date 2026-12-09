export const TIMEFRAMES = ['today', '7d', '30d', 'year'] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

export const TIMEFRAME_LABELS: Readonly<Record<Timeframe, string>> = {
  today: 'Today',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  year: 'This year',
};

/** What the comparison series is called, per timeframe. */
export const PREVIOUS_PERIOD_LABELS: Readonly<Record<Timeframe, string>> = {
  today: 'Yesterday',
  '7d': 'Previous 7 days',
  '30d': 'Previous 30 days',
  year: 'Last year',
};

/** Money is integer minor units (cents), per AGENTS.md §2.C. */
export interface Metrics {
  readonly revenueCents: number;
  readonly orders: number;
  readonly itemsSold: number;
}

export interface DashboardMetrics {
  readonly current: Metrics;
  readonly previous: Metrics;
}

export interface CategorySales {
  readonly category: string;
  readonly currentCents: number;
  readonly previousCents: number;
}

export interface TopProduct {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly unitsSold: number;
  readonly revenueCents: number;
}

export interface ExpiringProduct {
  readonly id: string;
  readonly name: string;
  readonly quantity: string;
  /** Whole days until expiry; 0 means today. */
  readonly daysLeft: number;
}

export type PaymentMethod = 'card' | 'cash';

export interface RecentSale {
  readonly id: string;
  readonly orderNumber: string;
  /** ISO timestamp. */
  readonly soldAt: string;
  readonly itemCount: number;
  readonly payment: PaymentMethod;
  readonly totalCents: number;
}

export interface DashboardData {
  readonly metrics: DashboardMetrics;
  readonly categories: readonly CategorySales[];
  readonly topProducts: readonly TopProduct[];
  readonly expiring: readonly ExpiringProduct[];
  readonly recentSales: readonly RecentSale[];
}
