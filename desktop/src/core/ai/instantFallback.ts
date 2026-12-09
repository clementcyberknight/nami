import type { AgentAppSnapshot } from '@pos/shared/aiAgent';
import { minorToDecimalString, sumMinor } from '@pos/shared/money';
import { createPersonalAgentTools, type CoreToolHooks } from './tools';

function usd(cents: number): string {
  return `$${minorToDecimalString(cents)}`;
}

function isAsyncIterable<T>(value: T | AsyncIterable<T>): value is AsyncIterable<T> {
  return typeof value === 'object' && value !== null && Symbol.asyncIterator in value;
}

interface ExecutableTool<TInput, TOutput> {
  readonly execute?: (
    input: TInput,
    options: {
      readonly toolCallId: string;
      readonly messages: never[];
      readonly context: Record<string, unknown>;
    },
  ) => PromiseLike<TOutput | AsyncIterable<TOutput>> | TOutput | AsyncIterable<TOutput>;
}

async function invokeTool<TInput, TOutput>(
  toolDef: ExecutableTool<TInput, TOutput>,
  input: TInput,
): Promise<TOutput | undefined> {
  if (toolDef.execute === undefined) return undefined;
  const raw = await toolDef.execute(input, {
    toolCallId: `instant-${crypto.randomUUID()}`,
    messages: [],
    context: {},
  });
  if (isAsyncIterable(raw)) {
    let last: TOutput | undefined;
    for await (const chunk of raw) {
      last = chunk;
    }
    return last;
  }
  return raw;
}

/**
 * Offline zero-config personal agent engine that executes the exact same AI SDK tools
 * (`createPersonalAgentTools`), emitting `tool_step` and `ui_action` events and producing
 * clean Markdown + `chart` JSON blocks when no external LLM runtime is active.
 */
