import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgentAppSnapshot, AgentUiAction } from '@pos/shared/aiAgent';
import type { ChatToolStep } from '@pos/shared/chat';
import { RelateMemoryClient } from '../memory/relateClient';
import { runInstantAgentFallback } from './instantFallback';

function buildSnapshot(): AgentAppSnapshot {
  return {
    businessName: 'Maya Bistro',
    ownerName: 'Alex Rivera',
    activePage: 'chat',
    taxRateBps: 800,
    shiftOpen: true,
    openingCashCents: 20_000,
    shiftOrderCount: 3,
    shiftGrossCents: 8_450,
    shiftCashCents: 3_200,
    shiftNonCashCents: 5_250,
    shiftExpectedDrawerCents: 23_200,
    posCartLines: [],
    posSubtotalCents: 0,
    posTaxCents: 0,
    posTotalCents: 0,
    posPayment: 'cash',
    posSplitBreakdown: null,
    hasCompletedReceipt: true,
    lastReceiptOrderNumber: '#1049',
    inventory: [
      {
        id: 'i1',
        name: 'Grilled Chicken Bowl',
        category: 'Mains',
        priceCents: 1_450,
        quantity: 22,
        unit: 'bowls',
        reorderLevel: 6,
        expiresOn: null,
      },
    ],
    inventoryHistory: [
      {
        id: 'h1',
        itemId: 'i1',
        kind: 'restock',
        quantityDelta: 10,
        previousQuantity: 12,
        resultingQuantity: 22,
        note: 'Morning supplier delivery',
        createdAt: '2026-12-09T09:00:00.000Z',
        resettable: true,
      },
    ],
    sales: [
      {
        id: 's1',
        orderNumber: '#1049',
        soldAt: '2026-12-09T12:00:00.000Z',
        itemCount: 2,
        payment: 'card',
        status: 'paid',
        totalCents: 3_132,
      },
      {
        id: 's2',
        orderNumber: '#1048',
        soldAt: '2026-12-09T11:30:00.000Z',
        itemCount: 1,
        payment: 'cash',
        status: 'paid',
        totalCents: 1_566,
      },
    ],
    tasks: [],
    dashboard: {
      timeframe: 'today',
      revenueCents: 4_698,
      previousRevenueCents: 3_900,
      orders: 2,
      previousOrders: 2,
      itemsSold: 3,
      previousItemsSold: 3,
      categories: [
        { category: 'Mains', currentCents: 3_400, previousCents: 2_900 },
        { category: 'Drinks', currentCents: 1_298, previousCents: 1_000 },
      ],
      topProducts: [
        {
          id: 'i1',
          name: 'Grilled Chicken Bowl',
          category: 'Mains',
          unitsSold: 2,
          revenueCents: 2_900,
        },
      ],
      expiring: [],
    },
  };
}

