import { formatBpsPercent, minorToDecimalString } from '@pos/shared/money';
import type { ThermalReceiptPayload } from '@pos/shared/receipt';

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function usd(cents: number): string {
  return `$${minorToDecimalString(cents)}`;
}

const PAYMENT_LABELS: Readonly<Record<ThermalReceiptPayload['payment'], string>> = {
  cash: 'CASH',
  transfer: 'BANK TRANSFER',
  card: 'CARD / POS',
  store_credit: 'STORE CREDIT',
  split: 'SPLIT PAYMENT',
};

export function renderThermalReceiptHtml(receipt: ThermalReceiptPayload): string {
  const soldDate = new Date(receipt.soldAt);

  const dateStr = soldDate.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

  const timeStr = soldDate.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const itemRows = receipt.lines
    .map((line) => {
      const skuLabel =
        line.sku !== undefined && line.sku !== ''
          ? `<span>${escapeHtml(line.sku)}</span>`
          : '<span>each</span>';

      return `
      <div class="item">
        <p class="item-name">${escapeHtml(line.name)}</p>
        <div class="grid-row">
          ${skuLabel}
          <span class="qty">${String(line.quantity)}</span>
          <span class="money">${usd(line.unitPriceCents)}</span>
          <span class="money">${usd(line.lineTotalCents)}</span>
        </div>
      </div>`;
    })
    .join('');

  let splitRows = `<div class="pay-row"><span>AMOUNT TENDERED:</span><span>${usd(receipt.totalCents)}</span></div>`;

  if (receipt.payment === 'split' && receipt.splitBreakdown !== null) {
    const splitEntries: readonly (readonly [string, number])[] = [
      ['CASH', receipt.splitBreakdown.cash],
      ['TRANSFER', receipt.splitBreakdown.transfer],
      ['CARD / POS', receipt.splitBreakdown.card],
      ['STORE CREDIT', receipt.splitBreakdown.store_credit],
    ];

    splitRows = splitEntries
      .flatMap(([label, amount]) =>
        amount > 0
          ? [`<div class="pay-row"><span>${label}:</span><span>${usd(amount)}</span></div>`]
          : [],
      )
      .join('');
  }

  const customerRow =
    receipt.customerName !== undefined && receipt.customerName !== ''
      ? `<div class="meta-row"><span>Customer: ${escapeHtml(receipt.customerName)}</span><span></span></div>`
      : '';

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>Receipt ${escapeHtml(receipt.orderNumber)}</title>
<style>
  @page { size: 80mm auto; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; color: #000; }
  .root { width: 80mm; max-width: 80mm; margin: 0 auto; padding: 5mm 4mm; font-family: "Courier New", Courier, monospace; font-size: 10px; line-height: 1.35; }
  .title { text-align: center; font-size: 13px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; margin: 0 0 6px; }
  .rule { border: none; border-top: 1px dashed #000; margin: 6px 0; }
  .meta-row, .pay-row { display: flex; justify-content: space-between; gap: 8px; font-size: 9px; margin-top: 2px; }
  .grid-head, .grid-row { display: grid; grid-template-columns: minmax(0, 1fr) 2rem 4.2rem 4.5rem; column-gap: 6px; align-items: baseline; }
  .grid-head { font-size: 8px; font-weight: 700; margin-bottom: 4px; }
  .qty { text-align: center; }
  .money { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; font-size: 9px; }
  .item { margin-bottom: 5px; padding-bottom: 4px; border-bottom: 1px dotted #ccc; }
  .item:last-child { border-bottom: none; margin-bottom: 0; }
  .item-name { font-size: 9px; font-weight: 700; text-transform: uppercase; margin: 0 0 2px; }
  .total-row { display: flex; justify-content: space-between; font-size: 12px; font-weight: 700; padding-top: 4px; border-top: 1px solid #000; margin-top: 6px; }
  .footer { text-align: center; font-size: 9px; margin-top: 8px; }
</style>
</head>
<body>
  <div class="root">
    <p class="title">${escapeHtml(receipt.businessName)}</p>
    <hr class="rule" />
    <div class="meta-row"><span>Date: ${escapeHtml(dateStr)}</span><span>Time: ${escapeHtml(timeStr)}</span></div>
    <div class="meta-row"><span>Receipt: ${escapeHtml(receipt.orderNumber)}</span><span>Cashier: ${escapeHtml(receipt.cashierName)}</span></div>
    ${customerRow}
    <div class="meta-row"><span>Terminal: POS-01</span><span></span></div>
    <hr class="rule" />
    <div class="grid-head"><span>ITEM</span><span class="qty">QTY</span><span class="money">PRICE</span><span class="money">TOTAL</span></div>
    <div>${itemRows}</div>
    <hr class="rule" />
    <div class="pay-row"><span>SUBTOTAL:</span><span>${usd(receipt.subtotalCents)}</span></div>
    <div class="pay-row"><span>TAX (${escapeHtml(formatBpsPercent(receipt.taxRateBps))}):</span><span>${usd(receipt.taxCents)}</span></div>
    <div class="total-row"><span>TOTAL:</span><span>${usd(receipt.totalCents)}</span></div>
    <div style="margin-top:6px;">
      <div class="pay-row"><span>PAYMENT METHOD:</span><span>${PAYMENT_LABELS[receipt.payment]}</span></div>
      ${splitRows}
      <div class="pay-row"><span>CHANGE:</span><span>$0.00</span></div>
    </div>
    <hr class="rule" />
    <div class="footer"><strong>THANK YOU FOR YOUR VISIT!</strong></div>
  </div>
</body>
</html>`;
}
