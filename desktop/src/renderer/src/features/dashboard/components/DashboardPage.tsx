import { useMemo } from 'react';
import { OrdersChartCard } from '@/components/application/dashboard/orders-chart-card';
import { StatCards, type Stat } from '@/components/application/dashboard/stat-cards';
import { useInventory } from '@/features/inventory';
import { useStoreOperations } from '@/features/operations';
import { useNavigation } from '@/features/shell/NavigationContext';
import { describeDelta, formatCount, formatMoney, formatMoneyCompact, formatMoneyWhole } from '@/lib/format';
import { PREVIOUS_PERIOD_LABELS, TIMEFRAME_LABELS } from '@/lib/timeframe';
import { AverageIcon, ItemsIcon, ReceiptIcon, RevenueIcon } from '@/ui/icons';
import { TimeframeSelect } from '@/ui/TimeframeSelect';
import { buildLiveDashboardData } from '../buildLiveDashboard';
import type { DashboardMetrics } from '../types';
import { ExpiringProductsCard } from './ExpiringProductsCard';
import { RecentSalesCard } from './RecentSalesCard';
import { TopProductsCard } from './TopProductsCard';

function averageCents(revenueCents: number, orders: number): number {
  return orders === 0 ? 0 : Math.round(revenueCents / orders);
}

function buildStats({ current, previous }: DashboardMetrics): Stat[] {
  const currentAverage = averageCents(current.revenueCents, current.orders);
  const previousAverage = averageCents(previous.revenueCents, previous.orders);

  const stat = (icon: Stat['icon'], label: string, value: string, now: number, before: number): Stat => {
    const delta = describeDelta(now, before);

    return { icon, label, value, delta: delta.label, deltaColor: delta.color };
  };

  return [
    stat(RevenueIcon, 'Revenue', formatMoneyWhole(current.revenueCents), current.revenueCents, previous.revenueCents),
    stat(ReceiptIcon, 'Orders', formatCount(current.orders), current.orders, previous.orders),
    stat(AverageIcon, 'Average order', formatMoney(currentAverage), currentAverage, previousAverage),
    stat(ItemsIcon, 'Items sold', formatCount(current.itemsSold), current.itemsSold, previous.itemsSold),
  ];
}

export function DashboardPage() {
  const { dashboardTimeframe, setDashboardTimeframe, isDemoSeeded } = useNavigation();
  const { recordedSales, refundedSaleIds } = useStoreOperations();
  const { items } = useInventory();

  const data = useMemo(
    () =>
      buildLiveDashboardData({
        timeframe: dashboardTimeframe,
        now: new Date(),
        recordedSales,
        refundedSaleIds,
        inventoryItems: items,
        includeSampleBaseline: isDemoSeeded,
      }),
    [dashboardTimeframe, recordedSales, refundedSaleIds, items, isDemoSeeded],
  );

  const stats = useMemo(() => buildStats(data.metrics), [data.metrics]);

  const chartData = useMemo(
    () => data.categories.map((row) => ({ label: row.category, current: row.currentCents, previous: row.previousCents })),
    [data.categories],
  );

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex items-center justify-end">
        <TimeframeSelect value={dashboardTimeframe} onChange={setDashboardTimeframe} />
      </div>

      <StatCards stats={stats} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[2fr_1fr]">
        <OrdersChartCard
          data={chartData}
          title="Sales by category"
          formatValue={formatMoneyWhole}
          formatAxis={formatMoneyCompact}
          currentLabel={TIMEFRAME_LABELS[dashboardTimeframe]}
          previousLabel={PREVIOUS_PERIOD_LABELS[dashboardTimeframe]}
        />
        <ExpiringProductsCard products={data.expiring} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <TopProductsCard products={data.topProducts} />
        <RecentSalesCard sales={data.recentSales} />
      </div>
    </div>
  );
}