describe('runInstantAgentFallback (Vercel AI SDK core tools)', () => {
  it('emits tool steps and generates a ```chart block for category chart prompts', async () => {
    const steps: ChatToolStep[] = [];
    const actions: AgentUiAction[] = [];

    const reply = await runInstantAgentFallback(
      'Show a bar chart of sales by category',
      buildSnapshot(),
      {
        onStep: (step) => {
          steps.push(step);
        },
        onUiAction: (action) => {
          actions.push(action);
        },
      },
    );

    expect(steps).toHaveLength(1);
    expect(steps[0]?.state).toBe('result');
    expect(actions[0]?.kind).toBe('set_dashboard_timeframe');
    expect(reply).toContain('```chart');
    expect(reply).toContain('"chartType":"bar"');
    expect(reply).toContain('Mains');
  });

  it('executes POS cart + payment UI actions via AI SDK tools when ringing up an order', async () => {
    const steps: ChatToolStep[] = [];
    const actions: AgentUiAction[] = [];

    const reply = await runInstantAgentFallback(
      'Sell 2 Grilled Chicken Bowls on card',
      buildSnapshot(),
      {
        onStep: (step) => {
          steps.push(step);
        },
        onUiAction: (action) => {
          actions.push(action);
        },
      },
    );

    expect(reply).toContain('Grilled Chicken Bowl');
    expect(actions.some((a) => a.kind === 'pos_add_item' && a.quantity === 2)).toBe(true);
    expect(actions.some((a) => a.kind === 'pos_set_payment' && a.method === 'card')).toBe(true);
  });

  it('restocks, inspects history, resets restock, and confirms deletion via AI SDK tools', async () => {
    const actions: AgentUiAction[] = [];

    const hooks = {
      onStep: () => {
        // recorded by caller
      },
      onUiAction: (action: AgentUiAction) => {
        actions.push(action);
      },
    };

    const restockReply = await runInstantAgentFallback(
      'Restock 8 Grilled Chicken Bowls',
      buildSnapshot(),
      hooks,
    );

    expect(restockReply).toContain('+8 bowls');
    expect(
      actions.some((a) => a.kind === 'inventory_restock_product' && a.quantity === 8),
    ).toBe(true);

    const historyReply = await runInstantAgentFallback(
      'View history for Grilled Chicken Bowl',
      buildSnapshot(),
      hooks,
    );

    expect(historyReply).toContain('Stock & Restock History');
    expect(actions.some((a) => a.kind === 'inventory_open_history' && a.itemId === 'i1')).toBe(
      true,
    );

    const resetReply = await runInstantAgentFallback(
      'Reset restock for Grilled Chicken Bowl',
      buildSnapshot(),
      hooks,
    );

    expect(resetReply).toContain('-**10 bowls**');
    expect(actions.some((a) => a.kind === 'inventory_reset_restock' && a.itemId === 'i1')).toBe(
      true,
    );

    const askDelete = await runInstantAgentFallback(
      'Delete Grilled Chicken Bowl from inventory',
      buildSnapshot(),
      hooks,
    );

    expect(askDelete).toContain('Confirm deletion of **Grilled Chicken Bowl**');
    expect(actions.some((a) => a.kind === 'inventory_delete_product')).toBe(false);

    const confirmDelete = await runInstantAgentFallback('Yes', buildSnapshot(), hooks, [
      { role: 'assistant', content: askDelete },
    ]);

    expect(confirmDelete).toContain('Deleted **Grilled Chicken Bowl**');
    expect(actions.some((a) => a.kind === 'inventory_delete_product' && a.itemId === 'i1')).toBe(
      true,
    );
  });

  it('persists superseding business facts and surfaces Guest allergies via Relate memory tools', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'maya-agent-relate-'));
    const rlFile = join(tempDir, 'agent-memory.rl');
    const relate = new RelateMemoryClient(rlFile);
    const steps: ChatToolStep[] = [];
    const actions: AgentUiAction[] = [];

    const hooks = {
      onStep: (step: ChatToolStep) => {
        steps.push(step);
      },
      onUiAction: (action: AgentUiAction) => {
        actions.push(action);
      },
    };

    try {
      const rememberReply = await runInstantAgentFallback(
        'Remember that our primary protein supplier switched to Ridgecrest Farms on Mondays at 7 AM',
        buildSnapshot(),
        hooks,
        [],
        relate,
      );

      expect(rememberReply).toContain('Ridgecrest Farms');
      expect(rememberReply).toContain('[:SUPERSEDES]');

      const briefingReply = await runInstantAgentFallback(
        'Give me my connected shift briefing and what you remember about my business',
        buildSnapshot(),
        hooks,
        [],
        relate,
      );

      expect(briefingReply).toContain('Connected Memory Briefing');
      expect(briefingReply).toContain('Ridgecrest Farms');
      expect(briefingReply).toContain('Sarah Jenkins');

      const orderForGuest = await runInstantAgentFallback(
        'Sell 1 Grilled Chicken Bowl for Sarah Jenkins on card',
        buildSnapshot(),
        hooks,
        [],
        relate,
      );

      expect(orderForGuest).toContain('Grilled Chicken Bowl');
      expect(orderForGuest).toContain('Relate Guest Alert (Sarah Jenkins)');
      expect(orderForGuest).toContain('peanut & shellfish allergy');
      expect(steps.some((s) => s.toolName === 'rememberBusinessFact')).toBe(true);
      expect(steps.some((s) => s.toolName === 'recallConnectedMemory')).toBe(true);
    } finally {
      relate.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
