import { useMemo, useState } from 'react';
import { OrdersChartCard } from '@/components/application/dashboard/orders-chart-card';
import { StatCards, type Stat } from '@/components/application/dashboard/stat-cards';
import { Select, SelectItem } from '@/components/base/select/select';
import { AverageIcon, ItemsIcon, ReceiptIcon, RevenueIcon } from '@/ui/icons';
import { describeDelta, formatCount, formatMoney, formatMoneyCompact, formatMoneyWhole } from '../format';
import { getSampleDashboard } from '../sampleData';
import { PREVIOUS_PERIOD_LABELS, TIMEFRAME_LABELS, TIMEFRAMES, type DashboardMetrics, type Timeframe } from '../types';
import { ExpiringProductsCard } from './ExpiringProductsCard';
import { RecentSalesCard } from './RecentSalesCard';
import { TopProductsCard } from './TopProductsCard';

function isTimeframe(value: unknown): value is Timeframe {
  return TIMEFRAMES.some((timeframe) => timeframe === value);
}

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
  const [timeframe, setTimeframe] = useState<Timeframe>('today');
  const data = useMemo(() => getSampleDashboard(timeframe, new Date()), [timeframe]);
  const stats = useMemo(() => buildStats(data.metrics), [data.metrics]);
  const chartData = useMemo(
    () => data.categories.map((row) => ({ label: row.category, current: row.currentCents, previous: row.previousCents })),
    [data.categories],
  );

  return (
    <div className="flex flex-col gap-4 p-6">
      <div className="flex items-center justify-end">
        <Select
          aria-label="Timeframe"
          value={timeframe}
          onChange={(key) => {
            if (isTimeframe(key)) setTimeframe(key);
          }}
          triggerClassName="min-w-40"
        >
          {TIMEFRAMES.map((value) => (
            <SelectItem key={value} id={value} textValue={TIMEFRAME_LABELS[value]}>
              {TIMEFRAME_LABELS[value]}
            </SelectItem>
          ))}
        </Select>
      </div>

      <StatCards stats={stats} />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[2fr_1fr]">
        <OrdersChartCard
          data={chartData}
          title="Sales by category"
          formatValue={formatMoneyWhole}
          formatAxis={formatMoneyCompact}
          currentLabel={TIMEFRAME_LABELS[timeframe]}
          previousLabel={PREVIOUS_PERIOD_LABELS[timeframe]}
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
