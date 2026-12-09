import { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AgentChartPayload } from '@pos/shared/chat';
import { Chip } from '@/components/base/badges/chip';
import { ChartIcon } from '@/ui/icons';
import { cx } from '@/utils/cx';

const PIE_SLICE_VARS: readonly string[] = [
  'var(--color-chart-9-active)',
  'var(--color-chart-1-active)',
  'var(--color-chart-4-active)',
  'var(--color-chart-2-active)',
  'var(--color-chart-5-active)',
  'var(--color-chart-3-active)',
];

const PIE_LEGEND_DOT_CLASSES: readonly string[] = [
  'bg-chart-9-active',
  'bg-chart-1-active',
  'bg-chart-4-active',
  'bg-chart-2-active',
  'bg-chart-5-active',
  'bg-chart-3-active',
];

function formatChartNumber(
  value: number,
  format: AgentChartPayload['valueFormat'],
  compact = false,
): string {
  if (format === 'count') {
    if (compact && Math.abs(value) >= 1_000) {
      return `${(value / 1_000).toFixed(1)}k`;
    }
    return Math.round(value).toLocaleString('en-US');
  }
  if (compact && Math.abs(value) >= 1_000) {
    return `$${(value / 1_000).toFixed(1)}k`;
  }
  return value.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

export interface AgentChartCardProps {
  readonly chart: AgentChartPayload;
}

export function AgentChartCard({ chart }: AgentChartCardProps) {
  const totalValue = useMemo(
    () => chart.data.reduce((sum, item) => sum + item.value, 0),
    [chart.data],
  );

  const pieData = useMemo(
    () =>
      chart.data.map((item, idx) => ({
        label: item.label,
        value: item.value,
        fill: PIE_SLICE_VARS[idx % PIE_SLICE_VARS.length] ?? 'var(--color-chart-9-active)',
      })),
    [chart.data],
  );

  const yMax = useMemo(
    () => Math.max(1, ...chart.data.map((item) => item.value)),
    [chart.data],
  );

  const heading = chart.title ?? 'Store Visualization';

  return (
    <section className="flex w-full flex-col gap-3.5 rounded-3xl border border-border-button-default bg-background-primary-default p-4 shadow-xs">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-background-secondary-default text-foreground-icon-primary">
            <ChartIcon className="size-4" />
          </span>
          <div className="flex min-w-0 flex-col">
            <h4 className="truncate text-body-semibold text-text-primary">{heading}</h4>
            <span className="text-caption-1-regular text-text-tertiary tabular-nums">
              {String(chart.data.length)} data points • Total{' '}
              {formatChartNumber(totalValue, chart.valueFormat)}
            </span>
          </div>
        </div>
        <Chip variant="caption" color="neutral">
          {chart.chartType.toUpperCase()}
        </Chip>
      </div>

      {/* Recharts Canvas */}
      <div className="h-[224px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          {chart.chartType === 'bar' ? (
            <BarChart data={[...chart.data]} margin={{ top: 8, right: 8, bottom: 4, left: 0 }}>
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="var(--color-separator-border)"
              />
              <YAxis
                width={48}
                domain={[0, yMax * 1.12]}
                tickCount={4}
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 11, fill: 'var(--color-text-tertiary)' }}
                tickFormatter={(v: number) => formatChartNumber(v, chart.valueFormat, true)}
              />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                interval={0}
                tick={{ fontSize: 11, fill: 'var(--color-text-tertiary)' }}
              />
              <Tooltip
                cursor={{ fill: 'var(--color-chart-track)', opacity: 0.45 }}
                formatter={(val) => [
                  formatChartNumber(typeof val === 'number' ? val : Number(val), chart.valueFormat),
                  heading,
                ]}
              />
              <Bar
                dataKey="value"
                fill="var(--color-chart-9-active)"
                radius={[6, 6, 0, 0]}
                maxBarSize={44}
                animationDuration={400}
              />
            </BarChart>
          ) : chart.chartType === 'line' ? (
            <LineChart data={[...chart.data]} margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke="var(--color-separator-border)"
              />
              <YAxis
                width={48}
                domain={[0, yMax * 1.12]}
                tickCount={4}
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 11, fill: 'var(--color-text-tertiary)' }}
                tickFormatter={(v: number) => formatChartNumber(v, chart.valueFormat, true)}
              />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tickMargin={8}
                tick={{ fontSize: 11, fill: 'var(--color-text-tertiary)' }}
              />
              <Tooltip
                formatter={(val) => [
                  formatChartNumber(typeof val === 'number' ? val : Number(val), chart.valueFormat),
                  heading,
                ]}
              />
              <Line
                type="monotone"
                dataKey="value"
                stroke="var(--color-chart-9-active)"
                strokeWidth={2.5}
                dot={{ r: 3.5, fill: 'var(--color-chart-9-active)' }}
                activeDot={{ r: 5 }}
                animationDuration={400}
              />
            </LineChart>
          ) : (
            <PieChart>
              <Tooltip
                formatter={(val) =>
                  formatChartNumber(typeof val === 'number' ? val : Number(val), chart.valueFormat)
                }
              />
              <Pie
                data={pieData}
                dataKey="value"
                nameKey="label"
                cx="50%"
                cy="50%"
                innerRadius={52}
                outerRadius={82}
                paddingAngle={2}
                animationDuration={400}
              />
            </PieChart>
          )}
        </ResponsiveContainer>
      </div>

      {/* Pie legend */}
      {chart.chartType === 'pie' && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-separator-border pt-2.5">
          {chart.data.map((slice, idx) => {
            const pct = totalValue > 0 ? Math.round((slice.value / totalValue) * 100) : 0;
            const dotClass =
              PIE_LEGEND_DOT_CLASSES[idx % PIE_LEGEND_DOT_CLASSES.length] ?? 'bg-chart-9-active';
            return (
              <div key={slice.label} className="flex items-center gap-1.5 text-caption-1-regular">
                <span className={cx('size-2 rounded-full', dotClass)} aria-hidden />
                <span className="text-text-secondary">{slice.label}</span>
                <span className="text-caption-1-semibold text-text-primary tabular-nums">
                  {formatChartNumber(slice.value, chart.valueFormat)} ({String(pct)}%)
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Insight caption */}
      {chart.message.trim() !== '' && (
        <p className="border-t border-separator-border pt-2.5 text-caption-1-regular text-text-secondary">
          {chart.message}
        </p>
      )}
    </section>
  );
}
