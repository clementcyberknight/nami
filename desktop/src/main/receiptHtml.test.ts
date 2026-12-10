import { describe, expect, it } from 'vitest';
import type { ThermalReceiptPayload } from '@pos/shared/receipt';
import { renderThermalReceiptHtml } from './receiptHtml';

describe('renderThermalReceiptHtml', () => {
  it('renders an 80mm thermal receipt escaping HTML entities and formatting split payments', () => {
    const payload: ThermalReceiptPayload = {
      orderNumber: '#1049',
      soldAt: '2026-12-09T14:30:00.000Z',
      businessName: 'Maya <Market & Co>',
      cashierName: 'Alex "Owner"',
      customerName: 'Sarah Jenkins',
      lines: [
        {
          itemId: 'i1',
          sku: 'DRY-101',
          name: 'Organic Whole Milk 1L',
          quantity: 2,
          unitPriceCents: 1_450,
          lineTotalCents: 2_900,
        },
      ],
      subtotalCents: 2_900,
      taxRateBps: 800,
      taxCents: 232,
      totalCents: 3_132,
      payment: 'split',
      splitBreakdown: {
        cash: 1_500,
        transfer: 0,
        card: 1_632,
        store_credit: 0,
      },
    };

    const html = renderThermalReceiptHtml(payload);
    expect(html).toContain('@page { size: 80mm auto; margin: 0; }');
    expect(html).toContain('Maya &lt;Market &amp; Co&gt;');
    expect(html).toContain('Alex &quot;Owner&quot;');
    expect(html).toContain('Customer: Sarah Jenkins');
    expect(html).toContain('Organic Whole Milk 1L');
    expect(html).toContain('DRY-101');
    expect(html).toContain('$29.00');
    expect(html).toContain('TAX (8%)');
    expect(html).toContain('$31.32');
    expect(html).toContain('SPLIT PAYMENT');
    expect(html).toContain('$15.00');
    expect(html).toContain('$16.32');
    expect(html).toContain('THANK YOU FOR YOUR VISIT!');
  });
});
