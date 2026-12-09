export const STOCK_STATUSES = ['in_stock', 'low', 'out'] as const;
export type StockStatus = (typeof STOCK_STATUSES)[number];

/** Money is integer minor units (cents), per AGENTS.md §2.C. */
export interface InventoryItem {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly priceCents: number;
  /** Stock on hand, in `unit`. */
  readonly quantity: number;
  readonly unit: string;
  /** Reorder when stock falls to this level or below. */
  readonly reorderLevel: number;
  /** `YYYY-MM-DD`, or null for items that do not expire. */
  readonly expiresOn: string | null;
  /** Local data URL or asset URL for the product photo, or null when unset. */
  readonly imageUrl: string | null;
}

export type NewInventoryItem = Omit<InventoryItem, 'id'>;

export function stockStatus(item: InventoryItem): StockStatus {
  if (item.quantity <= 0) return 'out';
  if (item.quantity <= item.reorderLevel) return 'low';
  return 'in_stock';
}
