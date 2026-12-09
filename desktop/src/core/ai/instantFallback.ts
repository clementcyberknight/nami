import type { AgentAppSnapshot } from '@pos/shared/aiAgent';
import type { MemoryTopic } from '@pos/shared/memory';
import { minorToDecimalString, sumMinor } from '@pos/shared/money';
import type { RelateMemoryClient } from '../memory/relateClient';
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
function inferMemoryTopic(lower: string): MemoryTopic {
  if (/\b(?:supplier|vendor|delivery|invoice|farm|roaster)\b/.test(lower)) return 'Suppliers';
  if (/\b(?:guest|vip|allergy|allergic|table|booth|customer)\b/.test(lower)) return 'VIP';
  if (/\b(?:kitchen|prep|grill|cooler|oven|espresso|gasket|recipe)\b/.test(lower)) return 'Kitchen';
  if (/\b(?:prefer|owner|report|briefing|style)\b/.test(lower)) return 'OwnerPreferences';
  if (/\b(?:stock|reorder|par|expiry)\b/.test(lower)) return 'Inventory';
  if (/\b(?:comp|policy|front|floor|cashier|receipt)\b/.test(lower)) return 'FrontOfHouse';
  return 'BusinessProfile';
}

function deriveFactSlot(topic: MemoryTopic, factText: string): string {
  const words = factText
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 2 && !['the', 'that', 'our', 'for', 'and', 'with', 'are'].includes(w))
    .slice(0, 4);
  const slug = words.length > 0 ? words.join('-') : 'general';
  return `${topic.toLowerCase()}/${slug}`;
}

