import type { Timeframe } from '@/lib/timeframe';
import type { Sale } from './types';

/**
 * SAMPLE DATA ONLY. There is no POS ledger yet. Replace with a typed IPC call
 * to the core process (SQLite `orders` + `payments`, keyset-paginated) once
 * orders are recorded.
 */

/** How far back each timeframe reaches, in hours. */
const SPAN_HOURS: Readonly<Record<Timeframe, number>> = { today: 10, '7d': 24 * 7, '30d': 24 * 30, year: 24 * 330 };
const SALE_COUNT: Readonly<Record<Timeframe, number>> = { today: 14, '7d': 40, '30d': 60, year: 80 };

/** Deterministic pseudo-random sequence so the sample stays stable between renders. */
function sequence(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;

    return state / 2_147_483_648;
  };
}

export function getSampleSales(timeframe: Timeframe, now: Date): readonly Sale[] {
  const next = sequence(SALE_COUNT[timeframe]);
  const count = SALE_COUNT[timeframe];
  const spanMs = SPAN_HOURS[timeframe] * 3_600_000;

  return Array.from({ length: count }, (_, index) => {
    const itemCount = 1 + Math.floor(next() * 6);

    return {
      id: `${timeframe}-${String(index)}`,
      orderNumber: `#${String(1048 - index)}`,
      soldAt: new Date(now.getTime() - (spanMs * index) / count - next() * 600_000).toISOString(),
      itemCount,
      payment: next() < 0.35 ? 'cash' : 'card',
      status: next() < 0.05 ? 'refunded' : 'paid',
      totalCents: itemCount * (600 + Math.floor(next() * 900)),
    };
  });
}
