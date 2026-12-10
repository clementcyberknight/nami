import { describe, expect, it } from 'vitest';
import type { InventoryItem } from '@/features/inventory';
import { addProductToLines, calculateOrderTotals, stepLineQuantity } from './domain';

const SAMPLE_ITEM: InventoryItem = {
  id: 'p1',
  sku: 'DRY-101',
  barcode: '8901012001014',
  name: 'Organic Whole Milk 1L',
  category: 'Dairy & Fresh',
  priceCents: 1_450,
  quantity: 2,
  unit: 'cartons',
  reorderLevel: 5,
  expiresOn: null,
  imageUrl: null,
};

describe('POS order domain', () => {
  it('adds a product, increments up to stock limit, and computes integer cent totals', () => {
    const once = addProductToLines([], SAMPLE_ITEM);
    const twice = addProductToLines(once, SAMPLE_ITEM);
    const capped = addProductToLines(twice, SAMPLE_ITEM);

    expect(capped).toHaveLength(1);
    expect(capped[0]?.quantity).toBe(2);

    const totals = calculateOrderTotals(capped);
    expect(totals).toEqual({
      itemCount: 2,
      subtotalCents: 2_900,
      taxCents: 232,
      totalCents: 3_132,
    });
  });

  it('steps line quantity down and removes the line at zero', () => {
    const lines = addProductToLines(addProductToLines([], SAMPLE_ITEM), SAMPLE_ITEM);
    const decremented = stepLineQuantity(lines, 'p1', -1);
    expect(decremented[0]?.quantity).toBe(1);

    const empty = stepLineQuantity(decremented, 'p1', -1);
    expect(empty).toHaveLength(0);
  });
});
