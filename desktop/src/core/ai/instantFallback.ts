import type { AgentAppSnapshot } from '@pos/shared/aiAgent';
import type { RelateMemoryClient } from '../memory/relateClient';
import {
  handleInventoryFallback,
  handlePendingDeleteConfirmation,
  handleTasksAndPosFallback,
} from './fallback/inventoryAndPosFallback';
import { handleMemoryFallback } from './fallback/memoryFallback';
import {
  handleChartFallback,
  handleNavigationAndShiftFallback,
  handleReceiptFallback,
  handleSalesSummaryFallback,
} from './fallback/salesAndChartFallback';
import type { FallbackContext, FallbackHandler, HistoryTurn } from './fallback/types';
import { createPersonalAgentTools, type CoreToolHooks } from './tools';

const FALLBACK_HANDLERS: readonly FallbackHandler[] = [
  handlePendingDeleteConfirmation,
  handleMemoryFallback,
  handleReceiptFallback,
  handleChartFallback,
  handleNavigationAndShiftFallback,
  handleInventoryFallback,
  handleTasksAndPosFallback,
  handleSalesSummaryFallback,
];

/**
 * Offline zero-config personal agent engine that executes the exact same AI SDK tools
 * (`createPersonalAgentTools`), emitting `tool_step` and `ui_action` events and producing
 * clean Markdown + `chart` JSON blocks when no external LLM runtime is active.
 */
export async function runInstantAgentFallback(
  prompt: string,
  snapshot: AgentAppSnapshot,
  hooks: CoreToolHooks,
  history: readonly HistoryTurn[] = [],
  relateMemory?: RelateMemoryClient,
): Promise<string> {
  const text = prompt.trim();

  const ctx: FallbackContext = {
    text,
    lower: text.toLowerCase(),
    snapshot,
    history,
    tools: createPersonalAgentTools(snapshot, hooks, relateMemory),
    relateMemory,
  };

  for (const handler of FALLBACK_HANDLERS) {
    const reply = await handler(ctx);

    if (reply !== null) return reply;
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
