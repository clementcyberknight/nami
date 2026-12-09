import type { ChatToolBadge } from '@pos/shared/chat';
import type { MutableJsonObject } from '@pos/shared/json';
import { parseCandidateSelection } from './candidates';
import { executeAgentTool, type AgentAppController, type AgentToolExecutionResult } from './executor';
import type { ToolArgs } from './toolTypes';

export interface LocalTurnResult {
  readonly reply: string;
  readonly badges: readonly ChatToolBadge[];
}

type PendingConfirmation =
  | { readonly kind: 'complete_sale' }
  | { readonly kind: 'close_shift' }
  | { readonly kind: 'refund_order'; readonly orderNumber: string; readonly restock: boolean }
  | { readonly kind: 'delete_product'; readonly query: string };

type ToolRunner = (name: string, args: ToolArgs) => AgentToolExecutionResult;

interface IntentContext {
  readonly ctx: AgentAppController;
  readonly text: string;
  readonly lower: string;
  readonly run: ToolRunner;
  readonly setPending: (next: PendingConfirmation) => void;
}

type IntentMatcher = (ic: IntentContext) => string | null;

const YES_PATTERN =
  /^(?:yes|yeah|yep|yup|sure|confirm|confirmed|correct|ok|okay|do it|go ahead|proceed|charge it|complete it|that'?s all|that is all)\b/i;

const NO_PATTERN = /^(?:no|nope|cancel|stop|never mind|wait|hold on)\b/i;

function detectTimeframe(lower: string): 'today' | '7d' | '30d' | 'year' | undefined {
  if (/\b(?:30\s*day|month|monthly|last 30)\b/.test(lower)) return '30d';

  if (/\b(?:7\s*day|week|weekly|last 7)\b/.test(lower)) return '7d';

  if (/\b(?:year|annual|yearly|12\s*month)\b/.test(lower)) return 'year';

  if (/\b(?:today|daily)\b/.test(lower)) return 'today';

  return undefined;
}

const matchCandidateChoice: IntentMatcher = ({ ctx, text, run }) => {
  const choice = parseCandidateSelection(text);

  if (choice === null || ctx.pendingCandidates.length === 0) return null;

  return run('pos_add_item', { candidate_number: choice, quantity: 1 }).message;
};

const matchConnectedMemory: IntentMatcher = ({ ctx, text, lower }) => {
  const briefing = ctx.memoryBriefing;

  if (briefing === null || briefing === undefined) return null;

  if (
    /\b(?:shift\s+briefing|handoff\s+briefing|connected\s+memory|what\s+do\s+you\s+remember|memory\s+graph|relate\s+graph)\b/i.test(
      lower,
    )
  ) {
    const topFact = briefing.facts[0]?.text ?? 'No custom business facts stored yet.';
    const topRem = briefing.openReminders[0]?.text ?? 'No open shift reminders.';

    const topGuest =
      briefing.guests[0] !== undefined
        ? `${briefing.guests[0].name} (${briefing.guests[0].allergies})`
        : 'No VIP guest alerts.';

    return `Connected Relate memory (${String(briefing.stats.nodeCount)} nodes, ${String(briefing.stats.relationshipCount)} relationships): ${topFact} Open reminder: ${topRem} Guest alert: ${topGuest}`;
  }

  const whoMatch =
    /\b(?:who\s+is|guest\s+memory\s+for|allergies?\s+for|preferences?\s+for)\s+([a-z][a-z0-9\s'-]+?)[?.!]*$/i.exec(
      text,
    );

  if (whoMatch?.[1] !== undefined) {
    const needle = whoMatch[1].trim().toLowerCase();
    const guest = briefing.guests.find((g) => g.name.toLowerCase().includes(needle));

    if (guest !== undefined) {
      return `${guest.name} (${guest.vipTier}): Allergies — ${guest.allergies}. Preferences — ${guest.preferences}.`;
    }

    const supplier = briefing.suppliers.find((s) => s.name.toLowerCase().includes(needle));

    if (supplier !== undefined) {
      return `${supplier.name} (${supplier.category}): ${supplier.schedule}. ${supplier.notes}`;
    }
  }

  return null;
};

const matchNavigation: IntentMatcher = ({ ctx, text, lower, run }) => {
  if (/\b(?:open|show)\s+(?:pos\s+)?settings\b/.test(lower) || lower === 'settings') {
    return run('navigate_to_page', { page: ctx.navigation.activePage, open_settings: true }).message;
  }

  const navMatch =
    /\b(?:go\s+to|switch\s+to|open|navigate\s+to|show\s+me|take\s+me\s+to)\s+(?:the\s+)?(dashboard|pos|point of sale|inventory|stock|sales|transactions|tasks|todo|to-do|chat)\b/i.exec(
      text,
    );

  if (navMatch?.[1] === undefined || /\b(?:summar|explain|what|how much|add|sell|refund)\b/i.test(lower)) {
    return null;
  }

  const raw = navMatch[1].toLowerCase();

  const pageMap = new Map<string, string>([
    ['point of sale', 'pos'],
    ['stock', 'inventory'],
    ['transactions', 'sales'],
    ['todo', 'tasks'],
    ['to-do', 'tasks'],
  ]);

  return run('navigate_to_page', { page: pageMap.get(raw) ?? raw }).message;
};

const matchDashboardSummary: IntentMatcher = ({ lower, run }) => {
  const isDash =
    /\b(?:dashboard|overview|performance|metrics|kpi|top\s+selling|best\s+sell|category\s+sales)\b/.test(lower) ||
    (/\b(?:summar|explain|how\s+are\s+we\s+doing|revenue)\b/.test(lower) && !/\bsales\s+record|\border\s*#?\d/i.test(lower));

  if (!isDash) return null;
  const timeframe = detectTimeframe(lower);

  const dashArgs: MutableJsonObject = {
    navigate: /\b(?:go\s+to|open|show)\b/.test(lower),
  };

  if (timeframe !== undefined) {
    dashArgs.timeframe = timeframe;
  }

  return run('get_dashboard_summary', dashArgs).message;
};

const matchShiftAndTax: IntentMatcher = ({ text, lower, run, setPending }) => {
  const taxMatch = /\b(?:set|change|update)\s+(?:pos\s+|sales\s+)?tax(?:\s+rate)?\s+(?:to\s+)?(\d+(?:\.\d+)?)\s*%?/i.exec(text);

  if (taxMatch?.[1] !== undefined) {
    return run('pos_set_tax_rate', { rate_percent: Number(taxMatch[1]) }).message;
  }

  if (/\b(?:open|start|begin)\s+(?:a\s+|the\s+)?shift\b/i.test(lower)) {
    const amount = /\$?\s*(\d+(?:\.\d+)?)/.exec(text)?.[1];

    return run('pos_open_shift', { opening_cash_dollars: amount !== undefined ? Number(amount) : 200 }).message;
  }

  if (/\b(?:close|end)\s+(?:the\s+|active\s+)?shift\b/i.test(lower)) {
    const res = run('pos_close_shift', { confirmed: false });

    if (res.ok && res.payload.needsConfirmation === true) setPending({ kind: 'close_shift' });

    return res.message;
  }

  return null;
};

const matchSalesAndRefunds: IntentMatcher = ({ text, lower, run, setPending }) => {
  const refundMatch = /\brefund\s+(?:order\s+|sale\s+)?#?(\d{3,6})\b/i.exec(text);

  if (refundMatch?.[1] !== undefined) {
    const restock = !/\b(?:without|no|don'?t)\s+restock/i.test(lower);
    const res = run('sales_refund_order', { order_number: refundMatch[1], restock, confirmed: false });

    if (res.ok && res.payload.needsConfirmation === true) {
      setPending({ kind: 'refund_order', orderNumber: refundMatch[1], restock });
    }

    return res.message;
  }

  if (!/\b(?:sales|transactions|order\s*#\d{3,6})\b/i.test(lower) || /\btax\b/i.test(lower)) return null;
  const timeframe = detectTimeframe(lower);
  const orderNum = /#?(\d{3,6})/.exec(text)?.[1];

  const paymentFilter = /\bstore\s+credit\b/.test(lower)
    ? 'store_credit'
    : /\b(transfer|card|cash|split)\b/.exec(lower)?.[1];

  const salesArgs: MutableJsonObject = {
    navigate: /\b(?:go\s+to|open|show)\b/.test(lower),
  };

  if (timeframe !== undefined) {
    salesArgs.timeframe = timeframe;
  }

  if (orderNum !== undefined) {
    salesArgs.order_query = orderNum;
  }

  if (paymentFilter !== undefined) {
    salesArgs.payment_filter = paymentFilter;
  }

  return run('sales_query_records', salesArgs).message;
};

const matchInventory: IntentMatcher = ({ ctx, text, lower, run, setPending }) => {
  const addMatch =
    /\b(?:add|create|enter|new)\s+(?:inventory\s+|new\s+)?(?:product|stock|item)\s+(?:(\d+)\s+)?([a-z0-9][a-z0-9\s'-]+?)(?:\s+in\s+([a-z]+))?\s+(?:at|for|price)\s+\$?(\d+(?:\.\d+)?)/i.exec(
      text,
    );

  if (addMatch?.[2] !== undefined && addMatch[4] !== undefined) {
    const cat = addMatch[3]?.trim();
    const category = cat !== undefined && cat !== '' ? `${cat.charAt(0).toUpperCase()}${cat.slice(1).toLowerCase()}` : 'Mains';

    return run('inventory_add_product', {
      name: addMatch[2].trim(),
      category,
      price_dollars: Number(addMatch[4]),
      quantity: addMatch[1] !== undefined ? Number(addMatch[1]) : 25,
    }).message;
  }

  const resetMatch =
    /\b(?:reset|undo|revert)\s+restocks?(?:\s+(?:for|on|of))?\s+(.+?)[?.!]*$/i.exec(text);

  if (resetMatch?.[1] !== undefined) {
    return run('inventory_reset_restock', { query: resetMatch[1].trim() }).message;
  }

  const historyMatch =
    /\b(?:history|movements?|ledger|restock\s+history)\s+(?:for|of|on)\s+(.+?)[?.!]*$/i.exec(
      text,
    ) ??
    /\b(?:view|show|open|check)\s+(.+?)\s+(?:stock\s+|product\s+|restock\s+)?history[?.!]*$/i.exec(
      text,
    );

  if (historyMatch?.[1] !== undefined) {
    const prodQuery = historyMatch[1].replace(/^(?:product|stock|the)\s+/i, '').trim();

    return run('inventory_get_product_history', {
      query: prodQuery,
      open_modal: /\b(?:open|view|show)\b/.test(lower),
    }).message;
  }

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

    return run('inventory_restock_product', { query: prodQuery, quantity: qty }).message;
  }

  const deleteMatch =
    /\b(?:delete|remove)\s+(?:product\s+|item\s+)?["']?([a-z0-9][a-z0-9\s'-]+?)["']?(?:\s+from\s+(?:the\s+)?inventory)?[?.!]*$/i.exec(
      text,
    );

  if (
    deleteMatch?.[1] !== undefined &&
    !/\b(?:cart|order|task|chat)\b/i.test(lower) &&
    (/\binventory\b|\bproduct\b/i.test(lower) ||
      ctx.inventory.items.some((item) =>
        item.name.toLowerCase().includes(deleteMatch[1]?.trim().toLowerCase() ?? ''),
      ))
  ) {
    const prodQuery = deleteMatch[1].replace(/\s+from\s+(?:the\s+)?inventory$/i, '').trim();
    const res = run('inventory_delete_product', { query: prodQuery, confirmed: false });

    if (res.ok && res.payload.needsConfirmation === true) {
      setPending({ kind: 'delete_product', query: prodQuery });
    }

    return res.message;
  }

  if (!/\b(?:inventory|in\s+stock|low\s+stock|out\s+of\s+stock|expir)\b/i.test(lower)) return null;
  const alertFilter = /\bout\s+of\s+stock\b/.test(lower) ? 'out' : /\blow\b/.test(lower) ? 'low' : /\bexpir/.test(lower) ? 'expiring' : 'all';

  return run('inventory_get_summary', {
    alert_filter: alertFilter,
    navigate: /\b(?:go\s+to|open|show)\b/.test(lower),
  }).message;
};

const matchTasks: IntentMatcher = ({ text, lower, run }) => {
  const moveMatch =
    /\bmove\s+(?:task\s+)?["']?(.+?)["']?\s+to\s+(backlog|to\s*do|todo|in\s*progress|for\s*review|review)\b/i.exec(text);

  if (moveMatch?.[1] !== undefined && moveMatch[2] !== undefined) {
    const rawCol = moveMatch[2].toLowerCase().replace(/\s+/g, '_');
    const status = rawCol === 'to_do' ? 'todo' : rawCol === 'review' ? 'for_review' : rawCol;

    return run('tasks_move', { query: moveMatch[1], status }).message;
  }

  const addMatch = /\b(?:add|create|new)\s+task(?:\s+to)?\s*:?\s+(.+)/i.exec(text);

  if (addMatch?.[1] !== undefined) {
    const priority = /\bhigh\s+priority\b/i.test(lower) ? 'high' : /\blow\s+priority\b/i.test(lower) ? 'low' : 'medium';
    const title = addMatch[1].replace(/\b(?:high|medium|low)\s+priority\b/gi, '').trim();

    return run('tasks_create', { title, priority }).message;
  }

  if (/\b(?:tasks|todo\s+list|to-do\s+list|backlog)\b/i.test(lower)) {
    return run('tasks_list', { navigate: /\b(?:go\s+to|open|show)\b/.test(lower) }).message;
  }

  return null;
};

const matchPosPaymentsAndCheckout: IntentMatcher = ({ text, lower, run, setPending }) => {
  if (/\b(?:print|reprint)\b.*\breceipt\b/i.test(lower)) {
    return run('pos_print_receipt', {}).message;
  }

  if (/\b(?:next\s+sale|new\s+sale|start\s+(?:another|new|next)\s+sale)\b/i.test(lower)) {
    return run('pos_start_new_sale', {}).message;
  }

  if (/\bopen\s+split\b|\bsplit\s+payment\s+modal\b/i.test(lower)) {
    return run('pos_open_split_payment', {}).message;
  }

  if (/\bsplit\b/i.test(lower) && /\$?\d/.test(lower)) {
    const pick = (re: RegExp) => re.exec(text)?.[1];
    const cash = pick(/\$?(\d+(?:\.\d+)?)\s*(?:on\s+|in\s+)?cash/i);
    const card = pick(/\$?(\d+(?:\.\d+)?)\s*(?:on\s+|in\s+)?card/i);
    const transfer = pick(/\$?(\d+(?:\.\d+)?)\s*(?:on\s+|in\s+)?transfer/i);
    const credit = pick(/\$?(\d+(?:\.\d+)?)\s*(?:on\s+|in\s+)?(?:store\s+)?credit/i);
    const rest = /\brest\s+(?:on|in|to)\s+(cash|card|transfer|store\s+credit|credit)\b/i.exec(text)?.[1];
    const remainingTo = rest !== undefined ? (rest.toLowerCase().includes('credit') ? 'store_credit' : rest.toLowerCase()) : undefined;
    const splitArgs: MutableJsonObject = {};

    if (cash !== undefined) splitArgs.cash_dollars = Number(cash);

    if (card !== undefined) splitArgs.card_dollars = Number(card);

    if (transfer !== undefined) splitArgs.transfer_dollars = Number(transfer);

    if (credit !== undefined) splitArgs.store_credit_dollars = Number(credit);

    if (remainingTo !== undefined) splitArgs.remaining_to = remainingTo;

    return run('pos_set_split_payment', splitArgs).message;
  }

  const payMatch = /\b(?:pay\s+(?:with|by|on|via)|set\s+payment\s+(?:to|method\s+to)|use)\s+(cash|card|transfer|store\s+credit)\b/i.exec(text);

  if (payMatch?.[1] !== undefined && !/\b(?:add|sell)\b/i.test(lower)) {
    return run('pos_set_payment_method', { method: payMatch[1].toLowerCase().replace(/\s+/g, '_') }).message;
  }

  if (/\b(?:clear|empty)\s+(?:the\s+)?(?:pos\s+)?(?:cart|order)\b/i.test(lower)) {
    return run('pos_clear_cart', {}).message;
  }

  if (/\b(?:what'?s\s+in|show|read)\s+(?:the\s+)?(?:pos\s+)?(?:cart|order)\b/i.test(lower)) {
    return run('pos_get_cart', {}).message;
  }

  if (/\b(?:complete\s+(?:the\s+)?sale|charge(?:\s+order)?|checkout|check\s+out|take\s+payment)\b/i.test(lower)) {
    const res = run('pos_complete_sale', { confirmed: false });

    if (res.ok && res.payload.checkout === 'ask_confirmation') setPending({ kind: 'complete_sale' });

    return res.message;
  }

  return null;
};

const matchPosCartAndSearch: IntentMatcher = ({ text, run }) => {
  const removeMatch = /\bremove\s+(.+?)(?:\s+from\s+(?:the\s+)?(?:cart|order))?$/i.exec(text);

  if (removeMatch?.[1] !== undefined) {
    return run('pos_remove_item', { query: removeMatch[1] }).message;
  }

  const sellMatch =
    /\b(?:add|sell|ring\s+up|order)\s+(?:(\d+)\s*(?:x|×)?\s+)?(.+?)(?:\s+(?:on|with|via|by)\s+(cash|card|transfer|store\s+credit))?$/i.exec(text);

  if (sellMatch?.[2] !== undefined) {
    const qty = sellMatch[1] !== undefined ? Number(sellMatch[1]) : 1;
    const query = sellMatch[2].replace(/\s+to\s+(?:the\s+)?(?:pos|cart|order)$/i, '').trim();
    const addRes = run('pos_add_item', { query, quantity: qty });

    if (addRes.ok && sellMatch[3] !== undefined) {
      const payRes = run('pos_set_payment_method', { method: sellMatch[3].toLowerCase().replace(/\s+/g, '_') });

      return `${addRes.message} ${payRes.message}`;
    }

    return addRes.message;
  }

  const searchMatch = /\b(?:search|find|price\s+of|how\s+much\s+is|do\s+we\s+have)\s+(.+?)[?.!]*$/i.exec(text);

  if (searchMatch?.[1] !== undefined) {
    return run('search_products', { query: searchMatch[1] }).message;
  }

  return null;
};

const INTENT_PIPELINE: readonly IntentMatcher[] = [
  matchCandidateChoice,
  matchConnectedMemory,
  matchNavigation,
  matchDashboardSummary,
  matchShiftAndTax,
  matchSalesAndRefunds,
  matchInventory,
  matchTasks,
  matchPosPaymentsAndCheckout,
  matchPosCartAndSearch,
];

const HELP_REPLY =
  'I can switch screens ("go to POS"), summarize the Dashboard ("summarize 30d dashboard"), ring up orders ("sell 2 Grilled Chicken Bowls on card"), manage split payments, open/close shifts, search or refund Sales ("refund #1048"), add Inventory products ("add product 20 Cold Brew in Drinks at $5.25"), and manage Tasks ("add task Order oat milk"). Add ZOOM_API_KEY in Settings to enable live voice & Gemma-4 conversation.';

export class LocalAgentSession {
  private pendingConfirmation: PendingConfirmation | null = null;

  public runTurn(ctx: AgentAppController, rawInput: string): LocalTurnResult {
    const text = rawInput.trim();
    const lower = text.toLowerCase();
    const badges: ChatToolBadge[] = [];

    const run: ToolRunner = (name, args) => {
      const res = executeAgentTool(ctx, name, args);

      if (res.badge !== undefined) badges.push(res.badge);

      return res;
    };

    if (this.pendingConfirmation !== null) {
      const pending = this.pendingConfirmation;
      this.pendingConfirmation = null;

      if (YES_PATTERN.test(text)) {
        const res =
          pending.kind === 'complete_sale'
            ? run('pos_complete_sale', { confirmed: true })
            : pending.kind === 'close_shift'
              ? run('pos_close_shift', { confirmed: true })
              : pending.kind === 'delete_product'
                ? run('inventory_delete_product', { query: pending.query, confirmed: true })
                : run('sales_refund_order', {
                    order_number: pending.orderNumber,
                    restock: pending.restock,
                    confirmed: true,
                  });

        return { reply: res.message, badges };
      }

      if (NO_PATTERN.test(text)) {
        return { reply: 'Cancelled—no changes were made.', badges };
      }
    }

    const intentContext: IntentContext = {
      ctx,
      text,
      lower,
      run,
      setPending: (next) => {
        this.pendingConfirmation = next;
      },
    };

    for (const matcher of INTENT_PIPELINE) {
      const reply = matcher(intentContext);

      if (reply !== null) {
        return { reply, badges };
      }
    }

    return { reply: HELP_REPLY, badges };
  }
}
