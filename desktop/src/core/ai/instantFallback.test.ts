import { describe, expect, it } from 'vitest';
import type { AgentAppSnapshot, AgentUiAction } from '@pos/shared/aiAgent';
import type { ChatToolStep } from '@pos/shared/chat';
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
});