export async function runInstantAgentFallback(
  prompt: string,
  snapshot: AgentAppSnapshot,
  hooks: CoreToolHooks,
): Promise<string> {
  const text = prompt.trim();
  const lower = text.toLowerCase();
  const tools = createPersonalAgentTools(snapshot, hooks);
  const wantsChart = /\b(?:chart|graph|plot|visuali[sz]e|pie|bar\s+chart|line\s+chart)\b/.test(
    lower,
  );
  const chartType: 'pie' | 'line' | 'bar' = /\bpie\b/.test(lower)
    ? 'pie'
    : /\b(?:line|trend)\b/.test(lower)
      ? 'line'
      : 'bar';

  // 1. Receipt printing & starting next sale
  if (/\bprint\s+(?:the\s+|thermal\s+)?receipt\b/.test(lower)) {
    const res = await invokeTool(tools.posCheckoutAndReceipt, { action: 'print_receipt' });
    return res?.ok === true
      ? `Sent thermal receipt **${snapshot.lastReceiptOrderNumber ?? ''}** to the printer.`
      : 'There is no completed sale receipt waiting to print right now.';
  }

  if (/\b(?:next\s+sale|new\s+sale|close\s+receipt|dismiss\s+receipt)\b/.test(lower)) {
    await invokeTool(tools.posCheckoutAndReceipt, { action: 'start_new_sale' });
    return 'Closed the receipt and reset the POS terminal for the next sale.';
  }

  // 2. Charts & Visualizations (payment method chart, category chart, top items chart)
  if (wantsChart && /\bpayment\b/.test(lower)) {
    const sales = await invokeTool(tools.getSalesRecords, { paymentFilter: 'all' });
    const points = (sales?.paymentBreakdown ?? []).map((p) => ({
      label: p.method.replace('_', ' ').toUpperCase(),
      value: p.revenueDollars,
    }));
    const chartBlock = JSON.stringify({
      chartType: /\bbar\b/.test(lower) ? 'bar' : 'pie',
      title: 'Sales by Payment Method',
      valueFormat: 'currency',
      data: points.length > 0 ? points : [{ label: 'CASH', value: 0 }],
      message: `${String(sales?.paidOrders ?? 0)} paid transactions totaling ${sales?.totalRevenue ?? '$0.00'}.`,
    });
    return `Here is your revenue breakdown by payment method (${sales?.totalRevenue ?? '$0.00'} across **${String(sales?.paidOrders ?? 0)}** paid orders):\n\n\`\`\`chart\n${chartBlock}\n\`\`\``;
  }

  if (wantsChart && /\b(?:top|product|item|best)\b/.test(lower)) {
    const tf = /\bweek|7d\b/.test(lower) ? '7d' : /\bmonth|30d\b/.test(lower) ? '30d' : 'today';
    const stats = await invokeTool(tools.getDashboardStats, { timeframe: tf });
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

  if (wantsChart) {
    const tf = /\bweek|7d\b/.test(lower) ? '7d' : /\bmonth|30d\b/.test(lower) ? '30d' : 'today';
    const stats = await invokeTool(tools.getDashboardStats, { timeframe: tf });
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

  // 3. Navigation
  const navMatch =
    /\b(?:go\s+to|switch\s+to|open|show\s+me)\s+(?:the\s+)?(dashboard|pos|point of sale|inventory|sales|tasks|settings)\b/i.exec(
      text,
    );
  if (
    navMatch?.[1] !== undefined &&
    !/\b(?:what|which|how|summar|chart|top|add|sell)\b/.test(lower)
  ) {
    const raw = navMatch[1].toLowerCase();
    if (raw === 'settings') {
      await invokeTool(tools.navigateToPage, { page: snapshot.activePage, openSettings: true });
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
      await invokeTool(tools.navigateToPage, { page });
      return `Switched to **${page.toUpperCase()}**.`;
    }
  }

  // 4. Cash drawer & shift summary
  if (/\b(?:cash\s+drawer|drawer|shift\s+summary|expected\s+cash|cashbook)\b/.test(lower)) {
    const shift = await invokeTool(tools.getShiftAndDrawerSummary, {});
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

  // 5. Open / close shift & tax rate
  if (/\b(?:open|start)\s+(?:a\s+|the\s+)?shift\b/.test(lower)) {
    const amt = /\$?\s*(\d+(?:\.\d+)?)/.exec(text)?.[1];
    const dollars = amt !== undefined ? Number(amt) : 200;
    const res = await invokeTool(tools.manageShiftAndTax, {
      action: 'open_shift',
      openingCashDollars: dollars,
    });
    return res !== undefined && 'openingFloat' in res && typeof res.openingFloat === 'string'
      ? `Opened a new POS shift with an opening float of **${res.openingFloat}**.`
      : 'A shift is already open.';
  }

  const taxMatch =
    /\b(?:set|change|update)\s+(?:pos\s+|sales\s+)?tax(?:\s+rate)?\s+(?:to\s+)?(\d+(?:\.\d+)?)\s*%?/i.exec(
      text,
    );
  if (taxMatch?.[1] !== undefined) {
    const res = await invokeTool(tools.manageShiftAndTax, {
      action: 'set_tax_rate',
      taxRatePercent: Number(taxMatch[1]),
    });
    return res !== undefined && 'taxRate' in res && typeof res.taxRate === 'string'
      ? `Updated POS sales tax rate to **${res.taxRate}**.`
      : 'Please specify a tax rate between 0% and 50%.';
  }

  // 6. Add product to Inventory
  const addInv =
    /\b(?:add|create|enter)\s+(?:inventory\s+|new\s+)?(?:product|stock|item)\s+(?:(\d+)\s+)?([a-z0-9][a-z0-9\s'-]+?)(?:\s+in\s+([a-z]+))?\s+(?:at|for)\s+\$?(\d+(?:\.\d+)?)/i.exec(
      text,
    );
  if (addInv?.[2] !== undefined && addInv[4] !== undefined) {
    const qty = addInv[1] !== undefined ? Number(addInv[1]) : 25;
    const rawCat = addInv[3]?.trim();
    const category =
      rawCat !== undefined && rawCat !== ''
        ? `${rawCat.charAt(0).toUpperCase()}${rawCat.slice(1).toLowerCase()}`
        : 'Mains';
    const res = await invokeTool(tools.addInventoryProduct, {
      name: addInv[2].trim(),
      category,
      priceDollars: Number(addInv[4]),
      quantity: qty,
    });
    return `Added **${res?.product.name ?? addInv[2].trim()}** (${category}) to Inventory at **${res?.product.price ?? ''}** with **${String(qty)}** units in stock.`;
  }

  // 7. Restock / low stock / expiring inventory queries
  if (/\b(?:restock|low\s+stock|out\s+of\s+stock|expir|spoil|stock|inventory)\b/.test(lower)) {
    const filter: 'out' | 'low' | 'expiring' | 'all' = /\bout\s+of\s+stock\b/.test(lower)
      ? 'out'
      : /\b(?:restock|low)\b/.test(lower)
        ? 'low'
        : /\bexpir/.test(lower)
          ? 'expiring'
          : 'all';
    const inv = await invokeTool(tools.getInventoryStock, { filter });
    const items = inv?.items ?? [];
    if (items.length === 0) {
      return `Checked **${String(inv?.totalTracked ?? 0)}** inventory products — no items currently match **${filter}** alerts.`;
    }
    const bulletRows = items
      .slice(0, 8)
      .map(
        (i) =>
          `- **${i.name}** (${i.category}) — **${String(i.quantity)} ${i.unit}** on hand (reorder at ${String(i.reorderLevel)}${i.expiresOn !== null ? `, expires ${i.expiresOn}` : ''})`,
      )
      .join('\n');
    return `Found **${String(items.length)}** item(s) matching **${filter}** (${String(inv?.lowStockCount ?? 0)} low, ${String(inv?.outOfStockCount ?? 0)} out of stock, ${String(inv?.expiringCount ?? 0)} expiring this week):\n\n${bulletRows}`;
  }

  // 8. Tasks
  const addTask = /\b(?:add|create)\s+task\s*:?\s+(.+)/i.exec(text);
  if (addTask?.[1] !== undefined) {
    const priority = /\bhigh\s+priority\b/i.test(lower)
      ? 'high'
      : /\blow\s+priority\b/i.test(lower)
        ? 'low'
        : 'medium';
    const cleanTitle = addTask[1].replace(/\b(?:high|medium|low)\s+priority\b/gi, '').trim();
    await invokeTool(tools.manageTasks, { action: 'create', title: cleanTitle, priority });
    return `Created task **${cleanTitle}** in **To Do** (${priority} priority).`;
  }
  if (/\btasks?\b|\btodo\b|\bbacklog\b/.test(lower)) {
    const list = await invokeTool(tools.manageTasks, { action: 'list' });
    const tasksList = list !== undefined && 'tasks' in list ? list.tasks : [];
    const count = list !== undefined && 'count' in list ? list.count : 0;
    if (count === 0) return 'Your Tasks board is clear — no open tasks right now.';
    return tasksList
      .map((t) => `- **${t.title}** — \`${t.status.replace('_', ' ')}\` (${t.priority})`)
      .join('\n');
  }

  // 9. Ring up POS order
  const sellMatch =
    /\b(?:add|sell|ring\s+up)\s+(?:(\d+)\s*(?:x|×)?\s+)?(.+?)(?:\s+(?:on|with|via|by)\s+(cash|card|transfer|store\s+credit))?$/i.exec(
      text,
    );
  if (sellMatch?.[2] !== undefined) {
    const qty = sellMatch[1] !== undefined ? Number(sellMatch[1]) : 1;
    const prodQuery = sellMatch[2].replace(/\s+to\s+(?:the\s+)?(?:pos|cart|order)$/i, '').trim();
    const res = await invokeTool(tools.posManageCart, {
      operation: 'add',
      productQuery: prodQuery,
      quantity: qty,
    });
    if (res !== undefined && 'added' in res && typeof res.added === 'string') {
      let note = `Added **${String(res.quantity)} × ${res.added}** to the POS cart (Cart total: **${res.cartTotal}**).`;
      if (sellMatch[3] !== undefined) {
        const rawMethod = sellMatch[3].toLowerCase().replace(/\s+/g, '_');
        const method =
          rawMethod === 'card' || rawMethod === 'transfer' || rawMethod === 'store_credit'
            ? rawMethod
            : 'cash';
        await invokeTool(tools.posConfigurePayment, { mode: 'single', singleMethod: method });
        note += ` Payment set to **${method.replace('_', ' ')}**.`;
      }
      return note;
    }
    if (res !== undefined && 'message' in res && typeof res.message === 'string') {
      return res.message;
    }
  }

  // 10. Top selling products
  if (/\b(?:top\s+selling|best\s+sell|popular\s+items)\b/.test(lower)) {
    const tf = /\bweek|7d\b/.test(lower) ? '7d' : /\bmonth|30d\b/.test(lower) ? '30d' : 'today';
    const stats = await invokeTool(tools.getDashboardStats, { timeframe: tf });
    const rows = (stats?.topProducts ?? [])
      .map(
        (p, i) =>
          `${String(i + 1)}. **${p.name}** (${p.category}) — **${String(p.unitsSold)}** sold · **${p.formattedRevenue}**`,
      )
      .join('\n');
    return `### Top Selling Items (${tf})\n${rows}`;
  }

  // 11. Today's store sales / dashboard summary (default analytics query)
  if (/\b(?:sales|revenue|dashboard|overview|performance|orders|today)\b/.test(lower)) {
    const tf = /\bweek|7d\b/.test(lower)
      ? '7d'
      : /\bmonth|30d\b/.test(lower)
        ? '30d'
        : /\byear\b/.test(lower)
          ? 'year'
          : 'today';
    const stats = await invokeTool(tools.getDashboardStats, { timeframe: tf });
    const sales = await invokeTool(tools.getSalesRecords, { paymentFilter: 'all' });
    const totalPaidCents = sumMinor(
      snapshot.sales.filter((s) => s.status === 'paid').map((s) => s.totalCents),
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

  return [
    `I'm **Maya AI**, your personal operations agent for **${snapshot.businessName}**. Try asking me:`,
    `- *"What are today's store sales?"*`,
    `- *"Show a chart of sales by category"* or *"Show a pie chart of sales by payment method"*`,
    `- *"Which products need restocking?"*`,
    `- *"Sell 2 Grilled Chicken Bowls on card"* or *"Print the receipt"*`,
    `- *"Cash drawer & shift summary"*`,
  ].join('\n');
}
