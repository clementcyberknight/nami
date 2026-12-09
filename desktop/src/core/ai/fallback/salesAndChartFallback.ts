import { sumMinor } from '@pos/shared/money';
import { invokeTool, usd, type FallbackContext } from './types';

function detectChartTimeframe(lower: string): 'today' | '7d' | '30d' {
  if (/\bweek|7d\b/.test(lower)) return '7d';

  if (/\bmonth|30d\b/.test(lower)) return '30d';

  return 'today';
}

export async function handleReceiptFallback(ctx: FallbackContext): Promise<string | null> {
  if (/\bprint\s+(?:the\s+|thermal\s+)?receipt\b/.test(ctx.lower)) {
    const res = await invokeTool(ctx.tools.posCheckoutAndReceipt, { action: 'print_receipt' });

    return res?.ok === true
      ? `Sent thermal receipt **${ctx.snapshot.lastReceiptOrderNumber ?? ''}** to the printer.`
      : 'There is no completed sale receipt waiting to print right now.';
  }

  if (/\b(?:next\s+sale|new\s+sale|close\s+receipt|dismiss\s+receipt)\b/.test(ctx.lower)) {
    await invokeTool(ctx.tools.posCheckoutAndReceipt, { action: 'start_new_sale' });

    return 'Closed the receipt and reset the POS terminal for the next sale.';
  }

  return null;
}

export async function handleChartFallback(ctx: FallbackContext): Promise<string | null> {
  const wantsChart =
    !/\b(?:memory|relate|knowledge)\s+graph\b/.test(ctx.lower) &&
    /\b(?:chart|graph|plot|visuali[sz]e|pie|bar\s+chart|line\s+chart)\b/.test(ctx.lower);

  if (!wantsChart) return null;

  const chartType: 'pie' | 'line' | 'bar' = /\bpie\b/.test(ctx.lower)
    ? 'pie'
    : /\b(?:line|trend)\b/.test(ctx.lower)
      ? 'line'
      : 'bar';

  if (/\bpayment\b/.test(ctx.lower)) {
    const sales = await invokeTool(ctx.tools.getSalesRecords, { paymentFilter: 'all' });

    const points = (sales?.paymentBreakdown ?? []).map((p) => ({
      label: p.method.replace('_', ' ').toUpperCase(),
      value: p.revenueDollars,
    }));

    const chartBlock = JSON.stringify({
      chartType: /\bbar\b/.test(ctx.lower) ? 'bar' : 'pie',
      title: 'Sales by Payment Method',
      valueFormat: 'currency',
      data: points.length > 0 ? points : [{ label: 'CASH', value: 0 }],
      message: `${String(sales?.paidOrders ?? 0)} paid transactions totaling ${sales?.totalRevenue ?? '$0.00'}.`,
    });

    return `Here is your revenue breakdown by payment method (${sales?.totalRevenue ?? '$0.00'} across **${String(sales?.paidOrders ?? 0)}** paid orders):\n\n\`\`\`chart\n${chartBlock}\n\`\`\``;
  }

  if (/\b(?:top|product|item|best)\b/.test(ctx.lower)) {
    const tf = detectChartTimeframe(ctx.lower);
    const stats = await invokeTool(ctx.tools.getDashboardStats, { timeframe: tf });

    const points = (stats?.topProducts ?? []).map((p) => ({
      label: p.name,
      value: p.revenueDollars,
    }));

    const chartBlock = JSON.stringify({
      chartType,
      title: `Top Selling Products (${tf})`,
      valueFormat: 'currency',
      data: points,
      message: `${stats?.topProducts[0]?.name ?? 'Top seller'} leads product revenue.`,
    });

    return `Here are the top-selling products by revenue for **${tf}**:\n\n\`\`\`chart\n${chartBlock}\n\`\`\``;
  }

  const tf = detectChartTimeframe(ctx.lower);
  const stats = await invokeTool(ctx.tools.getDashboardStats, { timeframe: tf });

  const points = (stats?.categories ?? []).map((c) => ({
    label: c.category,
    value: c.revenueDollars,
  }));

  const top = stats?.categories[0];

  const chartBlock = JSON.stringify({
    chartType,
    title: `Sales by Category (${tf})`,
    valueFormat: 'currency',
    data: points,
    message:
      top !== undefined
        ? `${top.category} contributes ${top.formattedRevenue} out of ${stats?.revenue ?? '$0.00'}.`
        : 'Category sales comparison.',
  });

  return `Here is the category revenue breakdown for **${tf}** (Total: **${stats?.revenue ?? '$0.00'}**):\n\n\`\`\`chart\n${chartBlock}\n\`\`\``;
}

