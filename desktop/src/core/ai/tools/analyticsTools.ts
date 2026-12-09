import { tool } from 'ai';
import { z } from 'zod';
import type { AgentUiAction, SnapshotSale } from '@pos/shared/aiAgent';
import { formatBpsPercent, minorToDecimalString, sumMinor } from '@pos/shared/money';
import { badge, usd, type CoreToolContext } from './shared';

export function createAnalyticsTools(ctx: CoreToolContext) {
  const { snap, hooks, nextId } = ctx;

  return {
    getDashboardStats: tool({
      description:
        'Get restaurant dashboard performance stats: revenue, orders, average order, items sold, period comparison, sales by category, top selling products, and expiring stock.',
      inputSchema: z.object({
        timeframe: z.enum(['today', '7d', '30d', 'year']).optional(),
        navigateToDashboard: z.boolean().optional(),
      }),
      execute: ({ timeframe, navigateToDashboard }) => {
        const callId = nextId('getDashboardStats');
        const tf = timeframe ?? snap.dashboard.timeframe;

        if (timeframe !== undefined) {
          hooks.onUiAction({ kind: 'set_dashboard_timeframe', timeframe });
        }

        if (navigateToDashboard === true) {
          hooks.onUiAction({ kind: 'navigate', page: 'dashboard' });
        }

        const d = snap.dashboard;
        const avgCents = d.orders > 0 ? Math.round(d.revenueCents / d.orders) : 0;

        const revDeltaPct =
          d.previousRevenueCents > 0
            ? Number((((d.revenueCents - d.previousRevenueCents) / d.previousRevenueCents) * 100).toFixed(1))
            : 0;

        const categories = d.categories.map((c) => ({
          category: c.category,
          revenueDollars: Number(minorToDecimalString(c.currentCents)),
          formattedRevenue: usd(c.currentCents),
        }));

        const topProducts = d.topProducts.map((p) => ({
          name: p.name,
          category: p.category,
          unitsSold: p.unitsSold,
          revenueDollars: Number(minorToDecimalString(p.revenueCents)),
          formattedRevenue: usd(p.revenueCents),
        }));

        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'getDashboardStats',
            label: `Checked store performance stats (${tf})`,
            state: 'result',
            summary: `Revenue: ${usd(d.revenueCents)} across ${String(d.orders)} orders (Avg ${usd(avgCents)})`,
            details: categories.slice(0, 4).map((c) => `${c.category}: ${c.formattedRevenue}`),
          },
          badge(`Dashboard · ${tf}`, 'neutral'),
        );

        return {
          timeframe: tf,
          revenue: usd(d.revenueCents),
          revenueDollars: Number(minorToDecimalString(d.revenueCents)),
          revenueDeltaPercent: revDeltaPct,
          orders: d.orders,
          averageOrder: usd(avgCents),
          itemsSold: d.itemsSold,
          categories,
          topProducts,
          expiring: d.expiring,
        };
      },
    }),

    getSalesRecords: tool({
      description:
        'Query POS sales transactions and payment method breakdown (cash, card, transfer, store_credit, split). Supports filtering by payment method or order number.',
      inputSchema: z.object({
        paymentFilter: z.enum(['all', 'card', 'cash', 'transfer', 'store_credit', 'split']).optional(),
        orderQuery: z.string().optional(),
        navigateToSales: z.boolean().optional(),
      }),
      execute: ({ paymentFilter = 'all', orderQuery, navigateToSales }) => {
        const callId = nextId('getSalesRecords');

        if (navigateToSales === true) {
          hooks.onUiAction({ kind: 'navigate', page: 'sales' });
        }

        if (paymentFilter !== 'all' || orderQuery !== undefined) {
          const filterAction: Extract<AgentUiAction, { kind: 'set_sales_filters' }> = {
            kind: 'set_sales_filters',
            paymentFilter,
          };

          if (orderQuery !== undefined) {
            filterAction.orderQuery = orderQuery;
          }

          hooks.onUiAction(filterAction);
        }

        const needle = (orderQuery ?? '').replace('#', '').trim().toLowerCase();

        const filtered = snap.sales.filter(
          (s) =>
            (paymentFilter === 'all' || s.payment === paymentFilter) &&
            (needle === '' || s.orderNumber.toLowerCase().includes(needle)),
        );

        const paid = filtered.filter((s) => s.status === 'paid');
        const totalRevenueCents = sumMinor(paid.map((s) => s.totalCents));

        const byMethod: Record<SnapshotSale['payment'], number> = {
          card: 0,
          cash: 0,
          transfer: 0,
          store_credit: 0,
          split: 0,
        };

        for (const sale of paid) {
          byMethod[sale.payment] = byMethod[sale.payment] + sale.totalCents;
        }

        const paymentBreakdown = Object.entries(byMethod)
          .filter(([, cents]) => cents > 0)
          .map(([method, cents]) => ({
            method,
            revenueDollars: Number(minorToDecimalString(cents)),
            formatted: usd(cents),
          }));

        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'getSalesRecords',
            label: `Queried sales records${needle ? ` for "#${needle}"` : ` (${paymentFilter})`}`,
            state: 'result',
            summary: `Found ${String(paid.length)} paid sales totaling ${usd(totalRevenueCents)}`,
            details: filtered
              .slice(0, 4)
              .map((s) => `${s.orderNumber}: ${usd(s.totalCents)} (${s.payment}, ${s.status})`),
          },
          badge(`Sales · ${String(paid.length)} orders`, 'neutral'),
        );

        return {
          totalOrders: filtered.length,
          paidOrders: paid.length,
          refundedOrders: filtered.length - paid.length,
          totalRevenue: usd(totalRevenueCents),
          totalRevenueDollars: Number(minorToDecimalString(totalRevenueCents)),
          paymentBreakdown,
          recentSales: filtered.slice(0, 10).map((s) => ({
            orderNumber: s.orderNumber,
            soldAt: s.soldAt,
            itemCount: s.itemCount,
            payment: s.payment,
            status: s.status,
            total: usd(s.totalCents),
            totalDollars: Number(minorToDecimalString(s.totalCents)),
          })),
        };
      },
    }),

    getShiftAndDrawerSummary: tool({
      description:
        'Inspect active POS register shift reconciliation: opening cash float, cash vs card/transfer sales, and expected closing cash in drawer.',
      inputSchema: z.object({}),
      execute: () => {
        const callId = nextId('getShiftAndDrawerSummary');
        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'getShiftAndDrawerSummary',
            label: 'Inspected register shift & cash drawer',
            state: 'result',
            summary: snap.shiftOpen
              ? `Shift OPEN · Expected drawer: ${usd(snap.shiftExpectedDrawerCents)}`
              : 'No active shift open',
            details: snap.shiftOpen
              ? [
                  `Opening Float: ${usd(snap.openingCashCents)}`,
                  `Cash Sales: ${usd(snap.shiftCashCents)}`,
                  `Non-Cash Sales: ${usd(snap.shiftNonCashCents)}`,
                ]
              : [],
          },
          badge(snap.shiftOpen ? 'Shift Open' : 'Shift Closed', 'neutral'),
        );

        return {
          shiftOpen: snap.shiftOpen,
          openingFloat: usd(snap.openingCashCents),
          orderCount: snap.shiftOrderCount,
          grossSales: usd(snap.shiftGrossCents),
          cashSales: usd(snap.shiftCashCents),
          nonCashSales: usd(snap.shiftNonCashCents),
          expectedClosingDrawerCash: usd(snap.shiftExpectedDrawerCents),
          taxRate: formatBpsPercent(snap.taxRateBps),
        };
      },
    }),

    refundSalesOrder: tool({
      description: 'Refund a paid sale by order number (e.g. "#1048"). Requires confirmed=true.',
      inputSchema: z.object({
        orderNumber: z.string().min(1),
        restock: z.boolean().optional(),
        confirmed: z.boolean().optional(),
      }),
      execute: ({ orderNumber, restock = true, confirmed = false }) => {
        const callId = nextId('refundSalesOrder');
        const digits = orderNumber.replace('#', '').trim().toLowerCase();
        const target = snap.sales.find((s) => s.orderNumber.replace('#', '').toLowerCase() === digits);

        if (target === undefined) return { ok: false, message: `Order #${digits} was not found.` };

        if (target.status === 'refunded') return { ok: false, message: `${target.orderNumber} is already refunded.` };

        if (!confirmed) {
          return {
            ok: false,
            needsConfirmation: true,
            orderNumber: target.orderNumber,
            total: usd(target.totalCents),
            message: `Ask user to confirm refunding ${target.orderNumber} for ${usd(target.totalCents)}.`,
          };
        }

        target.status = 'refunded';
        hooks.onUiAction({ kind: 'sales_refund_order', saleId: target.id, restock });
        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'refundSalesOrder',
            label: `Refunded order ${target.orderNumber}`,
            state: 'result',
            summary: `${usd(target.totalCents)}${restock ? ' · Stock restored' : ''}`,
          },
          badge(`Refunded ${target.orderNumber}`, 'rose'),
        );

        return { ok: true, refunded: target.orderNumber, total: usd(target.totalCents), restock };
      },
    }),
  };
}
