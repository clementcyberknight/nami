import { invokeTool, type FallbackContext } from './types';

export async function handlePendingDeleteConfirmation(
  ctx: FallbackContext,
): Promise<string | null> {
  const lastAssistant = [...ctx.history].reverse().find((turn) => turn.role === 'assistant')?.content;

  const pendingDeleteMatch =
    lastAssistant !== undefined
      ? /Confirm deletion of \*\*([^*]+)\*\*/.exec(lastAssistant)?.[1]
      : undefined;

  if (pendingDeleteMatch === undefined) return null;

  if (/^(?:yes|yeah|yep|confirm|confirmed|delete it|do it|proceed|sure|ok|okay)\b/i.test(ctx.text)) {
    const delRes = await invokeTool(ctx.tools.deleteInventoryProduct, {
      productQuery: pendingDeleteMatch,
      confirmed: true,
    });

    if (delRes?.ok === true && !delRes.needsConfirmation) {
      return `Deleted **${delRes.deleted}** from Inventory and removed it from the POS catalog.`;
    }
  }

  if (/^(?:no|nope|cancel|stop|keep)\b/i.test(ctx.text)) {
    return `Cancelled — **${pendingDeleteMatch}** was kept in Inventory.`;
  }

  return null;
}

export async function handleInventoryFallback(ctx: FallbackContext): Promise<string | null> {
  const addInv =
    /\b(?:add|create|enter)\s+(?:inventory\s+|new\s+)?(?:product|stock|item)\s+(?:(\d+)\s+)?([a-z0-9][a-z0-9\s'-]+?)(?:\s+in\s+([a-z]+))?\s+(?:at|for)\s+\$?(\d+(?:\.\d+)?)/i.exec(
      ctx.text,
    );

  if (addInv?.[2] !== undefined && addInv[4] !== undefined) {
    const qty = addInv[1] !== undefined ? Number(addInv[1]) : 25;
    const rawCat = addInv[3]?.trim();

    const category =
      rawCat !== undefined && rawCat !== ''
        ? `${rawCat.charAt(0).toUpperCase()}${rawCat.slice(1).toLowerCase()}`
        : 'Mains';

    const res = await invokeTool(ctx.tools.addInventoryProduct, {
      name: addInv[2].trim(),
      category,
      priceDollars: Number(addInv[4]),
      quantity: qty,
    });

    return `Added **${res?.product.name ?? addInv[2].trim()}** (${category}) to Inventory at **${res?.product.price ?? ''}** with **${String(qty)}** units in stock.`;
  }

  const resetRestockMatch =
    /\b(?:reset|undo|revert)\s+restocks?(?:\s+(?:for|on|of))?\s+(.+?)[?.!]*$/i.exec(ctx.text);

  if (resetRestockMatch?.[1] !== undefined) {
    const query = resetRestockMatch[1].trim();
    const res = await invokeTool(ctx.tools.resetProductRestock, { productQuery: query });

    if (res?.ok === true) {
      return `Reset restock on **${res.product}** (-**${String(res.revertedQuantity)} ${res.unit}**). Stock is now **${String(res.resultingQuantity)} ${res.unit}**.`;
    }

    return res !== undefined ? res.message : `Could not reset restock for "${query}".`;
  }

  const historyMatch =
    /\b(?:history|movements?|ledger|restock\s+history)\s+(?:for|of|on)\s+(.+?)[?.!]*$/i.exec(
      ctx.text,
    ) ??
    /\b(?:view|show|open|check)\s+(.+?)\s+(?:stock\s+|product\s+|restock\s+)?history[?.!]*$/i.exec(
      ctx.text,
    );

  if (historyMatch?.[1] !== undefined) {
    const query = historyMatch[1].replace(/^(?:product|stock|the)\s+/i, '').trim();
    const openModal = /\b(?:open|view|show)\b/.test(ctx.lower);

    const hist = await invokeTool(ctx.tools.getProductHistory, {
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

  const restockQtyFirst =
    /\brestock\s+(\d+)\s+(?:units?\s+of\s+|pcs?\s+of\s+)?([a-z0-9][a-z0-9\s'-]+?)[?.!]*$/i.exec(
      ctx.text,
    );

  const restockNameFirst =
    /\brestock\s+([a-z0-9][a-z0-9\s'-]+?)\s+(?:by|with|\+)\s*(\d+)(?:\s+[a-z]+)?[?.!]*$/i.exec(
      ctx.text,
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

    const res = await invokeTool(ctx.tools.restockInventoryProduct, {
      productQuery: prodQuery,
      quantity: qty,
    });

    if (res?.ok === true) {
      return `Restocked **${res.product}** by **+${String(res.addedQuantity)} ${res.unit}** (${String(res.previousQuantity)} → **${String(res.resultingQuantity)} ${res.unit}**).`;
    }

    return res !== undefined ? res.message : `Could not restock "${prodQuery}".`;
  }

  const deleteProdMatch =
    /\b(?:delete|remove)\s+(?:product\s+|item\s+)?["']?([a-z0-9][a-z0-9\s'-]+?)["']?(?:\s+from\s+(?:the\s+)?inventory)?[?.!]*$/i.exec(
      ctx.text,
    );

  if (
    deleteProdMatch?.[1] !== undefined &&
    !/\b(?:cart|order|task|chat)\b/i.test(ctx.lower) &&
    (/\binventory\b|\bproduct\b/i.test(ctx.lower) ||
      ctx.snapshot.inventory.some((item) =>
        item.name.toLowerCase().includes(deleteProdMatch[1]?.trim().toLowerCase() ?? ''),
      ))
  ) {
    const query = deleteProdMatch[1].replace(/\s+from\s+(?:the\s+)?inventory$/i, '').trim();
    const confirmedInline = /\bconfirm(?:ed)?\b/i.test(ctx.lower);

    const res = await invokeTool(ctx.tools.deleteInventoryProduct, {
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

  if (/\b(?:restock|low\s+stock|out\s+of\s+stock|expir|spoil|stock|inventory)\b/.test(ctx.lower)) {
    const filter: 'out' | 'low' | 'expiring' | 'all' = /\bout\s+of\s+stock\b/.test(ctx.lower)
      ? 'out'
      : /\b(?:restock|low)\b/.test(ctx.lower)
        ? 'low'
        : /\bexpir/.test(ctx.lower)
          ? 'expiring'
          : 'all';

    const inv = await invokeTool(ctx.tools.getInventoryStock, { filter });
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

  return null;
}

export async function handleTasksAndPosFallback(ctx: FallbackContext): Promise<string | null> {
  const addTask = /\b(?:add|create)\s+task\s*:?\s+(.+)/i.exec(ctx.text);

  if (addTask?.[1] !== undefined) {
    const priority = /\bhigh\s+priority\b/i.test(ctx.lower)
      ? 'high'
      : /\blow\s+priority\b/i.test(ctx.lower)
        ? 'low'
        : 'medium';

    const cleanTitle = addTask[1].replace(/\b(?:high|medium|low)\s+priority\b/gi, '').trim();
    await invokeTool(ctx.tools.manageTasks, { action: 'create', title: cleanTitle, priority });

    return `Created task **${cleanTitle}** in **To Do** (${priority} priority).`;
  }

  if (/\btasks?\b|\btodo\b|\bbacklog\b/.test(ctx.lower)) {
    const list = await invokeTool(ctx.tools.manageTasks, { action: 'list' });
    const tasksList = list !== undefined && 'tasks' in list ? list.tasks : [];
    const count = list !== undefined && 'count' in list ? list.count : 0;

    if (count === 0) return 'Your Tasks board is clear — no open tasks right now.';

    return tasksList
      .map((t) => `- **${t.title}** — \`${t.status.replace('_', ' ')}\` (${t.priority})`)
      .join('\n');
  }

  const sellMatch =
    /\b(?:add|sell|ring\s+up)\s+(?:(\d+)\s*(?:x|×)?\s+)?(.+?)(?:\s+for\s+([a-z][a-z\s'-]+?))?(?:\s+(?:on|with|via|by)\s+(cash|card|transfer|store\s+credit))?$/i.exec(
      ctx.text,
    );

  if (sellMatch?.[2] !== undefined) {
    const qty = sellMatch[1] !== undefined ? Number(sellMatch[1]) : 1;
    const prodQuery = sellMatch[2].replace(/\s+to\s+(?:the\s+)?(?:pos|cart|order)$/i, '').trim();
    const guestHint = sellMatch[3]?.trim();
    const paymentHint = sellMatch[4];

    const res = await invokeTool(ctx.tools.posManageCart, {
      operation: 'add',
      productQuery: prodQuery,
      quantity: qty,
    });

    if (res !== undefined && 'added' in res) {
      let note = `Added **${String(res.quantity)} × ${res.added}** to the POS cart (Cart total: **${res.cartTotal ?? ''}**).`;

      if (paymentHint !== undefined) {
        const rawMethod = paymentHint.toLowerCase().replace(/\s+/g, '_');

        const method =
          rawMethod === 'card' || rawMethod === 'transfer' || rawMethod === 'store_credit'
            ? rawMethod
            : 'cash';

        await invokeTool(ctx.tools.posConfigurePayment, { mode: 'single', singleMethod: method });
        note += ` Payment set to **${method.replace('_', ' ')}**.`;
      }

      if (guestHint !== undefined && guestHint !== '' && ctx.relateMemory !== undefined) {
        const guestMem = await invokeTool(ctx.tools.recallConnectedMemory, { query: guestHint });
        const matchedGuest = guestMem?.ok === true ? guestMem.guests[0] : undefined;

        if (matchedGuest !== undefined) {
          note += `\n\n**Relate Guest Alert (${matchedGuest.name}):**\n- **Allergies:** ${matchedGuest.allergies}\n- **Preferences:** ${matchedGuest.preferences}${matchedGuest.recoveryContext !== '' ? `\n- **Service Recovery:** ${matchedGuest.recoveryContext}` : ''}`;
        }
      }

      return note;
    }

    if (res !== undefined && 'message' in res) {
      return res.message;
    }
  }

  return null;
}
