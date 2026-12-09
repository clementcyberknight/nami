const CURRENCY = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const CURRENCY_WHOLE = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

const COMPACT_CURRENCY = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 1,
});

const GROUPED = new Intl.NumberFormat('en-US');
const TIME = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' });

export const formatMoney = (cents: number): string => CURRENCY.format(cents / 100);
export const formatMoneyWhole = (cents: number): string => CURRENCY_WHOLE.format(Math.round(cents / 100));
export const formatMoneyCompact = (cents: number): string => COMPACT_CURRENCY.format(cents / 100);
export const formatCount = (value: number): string => GROUPED.format(value);
export const formatTime = (iso: string): string => TIME.format(new Date(iso));

export interface Delta {
  readonly label: string;
  readonly color: 'lime' | 'rose' | 'neutral';
}

export function describeDelta(current: number, previous: number): Delta {
  if (previous === 0) return { label: 'New', color: 'neutral' };
  const rounded = Math.round(((current - previous) / previous) * 1000) / 10;

  if (rounded === 0) return { label: '0%', color: 'neutral' };

  return {
    label: `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}%`,
    color: rounded > 0 ? 'lime' : 'rose',
  };
}
