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

/** Adds `quantity` units of `item` to `lines`, capped at `item.quantity`. */
export function addProductQuantityToLines(
  lines: readonly OrderLine[],
  item: InventoryItem,
  quantity: number,
): readonly OrderLine[] {
  const safeQty = Math.trunc(quantity);

  if (item.quantity <= 0 || safeQty <= 0) return lines;
  const existing = lines.find((line) => line.itemId === item.id);

  if (existing === undefined) {
    return [
      ...lines,
      {
        itemId: item.id,
        sku: item.sku,
        name: item.name,
        unitPriceCents: item.priceCents,
        quantity: Math.min(item.quantity, safeQty),
        maxStock: item.quantity,
      },
    ];
  }

  const nextQty = Math.min(item.quantity, existing.quantity + safeQty);

  return lines.map((line) =>
    line.itemId === item.id ? { ...line, quantity: nextQty, maxStock: item.quantity } : line,
  );
}

/** Adds 1 unit of `item` to `lines`, capped at `item.quantity`. */
export function addProductToLines(lines: readonly OrderLine[], item: InventoryItem): readonly OrderLine[] {
  return addProductQuantityToLines(lines, item, 1);
}

/** Sets exact quantity for `item` in `lines` (0 removes the line), capped at `item.quantity`. */
export function setProductQuantityInLines(
  lines: readonly OrderLine[],
  item: InventoryItem,
  quantity: number,
): readonly OrderLine[] {
  const safeQty = Math.trunc(quantity);

  if (safeQty <= 0 || item.quantity <= 0) {
    return lines.filter((line) => line.itemId !== item.id);
  }

  const capped = Math.min(item.quantity, safeQty);
  const existing = lines.find((line) => line.itemId === item.id);

  if (existing === undefined) {
    return [
      ...lines,
      {
        itemId: item.id,
        sku: item.sku,
        name: item.name,
        unitPriceCents: item.priceCents,
        quantity: capped,
        maxStock: item.quantity,
      },
    ];
  }

  return lines.map((line) =>
    line.itemId === item.id ? { ...line, quantity: capped, maxStock: item.quantity } : line,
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
