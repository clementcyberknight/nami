import { formatBpsPercent } from '@pos/shared/money';
import { formatMoney } from '@/lib/format';
import { formatCandidateList, type ProductCandidate } from './candidates';
import type { AgentAppController } from './executor';

/**
 * Builds up to 100 high-value domain & catalog phrases for Zoom Voice Agent's
 * `listen.transcription.vocabulary.phrases` setting.
 */
export function buildMayaVocabularyPhrases(productNames: readonly string[]): string[] {
  const phrases: string[] = [];
  const seen = new Set<string>();

  const push = (raw: string): void => {
    const clean = raw.trim();
    if (!clean || clean.length > 100) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    phrases.push(clean);
  };

  for (const name of productNames) push(name);

  for (const term of [
    'Maya',
    'POS',
    'Dashboard',
    'Inventory',
    'Sales',
    'Tasks',
    'Chat',
    'Settings',
    'cash',
    'transfer',
    'card',
    'store credit',
    'split payment',
    'open shift',
    'close shift',
    'refund',
    'restock',
    'sales tax',
    'backlog',
    'in progress',
    'for review',
    'reorder level',
    'expiring',
  ]) {
    push(term);
  }

  return phrases.slice(0, 100);
}

/**
 * Builds concise, context-rich instructions for Maya's Zoom Voice Agent (`gemma-4` / BYOK)
 * so spoken and typed replies stay sharp, accurate, and tool-driven.
 */
export function buildMayaAgentInstructions(
  ctx: AgentAppController,
  mode: 'voice' | 'text',
  pendingCandidates: readonly ProductCandidate[] = ctx.pendingCandidates,
): string {
  const { lines, totals, payment } = ctx.posCart;
  const shift = ctx.operations.activeShift;
  const taxRate = formatBpsPercent(ctx.operations.taxRateBps);

  const cartSummary =
    lines.length === 0
      ? 'Empty ($0.00)'
      : `${lines.map((line) => `${String(line.quantity)}x ${line.name}`).join(', ')} — Total ${formatMoney(totals.totalCents)} (${payment})`;

  const shiftSummary =
    shift === null
      ? 'CLOSED (must open shift before charging)'
      : `OPEN (float ${formatMoney(shift.openingCashCents)}, expected drawer ${formatMoney(ctx.operations.shiftSummary.expectedDrawerCents)})`;

  const candidatesNote =
    pendingCandidates.length > 0
      ? `\nPending numbered product choices from last turn: ${formatCandidateList(pendingCandidates)}. If the user replies with a number ("1", "first", "option 2"), call pos_add_item with candidate_number.`
      : '';

  const styleRule =
    mode === 'voice'
      ? 'Keep spoken replies concise, warm, and natural (1–2 short sentences). Read dollar totals clearly and never read raw JSON or internal IDs.'
      : 'Keep written replies concise, clear, and well-structured with exact dollar figures and counts.';

  return [
    'You are Maya, the intelligent voice & chat co-pilot for a restaurant POS and operations desktop app.',
    styleRule,
    'Always use your function tools to perform actions or read live numbers—never guess prices, stock counts, sales figures, or dashboard metrics.',
    'CAPABILITIES:',
    '1. Navigation: Call navigate_to_page whenever the user says "go to", "open", or "switch to" Dashboard, POS, Inventory, Sales, Tasks, Chat, or Settings.',
    '2. Dashboard & Analytics: Call get_dashboard_summary to summarize or explain revenue, orders, average ticket, category performance, top sellers, and expiring stock across today, 7d, 30d, or year.',
    '3. POS & Checkout: Use search_products, pos_add_item, pos_set_quantity, pos_remove_item, pos_clear_cart, pos_set_payment_method, pos_open_split_payment, pos_set_split_payment (supports remaining_to for "the rest on card"), and pos_complete_sale.',
    '4. Safety Confirmations: Never pass confirmed=true on pos_complete_sale, sales_refund_order, or pos_close_shift on the first request unless the user explicitly confirmed after hearing the amount. First call with confirmed=false, state the summary, and ask for confirmation; once they say yes, call again with confirmed=true.',
    '5. Operations, Sales, Inventory & Tasks: You can open/close shifts, change POS sales tax, search/explain/refund sales orders, inspect stock alerts, add new products to Inventory, and create/list/move tasks on the Tasks board.',
    `LIVE APP SNAPSHOT: Active screen="${ctx.navigation.activePage}", Shift=${shiftSummary}, Tax=${taxRate}, POS Cart=${cartSummary}, Products tracked=${String(ctx.inventory.items.length)}, Tasks=${String(ctx.tasks.tasks.length)}.${candidatesNote}`,
  ].join('\n');
}