export async function handleNavigationAndShiftFallback(
  ctx: FallbackContext,
): Promise<string | null> {
  const navMatch =
    /\b(?:go\s+to|switch\s+to|open|show\s+me)\s+(?:the\s+)?(dashboard|pos|point of sale|inventory|sales|tasks|settings)\b/i.exec(
      ctx.text,
    );

  if (
    navMatch?.[1] !== undefined &&
    !/\b(?:what|which|how|summar|chart|top|add|sell)\b/.test(ctx.lower)
  ) {
    const raw = navMatch[1].toLowerCase();

    if (raw === 'settings') {
      await invokeTool(ctx.tools.navigateToPage, {
        page: ctx.snapshot.activePage,
        openSettings: true,
      });

      return 'Opened **Settings**.';
    }

    const page = raw === 'point of sale' ? 'pos' : raw;

    if (
      page === 'dashboard' ||
      page === 'pos' ||
      page === 'inventory' ||
      page === 'sales' ||
      page === 'tasks'
    ) {
      await invokeTool(ctx.tools.navigateToPage, { page });

      return `Switched to **${page.toUpperCase()}**.`;
    }
  }

  if (/\b(?:cash\s+drawer|drawer|shift\s+summary|expected\s+cash|cashbook)\b/.test(ctx.lower)) {
    const shift = await invokeTool(ctx.tools.getShiftAndDrawerSummary, {});

    if (shift?.shiftOpen !== true) {
      return 'No register shift is currently open. You can open one from the **POS** header or tell me `"Open shift with $200"`.';
    }

    return [
      `### Register Shift & Cash Drawer`,
      `- **Status:** Open`,
      `- **Opening Float:** ${shift.openingFloat}`,
      `- **Shift Orders:** ${String(shift.orderCount)} (${shift.grossSales} gross)`,
      `- **Cash Inflow:** ${shift.cashSales}`,
      `- **Card / Transfer / Credit:** ${shift.nonCashSales}`,
      `- **Expected Closing Cash:** **${shift.expectedClosingDrawerCash}**`,
    ].join('\n');
  }

  if (/\b(?:open|start)\s+(?:a\s+|the\s+)?shift\b/.test(ctx.lower)) {
    const amt = /\$?\s*(\d+(?:\.\d+)?)/.exec(ctx.text)?.[1];
    const dollars = amt !== undefined ? Number(amt) : 200;

    const res = await invokeTool(ctx.tools.manageShiftAndTax, {
      action: 'open_shift',
      openingCashDollars: dollars,
    });

    return res !== undefined && 'openingFloat' in res
      ? `Opened a new POS shift with an opening float of **${res.openingFloat}**.`
      : 'A shift is already open.';
  }

  const taxMatch =
    /\b(?:set|change|update)\s+(?:pos\s+|sales\s+)?tax(?:\s+rate)?\s+(?:to\s+)?(\d+(?:\.\d+)?)\s*%?/i.exec(
      ctx.text,
    );

  if (taxMatch?.[1] !== undefined) {
    const res = await invokeTool(ctx.tools.manageShiftAndTax, {
      action: 'set_tax_rate',
      taxRatePercent: Number(taxMatch[1]),
    });

    return res !== undefined && 'taxRate' in res
      ? `Updated POS sales tax rate to **${res.taxRate}**.`
      : 'Please specify a tax rate between 0% and 50%.';
  }

  return null;
}

export async function handleSalesSummaryFallback(ctx: FallbackContext): Promise<string | null> {
  if (/\b(?:top\s+selling|best\s+sell|popular\s+items)\b/.test(ctx.lower)) {
    const tf = detectChartTimeframe(ctx.lower);
    const stats = await invokeTool(ctx.tools.getDashboardStats, { timeframe: tf });

    const rows = (stats?.topProducts ?? [])
      .map(
        (p, i) =>
          `${String(i + 1)}. **${p.name}** (${p.category}) — **${String(p.unitsSold)}** sold · **${p.formattedRevenue}**`,
      )
      .join('\n');

    return `### Top Selling Items (${tf})\n${rows}`;
  }

  if (/\b(?:sales|revenue|dashboard|overview|performance|orders|today)\b/.test(ctx.lower)) {
    const tf = /\byear\b/.test(ctx.lower) ? 'year' : detectChartTimeframe(ctx.lower);
    const stats = await invokeTool(ctx.tools.getDashboardStats, { timeframe: tf });
    const sales = await invokeTool(ctx.tools.getSalesRecords, { paymentFilter: 'all' });

    const totalPaidCents = sumMinor(
      ctx.snapshot.sales.filter((s) => s.status === 'paid').map((s) => s.totalCents),
    );

    const paymentBullets = (sales?.paymentBreakdown ?? [])
      .map((p) => `  - **${p.method.replace('_', ' ')}:** ${p.formatted}`)
      .join('\n');

    return [
      `### Store Performance (${tf})`,
      `- **Dashboard Revenue:** **${stats?.revenue ?? '$0.00'}** (${(stats?.revenueDeltaPercent ?? 0) >= 0 ? '+' : ''}${String(stats?.revenueDeltaPercent ?? 0)}% vs prior period)`,
      `- **Orders:** **${String(stats?.orders ?? 0)}** · **Average Ticket:** ${stats?.averageOrder ?? '$0.00'} · **Items Sold:** ${String(stats?.itemsSold ?? 0)}`,
      `- **Recent Ledger Transactions:** ${String(sales?.paidOrders ?? 0)} paid (${usd(totalPaidCents)})`,
      paymentBullets ? `- **Payment Breakdown:**\n${paymentBullets}` : '',
      stats?.topProducts[0] !== undefined
        ? `- **Top Seller:** ${stats.topProducts[0].name} (${String(stats.topProducts[0].unitsSold)} sold · ${stats.topProducts[0].formattedRevenue})`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  return null;
}
