export const TIMEFRAMES = ['today', '7d', '30d', 'year'] as const;

export type Timeframe = (typeof TIMEFRAMES)[number];

export const TIMEFRAME_LABELS: Readonly<Record<Timeframe, string>> = {
  today: 'Today',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  year: 'This year',
};

/** What the comparison period is called, per timeframe. */
export const PREVIOUS_PERIOD_LABELS: Readonly<Record<Timeframe, string>> = {
  today: 'Yesterday',
  '7d': 'Previous 7 days',
  '30d': 'Previous 30 days',
  year: 'Last year',
};

export function isTimeframe(value: string | number | null | undefined): value is Timeframe {
  return TIMEFRAMES.some((timeframe) => timeframe === value);
}
