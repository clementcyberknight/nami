import type { AgentAppSnapshot } from '@pos/shared/aiAgent';
import { calculateTaxMinor, multiplyMinor, sumMinor } from '@pos/shared/money';
import type { RelateMemoryClient } from '../memory/relateClient';
import { createAnalyticsTools } from './tools/analyticsTools';
import { createInventoryTools } from './tools/inventoryTools';
import { createMemoryTools } from './tools/memoryTools';
import { createPosAndTaskTools } from './tools/posAndTaskTools';
import type { CoreToolContext, CoreToolHooks } from './tools/shared';

export type { CoreToolHooks };

/**
 * Builds the Vercel AI SDK `tool()` suite operating on a mutable working copy of
 * `AgentAppSnapshot` so multi-step tool chains within one turn observe prior mutations.
 */
export function createPersonalAgentTools(
  initialSnapshot: AgentAppSnapshot,
  hooks: CoreToolHooks,
  relateMemory?: RelateMemoryClient,
) {
  const snap: AgentAppSnapshot = structuredClone(initialSnapshot);
  let stepCounter = 0;

  const nextId = (name: string): string => {
    stepCounter += 1;

    return `${name}-${String(stepCounter)}`;
  };

  const recalcCart = (): void => {
    const sub = sumMinor(snap.posCartLines.map((l) => multiplyMinor(l.unitPriceCents, l.quantity)));
    const tax = calculateTaxMinor(sub, snap.taxRateBps, 'half_up');
    snap.posSubtotalCents = sub;
    snap.posTaxCents = tax;
    snap.posTotalCents = sumMinor([sub, tax]);
  };

  const ctx: CoreToolContext = { snap, hooks, relateMemory, nextId, recalcCart };

  return {
    ...createAnalyticsTools(ctx),
    ...createInventoryTools(ctx),
    ...createPosAndTaskTools(ctx),
    ...createMemoryTools(ctx),
  };
}

export type PersonalAgentTools = ReturnType<typeof createPersonalAgentTools>;
