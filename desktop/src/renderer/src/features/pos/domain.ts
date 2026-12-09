import { calculateTaxMinor, multiplyMinor, sumMinor } from '@pos/shared/money';
import type { InventoryItem } from '@/features/inventory';
import {
  POS_PAYMENT_METHODS,
  SINGLE_PAYMENT_METHODS,
  type OrderLine,
  type OrderTotals,
  type PosPaymentMethod,
  type SinglePaymentMethod,
} from './types';

/** Default sales tax rate in basis points (800 bps = 8.00%). */
export const TAX_RATE_BPS = 800;

export function isPosPaymentMethod(value: string): value is PosPaymentMethod {
  return POS_PAYMENT_METHODS.some((method) => method === value);
}

export function isSinglePaymentMethod(value: string): value is SinglePaymentMethod {
  return SINGLE_PAYMENT_METHODS.some((method) => method === value);
}

/** Pure integer-cent calculation of cart totals using exact BigInt tax math (AGENTS.md §2.C, §8.C). */
export function calculateOrderTotals(lines: readonly OrderLine[], taxRateBps = TAX_RATE_BPS): OrderTotals {
  const itemCount = sumMinor(lines.map((line) => line.quantity));
  const subtotalCents = sumMinor(lines.map((line) => multiplyMinor(line.unitPriceCents, line.quantity)));
  const taxCents = calculateTaxMinor(subtotalCents, taxRateBps, 'half_up');
  return {
    itemCount,
    subtotalCents,
    taxCents,
    totalCents: sumMinor([subtotalCents, taxCents]),
  };
}

/** Adds 1 unit of `item` to `lines`, capped at `item.quantity`. */
export function addProductToLines(lines: readonly OrderLine[], item: InventoryItem): readonly OrderLine[] {
  if (item.quantity <= 0) return lines;
  const existing = lines.find((line) => line.itemId === item.id);
  if (existing === undefined) {
    return [
      ...lines,
      {
        itemId: item.id,
        name: item.name,
        unitPriceCents: item.priceCents,
        quantity: 1,
        maxStock: item.quantity,
      },
    ];
  }
  if (existing.quantity >= item.quantity) return lines;
  return lines.map((line) =>
    line.itemId === item.id ? { ...line, quantity: line.quantity + 1, maxStock: item.quantity } : line,
  );
}

/** Adjusts a line's quantity by `delta` (-1 or +1); removes the line when it reaches 0. */
export function stepLineQuantity(
  lines: readonly OrderLine[],
  itemId: string,
  delta: -1 | 1,
): readonly OrderLine[] {
  const next: OrderLine[] = [];
  for (const line of lines) {
    if (line.itemId !== itemId) {
      next.push(line);
      continue;
    }
    const updated = Math.min(line.maxStock, line.quantity + delta);
    if (updated > 0) {
      next.push({ ...line, quantity: updated });
    }
  }
  return next;
}