export async function runInstantAgentFallback(
  prompt: string,
  snapshot: AgentAppSnapshot,
  hooks: CoreToolHooks,
  history: readonly { readonly role: 'user' | 'assistant'; readonly content: string }[] = [],
  relateMemory?: RelateMemoryClient,
): Promise<string> {
  const text = prompt.trim();
  const lower = text.toLowerCase();
  const tools = createPersonalAgentTools(snapshot, hooks, relateMemory);

  // Follow-up confirmation for destructive product deletion
  const lastAssistant = [...history].reverse().find((turn) => turn.role === 'assistant')?.content;
  const pendingDeleteMatch =
    lastAssistant !== undefined
      ? /Confirm deletion of \*\*([^*]+)\*\*/.exec(lastAssistant)?.[1]
      : undefined;
  if (
    pendingDeleteMatch !== undefined &&
    /^(?:yes|yeah|yep|confirm|confirmed|delete it|do it|proceed|sure|ok|okay)\b/i.test(text)
  ) {
    const delRes = await invokeTool(tools.deleteInventoryProduct, {
      productQuery: pendingDeleteMatch,
      confirmed: true,
    });
    if (delRes?.ok === true && !delRes.needsConfirmation) {
      return `Deleted **${delRes.deleted}** from Inventory and removed it from the POS catalog.`;
    }
  }
  if (pendingDeleteMatch !== undefined && /^(?:no|nope|cancel|stop|keep)\b/i.test(text)) {
    return `Cancelled — **${pendingDeleteMatch}** was kept in Inventory.`;
  }
  // 0. Relate by Neo4j Connected Memory Graph (./data/memory.rl)
  if (relateMemory !== undefined) {
    // 0a. Save / supersede a business or owner fact ("Remember that ...")
    const rememberMatch =
      /^(?:please\s+)?(?:remember|memorize|save\s+to\s+memory|keep\s+in\s+mind)(?:\s+that)?\s*:?\s+(.+)/i.exec(
        text,
      );
    if (rememberMatch?.[1] !== undefined) {
      const factBody = rememberMatch[1].trim();
      const topic = inferMemoryTopic(lower);
      const slot = /\bprimary\b.*\b(?:supplier|beef|chicken|protein)\b/i.test(factBody)
        ? 'supplier/primary-protein'
        : /\b(?:briefing|closing\s+report)\b/i.test(factBody)
          ? 'owner/closing-report-style'
          : deriveFactSlot(topic, factBody);
      const saved = await invokeTool(tools.rememberBusinessFact, {
        slot,
        text: factBody,
        topic,
      });
      if (saved?.ok === true) {
        const supersededNote =
          saved.supersededText !== null
            ? `\n- **Superseded prior fact (\`[:SUPERSEDES]\`):** *"${saved.supersededText}"*`
            : '';
        return [
          `Saved to your persistent **Relate** knowledge graph (\`./data/memory.rl\`):`,
          `- **Fact:** ${saved.text}`,
          `- **Topic:** \`${saved.topic}\` · **Slot:** \`${saved.slot}\`${supersededNote}`,
          `- **Graph State:** ${String(saved.graphNodes)} nodes · ${String(saved.graphRelationships)} relationships`,
        ].join('\n');
      }
    }

    // 0b. Log a shift handoff note ("Log shift note: ...")
    const noteMatch =
      /^(?:please\s+)?(?:log|record|add)\s+(?:a\s+)?(?:shift\s+|handoff\s+)?note\s*:?\s+(.+)/i.exec(
        text,
      );
    if (noteMatch?.[1] !== undefined) {
      const noteText = noteMatch[1].trim();
      const topic = inferMemoryTopic(lower);
      const severity: 'urgent' | 'warning' | 'info' = /\b(?:urgent|broken|leak|critical)\b/i.test(
        noteText,
      )
        ? 'urgent'
        : /\b(?:short|late|issue|warn|hot|drop)\b/i.test(noteText)
          ? 'warning'
          : 'info';
      const logged = await invokeTool(tools.logShiftNote, {
        text: noteText,
        topic,
        severity,
      });
      if (logged?.ok === true) {
        return `Logged shift note into **Relate** (\`./data/memory.rl\` → \`(:Staff)-[:LOGGED]->(:Note)-[:ABOUT]->(:Topic {name: '${topic}'})\`):\n- "${noteText}"`;
      }
    }

    // 0c. Create or complete a shift reminder ("Remind me to ...", "Complete reminder ...")
    const completeRemMatch =
      /^(?:please\s+)?(?:complete|finish|check\s+off|done\s+with)\s+reminder\s*:?\s+(.+)/i.exec(
        text,
      );
    if (completeRemMatch?.[1] !== undefined) {
      const res = await invokeTool(tools.manageMemoryReminders, {
        action: 'complete',
        textOrQuery: completeRemMatch[1].trim(),
      });
      return res?.summary ?? 'Checked Relate reminders.';
    }

    const createRemMatch =
      /^(?:please\s+)?remind\s+(?:me|us|staff|kitchen)\s+(?:(tomorrow[^,]*?|tonight[^,]*?|right\s+now|at\s+[\d:apm\s]+|in\s+\d+(?:\.\d+)?\s+\w+)\s+)?to\s+(.+)/i.exec(
        text,
      );
    if (createRemMatch?.[2] !== undefined) {
      const rawBody = createRemMatch[2].trim();
      const trailingTime =
        /\s+\b(in\s+\d+(?:\.\d+)?\s*(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?)|tomorrow(?:\s+at\s+[\d:apm\s]+)?|tonight(?:\s+at\s+[\d:apm\s]+)?|at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)|right\s+now)[.!?]*$/i.exec(
          rawBody,
        );
      const dueText = createRemMatch[1]?.trim() ?? trailingTime?.[1]?.trim() ?? 'Next shift';
      const remText =
        createRemMatch[1] === undefined && trailingTime !== null
          ? rawBody.slice(0, trailingTime.index).trim()
          : rawBody.replace(/[.!?]+$/, '').trim();
      const topic = inferMemoryTopic(lower);
      const res = await invokeTool(tools.manageMemoryReminders, {
        action: 'create',
        textOrQuery: remText,
        topic,
        dueText,
        priority: /\b(?:urgent|asap|high)\b/i.test(lower) ? 'high' : 'medium',
      });
      return res?.summary ?? `Created reminder "${remText}" in Relate.`;
    }

    // 0d. Save guest allergy / preference ("Save guest <Name>: ...")
    const guestSaveMatch =
      /^(?:save|add|update)\s+guest\s+([a-z][a-z\s'-]+?)\s*[:,-]\s*(.+)/i.exec(text);
    if (guestSaveMatch?.[1] !== undefined && guestSaveMatch[2] !== undefined) {
      const gName = guestSaveMatch[1].trim();
      const details = guestSaveMatch[2].trim();
      const isAllergy = /\ballerg|intoleran|celiac|gluten|peanut|shellfish|dairy\b/i.test(details);
      const res = await invokeTool(tools.upsertGuestMemory, {
        name: gName,
        ...(isAllergy ? { allergies: details } : { preferences: details }),
        vipTier: /\bvip\b/i.test(details) ? 'vip' : 'regular',
      });
      return res?.summary ?? `Updated guest ${gName} in Relate.`;
    }

    // 0e. Connected Shift Briefing & Relate Memory Recall
    const isFullBriefing =
      /\b(?:shift\s+briefing|handoff\s+briefing|connected\s+memory|what\s+do\s+you\s+remember|memory\s+graph|relate\s+graph|business\s+memory)\b/i.test(
        lower,
      );
    const entityRecallMatch =
      /\b(?:who\s+is|guest\s+memory\s+for|allergies?\s+for|preferences?\s+for|what\s+about|supplier\s+info\s+for|tell\s+me\s+about)\s+([a-z][a-z0-9\s'-]+?)[?.!]*$/i.exec(
        text,
      );
    if (isFullBriefing || entityRecallMatch?.[1] !== undefined) {
      const searchQ = isFullBriefing ? undefined : entityRecallMatch?.[1]?.trim();
      const mem = await invokeTool(tools.recallConnectedMemory, {
        ...(searchQ !== undefined ? { query: searchQ } : {}),
      });
      if (mem?.ok === true) {
        const factBullets = mem.facts
          .slice(0, 6)
          .map(
            (f) =>
              `- **[${f.topic}]** ${f.text}${f.supersededText !== null ? ` *(superseded: "${f.supersededText}")*` : ''}`,
          )
          .join('\n');
        const remBullets = mem.openReminders
          .slice(0, 5)
          .map(
            (r) =>
              `- **[${r.priority.toUpperCase()} · ${r.dueText}]** ${r.text}${r.triggeredByNote !== null ? ` *(triggered by note: "${r.triggeredByNote}")*` : ''}`,
          )
          .join('\n');
        const guestBullets = mem.guests
          .slice(0, 4)
          .map(
            (g) =>
              `- **${g.name}** (\`${g.vipTier}\`) — **Allergies:** ${g.allergies} · **Preferences:** ${g.preferences}${g.recoveryContext !== '' ? ` · *Recovery:* ${g.recoveryContext}` : ''}`,
          )
          .join('\n');
        const supBullets = mem.suppliers
          .slice(0, 4)
          .map((s) => `- **${s.name}** (${s.category}) — ${s.schedule} · ${s.notes}`)
          .join('\n');

        return [
          `### Connected Memory Briefing (\`./data/memory.rl\` — ${String(mem.stats.nodeCount)} nodes, ${String(mem.stats.relationshipCount)} relationships)`,
          factBullets !== '' ? `**Remembered Business & Owner Context**\n${factBullets}` : '',
          remBullets !== '' ? `**Open Shift Reminders & Causal Triggers**\n${remBullets}` : '',
          guestBullets !== '' ? `**VIP & Regular Guest Memory**\n${guestBullets}` : '',
          searchQ !== undefined && supBullets !== '' ? `**Connected Suppliers**\n${supBullets}` : '',
        ]
          .filter(Boolean)
          .join('\n\n');
      }
    }
  }

  const wantsChart =
    !/\b(?:memory|relate|knowledge)\s+graph\b/.test(lower) &&
    /\b(?:chart|graph|plot|visuali[sz]e|pie|bar\s+chart|line\s+chart)\b/.test(lower);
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

  // 6b. Reset restock on a product
  const resetRestockMatch =
    /\b(?:reset|undo|revert)\s+restocks?(?:\s+(?:for|on|of))?\s+(.+?)[?.!]*$/i.exec(text);
  if (resetRestockMatch?.[1] !== undefined) {
    const query = resetRestockMatch[1].trim();
    const res = await invokeTool(tools.resetProductRestock, { productQuery: query });
    if (res?.ok === true) {
      return `Reset restock on **${res.product}** (-**${String(res.revertedQuantity)} ${res.unit}**). Stock is now **${String(res.resultingQuantity)} ${res.unit}**.`;
    }
    return res !== undefined ? res.message : `Could not reset restock for "${query}".`;
  }

  // 6c. Product & restock history
  const historyMatch =
    /\b(?:history|movements?|ledger|restock\s+history)\s+(?:for|of|on)\s+(.+?)[?.!]*$/i.exec(
      text,
    ) ??
    /\b(?:view|show|open|check)\s+(.+?)\s+(?:stock\s+|product\s+|restock\s+)?history[?.!]*$/i.exec(
      text,
    );
  if (historyMatch?.[1] !== undefined) {
    const query = historyMatch[1].replace(/^(?:product|stock|the)\s+/i, '').trim();
    const openModal = /\b(?:open|view|show)\b/.test(lower);
    const hist = await invokeTool(tools.getProductHistory, {
      productQuery: query,
      openModal,
    });
    if (hist?.ok === true) {
      const lines = hist.entries
        .slice(0, 8)
        .map(
          (e) =>
            `- **${e.kind.replace('_', ' ')}:** ${e.quantityDelta >= 0 ? '+' : ''}${String(e.quantityDelta)} ${hist.unit} (${String(e.previousQuantity)} → **${String(e.resultingQuantity)} ${hist.unit}**) — ${e.note}`,
        )
        .join('\n');
      return [
        `### Stock & Restock History — ${hist.product}`,
        `- **Current Stock:** **${String(hist.currentQuantity)} ${hist.unit}** · **Active Restocked:** +${String(hist.activeRestockedQuantity)} ${hist.unit}`,
        lines,
      ].join('\n');
    }
    return hist !== undefined ? hist.message : `No product history found for "${query}".`;
  }

  // 6d. Restock an existing product (e.g. "restock 20 Grilled Chicken Bowls" or "restock Margherita Flatbread by 15")
  const restockQtyFirst =
    /\brestock\s+(\d+)\s+(?:units?\s+of\s+|pcs?\s+of\s+)?([a-z0-9][a-z0-9\s'-]+?)[?.!]*$/i.exec(
      text,
    );
  const restockNameFirst =
    /\brestock\s+([a-z0-9][a-z0-9\s'-]+?)\s+(?:by|with|\+)\s*(\d+)(?:\s+[a-z]+)?[?.!]*$/i.exec(
      text,
    );
  if (
    (restockQtyFirst?.[1] !== undefined && restockQtyFirst[2] !== undefined) ||
    (restockNameFirst?.[1] !== undefined && restockNameFirst[2] !== undefined)
  ) {
    const qty =
      restockQtyFirst?.[1] !== undefined
        ? Number(restockQtyFirst[1])
        : Number(restockNameFirst?.[2] ?? 0);
    const prodQuery = (restockQtyFirst?.[2] ?? restockNameFirst?.[1] ?? '').trim();
    const res = await invokeTool(tools.restockInventoryProduct, {
      productQuery: prodQuery,
      quantity: qty,
    });
    if (res?.ok === true) {
      return `Restocked **${res.product}** by **+${String(res.addedQuantity)} ${res.unit}** (${String(res.previousQuantity)} → **${String(res.resultingQuantity)} ${res.unit}**).`;
    }
    return res !== undefined ? res.message : `Could not restock "${prodQuery}".`;
  }

  // 6e. Delete product from Inventory
  const deleteProdMatch =
    /\b(?:delete|remove)\s+(?:product\s+|item\s+)?["']?([a-z0-9][a-z0-9\s'-]+?)["']?(?:\s+from\s+(?:the\s+)?inventory)?[?.!]*$/i.exec(
      text,
    );
  if (
    deleteProdMatch?.[1] !== undefined &&
    !/\b(?:cart|order|task|chat)\b/i.test(lower) &&
    (/\binventory\b|\bproduct\b/i.test(lower) ||
      snapshot.inventory.some((item) =>
        item.name.toLowerCase().includes(deleteProdMatch[1]?.trim().toLowerCase() ?? ''),
      ))
  ) {
    const query = deleteProdMatch[1].replace(/\s+from\s+(?:the\s+)?inventory$/i, '').trim();
    const confirmedInline = /\bconfirm(?:ed)?\b/i.test(lower);
    const res = await invokeTool(tools.deleteInventoryProduct, {
      productQuery: query,
      confirmed: confirmedInline,
    });
    if (res?.ok === true) {
      if (!res.needsConfirmation) {
        return `Deleted **${res.deleted}** from Inventory and removed it from the POS catalog.`;
      }
      return `Confirm deletion of **${res.product}** (${String(res.quantity)} ${res.unit} on hand at ${res.price})? Reply **Yes** to permanently remove it from Inventory.`;
    }
    return res !== undefined ? res.message : `No product matched "${query}".`;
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

  // 9. Ring up POS order (with Context-First Guest Memory check in Relate!)
  const sellMatch =
    /\b(?:add|sell|ring\s+up)\s+(?:(\d+)\s*(?:x|×)?\s+)?(.+?)(?:\s+for\s+([a-z][a-z\s'-]+?))?(?:\s+(?:on|with|via|by)\s+(cash|card|transfer|store\s+credit))?$/i.exec(
      text,
    );
  if (sellMatch?.[2] !== undefined) {
    const qty = sellMatch[1] !== undefined ? Number(sellMatch[1]) : 1;
    const prodQuery = sellMatch[2].replace(/\s+to\s+(?:the\s+)?(?:pos|cart|order)$/i, '').trim();
    const guestHint = sellMatch[3]?.trim();
    const paymentHint = sellMatch[4];
    const res = await invokeTool(tools.posManageCart, {
      operation: 'add',
      productQuery: prodQuery,
      quantity: qty,
    });
    if (res !== undefined && 'added' in res && typeof res.added === 'string') {
      let note = `Added **${String(res.quantity)} × ${res.added}** to the POS cart (Cart total: **${res.cartTotal}**).`;
      if (paymentHint !== undefined) {
        const rawMethod = paymentHint.toLowerCase().replace(/\s+/g, '_');
        const method =
          rawMethod === 'card' || rawMethod === 'transfer' || rawMethod === 'store_credit'
            ? rawMethod
            : 'cash';
        await invokeTool(tools.posConfigurePayment, { mode: 'single', singleMethod: method });
        note += ` Payment set to **${method.replace('_', ' ')}**.`;
      }
      if (guestHint !== undefined && guestHint !== '' && relateMemory !== undefined) {
        const guestMem = await invokeTool(tools.recallConnectedMemory, { query: guestHint });
        const matchedGuest = guestMem?.ok === true ? guestMem.guests[0] : undefined;
        if (matchedGuest !== undefined) {
          note += `\n\n**Relate Guest Alert (${matchedGuest.name}):**\n- **Allergies:** ${matchedGuest.allergies}\n- **Preferences:** ${matchedGuest.preferences}${matchedGuest.recoveryContext !== '' ? `\n- **Service Recovery:** ${matchedGuest.recoveryContext}` : ''}`;
        }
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
    `I'm **Maya**, your personal operations co-pilot for **${snapshot.businessName}**. Try asking me:`,
    `- *"What are today's store sales?"*`,
    `- *"Show a chart of sales by category"* or *"Show a pie chart of sales by payment method"*`,
    `- *"Restock 20 Grilled Chicken Bowls"*, *"Show history of Grilled Chicken Bowl"*, or *"Reset restock on Grilled Chicken Bowl"*`,
    `- *"Sell 2 Grilled Chicken Bowls on card"* or *"Print the receipt"*`,
    `- *"Cash drawer & shift summary"*`,
  ].join('\n');
}
