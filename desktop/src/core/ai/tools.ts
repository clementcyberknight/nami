import { tool } from 'ai';
import { z } from 'zod';
import type {
  AgentAppSnapshot,
  AgentUiAction,
  SnapshotInventoryItem,
} from '@pos/shared/aiAgent';
import type { ChatToolBadge, ChatToolStep } from '@pos/shared/chat';
import { memoryTopicSchema } from '@pos/shared/memory';
import {
  calculateTaxMinor,
  formatBpsPercent,
  minorToDecimalString,
  multiplyMinor,
  parseMajorToMinor,
  parsePercentToBps,
  subtractMinor,
  sumMinor,
} from '@pos/shared/money';

function usd(cents: number): string {
  return `$${minorToDecimalString(cents)}`;
}

function dollarsToCents(dollars: number): number {
  if (!Number.isFinite(dollars) || dollars < 0) return 0;
  return parseMajorToMinor(dollars.toFixed(2)) ?? Math.round(dollars * 100);
}

function findProduct(
  items: readonly SnapshotInventoryItem[],
  query: string,
): { exact: SnapshotInventoryItem | null; matches: SnapshotInventoryItem[] } {
  const needle = query.trim().toLowerCase().replace(/s$/, '');
  if (!needle) return { exact: null, matches: [] };
  for (const item of items) {
    const norm = item.name.toLowerCase().replace(/s$/, '');
    if (norm === needle || item.name.toLowerCase() === query.trim().toLowerCase()) {
      return { exact: item, matches: [item] };
    }
  }
  const tokens = needle.split(/\s+/).filter((t) => t.length > 1);
  const matches = items.filter((item) => {
    const hay = `${item.name.toLowerCase()} ${item.category.toLowerCase()}`;
    return hay.includes(needle) || (tokens.length > 0 && tokens.every((t) => hay.includes(t)));
  });
  return { exact: matches.length === 1 ? (matches[0] ?? null) : null, matches };
}

import type { RelateMemoryClient } from '../memory/relateClient';

export interface CoreToolHooks {
  readonly onStep: (step: ChatToolStep, badge?: ChatToolBadge) => void;
  readonly onUiAction: (action: AgentUiAction) => void;
}

function badge(label: string, tone: ChatToolBadge['tone'] = 'neutral'): ChatToolBadge {
  return { id: crypto.randomUUID(), label, tone };
}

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
          hooks.onUiAction({
            kind: 'set_sales_filters',
            paymentFilter,
            ...(orderQuery !== undefined ? { orderQuery } : {}),
          });
        }

        const needle = (orderQuery ?? '').replace('#', '').trim().toLowerCase();
        const filtered = snap.sales.filter(
          (s) =>
            (paymentFilter === 'all' || s.payment === paymentFilter) &&
            (needle === '' || s.orderNumber.toLowerCase().includes(needle)),
        );
        const paid = filtered.filter((s) => s.status === 'paid');
        const totalRevenueCents = sumMinor(paid.map((s) => s.totalCents));

        const byMethod: Record<string, number> = {
          card: 0,
          cash: 0,
          transfer: 0,
          store_credit: 0,
          split: 0,
        };
        for (const sale of paid) {
          byMethod[sale.payment] = (byMethod[sale.payment] ?? 0) + sale.totalCents;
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

    getInventoryStock: tool({
      description:
        'Check inventory products, stock counts, low-stock reorder alerts, out-of-stock items, and expiring batches.',
      inputSchema: z.object({
        search: z.string().optional(),
        filter: z.enum(['all', 'low', 'out', 'expiring']).optional(),
        navigateToInventory: z.boolean().optional(),
      }),
      execute: ({ search, filter = 'all', navigateToInventory }) => {
        const callId = nextId('getInventoryStock');
        if (navigateToInventory === true) {
          hooks.onUiAction({ kind: 'navigate', page: 'inventory' });
        }
        const todayMs = new Date().setHours(0, 0, 0, 0);
        const isExpiring = (expiresOn: string | null): boolean => {
          if (expiresOn === null) return false;
          const diffDays = Math.round((new Date(expiresOn).getTime() - todayMs) / 86_400_000);
          return diffDays <= 7;
        };

        let items = snap.inventory;
        if (search !== undefined && search.trim() !== '') {
          items = findProduct(items, search).matches;
        }
        if (filter === 'low') items = items.filter((i) => i.quantity > 0 && i.quantity <= i.reorderLevel);
        if (filter === 'out') items = items.filter((i) => i.quantity <= 0);
        if (filter === 'expiring') items = items.filter((i) => isExpiring(i.expiresOn));

        const lowCount = snap.inventory.filter((i) => i.quantity > 0 && i.quantity <= i.reorderLevel).length;
        const outCount = snap.inventory.filter((i) => i.quantity <= 0).length;
        const expiringCount = snap.inventory.filter((i) => isExpiring(i.expiresOn)).length;

        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'getInventoryStock',
            label: `Checked inventory stock (${filter})`,
            state: 'result',
            summary: `${String(snap.inventory.length)} products tracked · ${String(lowCount)} low · ${String(outCount)} out · ${String(expiringCount)} expiring`,
            details: items
              .slice(0, 4)
              .map((i) => `${i.name}: ${String(i.quantity)} ${i.unit} (${usd(i.priceCents)})`),
          },
          badge('Checked Inventory', 'neutral'),
        );

        return {
          totalTracked: snap.inventory.length,
          lowStockCount: lowCount,
          outOfStockCount: outCount,
          expiringCount,
          items: items.slice(0, 15).map((i) => ({
            name: i.name,
            category: i.category,
            price: usd(i.priceCents),
            priceDollars: Number(minorToDecimalString(i.priceCents)),
            quantity: i.quantity,
            unit: i.unit,
            reorderLevel: i.reorderLevel,
            expiresOn: i.expiresOn,
          })),
        };
      },
    }),

    addInventoryProduct: tool({
      description: 'Add a new product to Maya Inventory (immediately available on POS).',
      inputSchema: z.object({
        name: z.string().min(1),
        category: z.string().min(1),
        priceDollars: z.number().min(0),
        quantity: z.number().int().min(0),
        unit: z.string().optional(),
        reorderLevel: z.number().int().min(0).optional(),
        expiresOn: z.string().optional(),
      }),
      execute: ({ name, category, priceDollars, quantity, unit = 'pcs', reorderLevel = 10, expiresOn }) => {
        const callId = nextId('addInventoryProduct');
        const priceCents = dollarsToCents(priceDollars);
        const validExpiry = expiresOn !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(expiresOn) ? expiresOn : null;

        const newItem: SnapshotInventoryItem = {
          id: `new-${crypto.randomUUID()}`,
          name: name.trim(),
          category: category.trim(),
          priceCents,
          quantity,
          unit,
          reorderLevel,
          expiresOn: validExpiry,
        };
        snap.inventory.unshift(newItem);
        snap.inventoryHistory.unshift({
          id: `hist-${crypto.randomUUID()}`,
          itemId: newItem.id,
          kind: 'initial',
          quantityDelta: quantity,
          previousQuantity: 0,
          resultingQuantity: quantity,
          note: 'Product created',
          createdAt: new Date().toISOString(),
          resettable: false,
        });

        hooks.onUiAction({
          kind: 'inventory_add_product',
          name: newItem.name,
          category: newItem.category,
          priceCents,
          quantity,
          unit,
          reorderLevel,
          expiresOn: validExpiry,
        });

        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'addInventoryProduct',
            label: `Added "${newItem.name}" to Inventory`,
            state: 'result',
            summary: `${String(quantity)} ${unit} in ${newItem.category} at ${usd(priceCents)}`,
          },
          badge(`Added ${newItem.name}`, 'lime'),
        );

        return {
          ok: true,
          product: {
            name: newItem.name,
            category: newItem.category,
            price: usd(priceCents),
            quantity,
            unit,
          },
        };
      },
    }),

    restockInventoryProduct: tool({
      description:
        'Restock an existing Inventory product by adding units (and optional updated expiry date or restock note).',
      inputSchema: z.object({
        productQuery: z.string().min(1),
        quantity: z.number().int().min(1),
        expiresOn: z.string().optional(),
        note: z.string().optional(),
      }),
      execute: ({ productQuery, quantity, expiresOn, note }) => {
        const callId = nextId('restockInventoryProduct');
        const found = findProduct(snap.inventory, productQuery);
        const target = found.exact ?? found.matches[0];
        if (target === undefined) {
          hooks.onStep({
            toolCallId: callId,
            toolName: 'restockInventoryProduct',
            label: `Product "${productQuery}" not found`,
            state: 'result',
            summary: 'No matching Inventory product to restock',
          });
          return { ok: false as const, message: `No product matched "${productQuery}".` };
        }

        const prevQty = target.quantity;
        const nextQty = prevQty + quantity;
        const validExpiry =
          expiresOn !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(expiresOn)
            ? expiresOn
            : undefined;
        const cleanNote = note?.trim() ?? '';

        snap.inventory = snap.inventory.map((item) =>
          item.id === target.id
            ? {
                ...item,
                quantity: nextQty,
                ...(validExpiry !== undefined ? { expiresOn: validExpiry } : {}),
              }
            : item,
        );
        snap.inventoryHistory.unshift({
          id: `hist-${crypto.randomUUID()}`,
          itemId: target.id,
          kind: 'restock',
          quantityDelta: quantity,
          previousQuantity: prevQty,
          resultingQuantity: nextQty,
          note: cleanNote !== '' ? cleanNote : 'Stock replenishment',
          createdAt: new Date().toISOString(),
          resettable: true,
        });

        hooks.onUiAction({
          kind: 'inventory_restock_product',
          itemId: target.id,
          quantity,
          ...(validExpiry !== undefined ? { expiresOn: validExpiry } : {}),
          ...(cleanNote !== '' ? { note: cleanNote } : {}),
        });

        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'restockInventoryProduct',
            label: `Restocked ${target.name} (+${String(quantity)} ${target.unit})`,
            state: 'result',
            summary: `Stock updated from ${String(prevQty)} → ${String(nextQty)} ${target.unit}`,
          },
          badge(`Restocked ${target.name} +${String(quantity)}`, 'lime'),
        );

        return {
          ok: true as const,
          product: target.name,
          addedQuantity: quantity,
          previousQuantity: prevQty,
          resultingQuantity: nextQty,
          unit: target.unit,
        };
      },
    }),

    getProductHistory: tool({
      description:
        'View the stock movement and restock history ledger for an Inventory product (initial stock, restocks, POS sales, refunds, and restock resets). Optionally opens the Product History modal on Inventory.',
      inputSchema: z.object({
        productQuery: z.string().min(1),
        openModal: z.boolean().optional(),
      }),
      execute: ({ productQuery, openModal }) => {
        const callId = nextId('getProductHistory');
        const found = findProduct(snap.inventory, productQuery);
        const target = found.exact ?? found.matches[0];
        if (target === undefined) {
          hooks.onStep({
            toolCallId: callId,
            toolName: 'getProductHistory',
            label: `Product "${productQuery}" not found`,
            state: 'result',
            summary: 'No matching Inventory product',
          });
          return { ok: false as const, message: `No product matched "${productQuery}".` };
        }

        if (openModal === true) {
          hooks.onUiAction({ kind: 'inventory_open_history', itemId: target.id });
        }

        const entries = snap.inventoryHistory.filter((entry) => entry.itemId === target.id);
        const activeRestocked = entries.reduce(
          (sum, entry) =>
            entry.kind === 'restock' && entry.resettable
              ? sum + Math.max(0, entry.quantityDelta)
              : sum,
          0,
        );

        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'getProductHistory',
            label: `Inspected history for ${target.name}`,
            state: 'result',
            summary: `${String(entries.length)} ledger event(s) · Active restocked: +${String(activeRestocked)} ${target.unit}`,
            details: entries
              .slice(0, 5)
              .map(
                (e) =>
                  `${e.kind}: ${e.quantityDelta >= 0 ? '+' : ''}${String(e.quantityDelta)} (${String(e.previousQuantity)} → ${String(e.resultingQuantity)} ${target.unit}) — ${e.note}`,
              ),
          },
          badge(`History · ${target.name}`, 'blue'),
        );

        return {
          ok: true as const,
          product: target.name,
          category: target.category,
          currentQuantity: target.quantity,
          unit: target.unit,
          activeRestockedQuantity: activeRestocked,
          entries: entries.slice(0, 15).map((e) => ({
            kind: e.kind,
            quantityDelta: e.quantityDelta,
            previousQuantity: e.previousQuantity,
            resultingQuantity: e.resultingQuantity,
            note: e.note,
            createdAt: e.createdAt,
            resettable: e.resettable,
          })),
        };
      },
    }),

    resetProductRestock: tool({
      description:
        'Reset/undo active restock additions on an Inventory product, reverting its stock count prior to those restocks and recording a restock_reset entry in history.',
      inputSchema: z.object({
        productQuery: z.string().min(1),
      }),
      execute: ({ productQuery }) => {
        const callId = nextId('resetProductRestock');
        const found = findProduct(snap.inventory, productQuery);
        const target = found.exact ?? found.matches[0];
        if (target === undefined) {
          hooks.onStep({
            toolCallId: callId,
            toolName: 'resetProductRestock',
            label: `Product "${productQuery}" not found`,
            state: 'result',
            summary: 'No matching Inventory product',
          });
          return { ok: false as const, message: `No product matched "${productQuery}".` };
        }

        const activeEntries = snap.inventoryHistory.filter(
          (entry) =>
            entry.itemId === target.id && entry.kind === 'restock' && entry.resettable,
        );
        if (activeEntries.length === 0) {
          hooks.onStep({
            toolCallId: callId,
            toolName: 'resetProductRestock',
            label: `Checked restocks on ${target.name}`,
            state: 'result',
            summary: 'No active restock entries to reset',
          });
          return {
            ok: false as const,
            message: `There are no active restocks to reset for ${target.name} (current stock: ${String(target.quantity)} ${target.unit}).`,
          };
        }

        const revertSum = activeEntries.reduce(
          (sum, e) => sum + Math.max(0, e.quantityDelta),
          0,
        );
        const prevQty = target.quantity;
        const nextQty = Math.max(0, prevQty - revertSum);
        const reverted = prevQty - nextQty;
        const resetIds = new Set(activeEntries.map((e) => e.id));

        snap.inventory = snap.inventory.map((item) =>
          item.id === target.id ? { ...item, quantity: nextQty } : item,
        );
        snap.inventoryHistory = [
          {
            id: `hist-${crypto.randomUUID()}`,
            itemId: target.id,
            kind: 'restock_reset',
            quantityDelta: -reverted,
            previousQuantity: prevQty,
            resultingQuantity: nextQty,
            note: 'Reset restock via Maya',
            createdAt: new Date().toISOString(),
            resettable: false,
          },
          ...snap.inventoryHistory.map((entry) =>
            resetIds.has(entry.id) ? { ...entry, resettable: false } : entry,
          ),
        ];

        hooks.onUiAction({
          kind: 'inventory_reset_restock',
          itemId: target.id,
        });

        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'resetProductRestock',
            label: `Reset restock on ${target.name} (-${String(reverted)} ${target.unit})`,
            state: 'result',
            summary: `Stock reverted from ${String(prevQty)} → ${String(nextQty)} ${target.unit}`,
          },
          badge(`Reset restock · ${target.name}`, 'amber'),
        );

        return {
          ok: true as const,
          product: target.name,
          revertedQuantity: reverted,
          previousQuantity: prevQty,
          resultingQuantity: nextQty,
          unit: target.unit,
        };
      },
    }),

    deleteInventoryProduct: tool({
      description:
        'Delete a product from Inventory and the POS catalog. Pass confirmed=true ONLY after the user explicitly confirms deleting that product; otherwise pass confirmed=false to inspect the product and request confirmation.',
      inputSchema: z.object({
        productQuery: z.string().min(1),
        confirmed: z.boolean().optional(),
      }),
      execute: ({ productQuery, confirmed = false }) => {
        const callId = nextId('deleteInventoryProduct');
        const found = findProduct(snap.inventory, productQuery);
        const target = found.exact ?? found.matches[0];
        if (target === undefined) {
          hooks.onStep({
            toolCallId: callId,
            toolName: 'deleteInventoryProduct',
            label: `Product "${productQuery}" not found`,
            state: 'result',
            summary: 'No matching Inventory product',
          });
          return { ok: false as const, message: `No product matched "${productQuery}".` };
        }

        if (!confirmed) {
          hooks.onStep({
            toolCallId: callId,
            toolName: 'deleteInventoryProduct',
            label: `Prepared deletion check for ${target.name}`,
            state: 'result',
            summary: `Awaiting confirmation (${String(target.quantity)} ${target.unit} in stock at ${usd(target.priceCents)})`,
          });
          return {
            ok: true as const,
            needsConfirmation: true as const,
            product: target.name,
            category: target.category,
            quantity: target.quantity,
            unit: target.unit,
            price: usd(target.priceCents),
            message: `Confirm before deleting "${target.name}" (${String(target.quantity)} ${target.unit} on hand).`,
          };
        }

        snap.inventory = snap.inventory.filter((item) => item.id !== target.id);
        snap.inventoryHistory = snap.inventoryHistory.filter((entry) => entry.itemId !== target.id);
        snap.posCartLines = snap.posCartLines.filter((line) => line.itemId !== target.id);
        recalcCart();

        hooks.onUiAction({
          kind: 'inventory_delete_product',
          itemId: target.id,
        });

        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'deleteInventoryProduct',
            label: `Deleted "${target.name}" from Inventory`,
            state: 'result',
            summary: `Removed ${target.name} (${target.category}) from Inventory & POS`,
          },
          badge(`Deleted ${target.name}`, 'rose'),
        );

        return {
          ok: true as const,
          needsConfirmation: false as const,
          deleted: target.name,
          category: target.category,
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

    navigateToPage: tool({
      description: 'Switch the active screen in Maya (chat, dashboard, inventory, pos, sales, tasks) or open Settings.',
      inputSchema: z.object({
        page: z.enum(['chat', 'dashboard', 'inventory', 'pos', 'sales', 'tasks']),
        openSettings: z.boolean().optional(),
      }),
      execute: ({ page, openSettings = false }) => {
        const callId = nextId('navigateToPage');
        snap.activePage = page;
        hooks.onUiAction({ kind: 'navigate', page, openSettings });
        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'navigateToPage',
            label: `Switched screen to ${page.toUpperCase()}`,
            state: 'result',
            summary: openSettings ? `Opened ${page} and Settings modal` : `Active view: ${page}`,
          },
          badge(`Opened ${page.toUpperCase()}`, 'blue'),
        );
        return { ok: true, page, openSettings };
      },
    }),

    posManageCart: tool({
      description: 'Add a product, set exact quantity, remove an item, or clear the live POS order cart.',
      inputSchema: z.object({
        operation: z.enum(['add', 'set_quantity', 'remove', 'clear', 'read']),
        productQuery: z.string().optional(),
        quantity: z.number().int().min(0).optional(),
      }),
      execute: ({ operation, productQuery = '', quantity = 1 }) => {
        const callId = nextId('posManageCart');

        if (operation === 'clear') {
          snap.posCartLines = [];
          recalcCart();
          hooks.onUiAction({ kind: 'pos_clear_cart' });
          hooks.onStep(
            {
              toolCallId: callId,
              toolName: 'posManageCart',
              label: 'Cleared POS order cart',
              state: 'result',
              summary: 'Cart is now empty ($0.00)',
            },
            badge('Cleared POS cart', 'amber'),
          );
          return { ok: true, cartLines: [], total: '$0.00' };
        }

        if (operation === 'read') {
          hooks.onStep({
            toolCallId: callId,
            toolName: 'posManageCart',
            label: 'Read live POS cart',
            state: 'result',
            summary:
              snap.posCartLines.length === 0
                ? 'Cart is empty'
                : `${String(snap.posCartLines.length)} lines · Total ${usd(snap.posTotalCents)}`,
          });
          return {
            ok: true,
            lines: snap.posCartLines,
            subtotal: usd(snap.posSubtotalCents),
            tax: usd(snap.posTaxCents),
            total: usd(snap.posTotalCents),
            payment: snap.posPayment,
          };
        }

        const { exact, matches } = findProduct(snap.inventory, productQuery);
        if (exact === null && matches.length > 1) {
          return {
            ok: false,
            ambiguous: true,
            message: `Multiple products matched "${productQuery}". Ask the user which one they want.`,
            candidates: matches.slice(0, 5).map((m) => ({
              name: m.name,
              price: usd(m.priceCents),
              stock: m.quantity,
            })),
          };
        }

        const product = exact ?? matches[0];
        if (product === undefined) {
          return { ok: false, message: `No product matched "${productQuery}".` };
        }

        if (operation === 'remove' || (operation === 'set_quantity' && quantity === 0)) {
          snap.posCartLines = snap.posCartLines.filter((l) => l.itemId !== product.id);
          recalcCart();
          hooks.onUiAction({ kind: 'pos_remove_item', itemId: product.id });
          hooks.onStep(
            {
              toolCallId: callId,
              toolName: 'posManageCart',
              label: `Removed ${product.name} from POS cart`,
              state: 'result',
              summary: `New cart total: ${usd(snap.posTotalCents)}`,
            },
            badge(`Removed ${product.name}`, 'amber'),
          );
          return { ok: true, removed: product.name, cartTotal: usd(snap.posTotalCents) };
        }

        if (product.quantity <= 0) {
          return { ok: false, message: `${product.name} is out of stock.` };
        }

        const safeQty = Math.max(1, quantity);
        const existingIdx = snap.posCartLines.findIndex((l) => l.itemId === product.id);
        if (operation === 'add') {
          const currentQty = existingIdx >= 0 ? (snap.posCartLines[existingIdx]?.quantity ?? 0) : 0;
          const nextQty = Math.min(product.quantity, currentQty + safeQty);
          const addedDelta = nextQty - currentQty;
          if (addedDelta <= 0) {
            return { ok: false, message: `All ${String(product.quantity)} ${product.unit} of ${product.name} are already in the cart.` };
          }
          if (existingIdx >= 0) {
            const cur = snap.posCartLines[existingIdx];
            if (cur !== undefined) snap.posCartLines[existingIdx] = { ...cur, quantity: nextQty };
          } else {
            snap.posCartLines.push({
              itemId: product.id,
              name: product.name,
              unitPriceCents: product.priceCents,
              quantity: addedDelta,
              maxStock: product.quantity,
            });
          }
          recalcCart();
          hooks.onUiAction({ kind: 'pos_add_item', itemId: product.id, quantity: addedDelta });
          hooks.onStep(
            {
              toolCallId: callId,
              toolName: 'posManageCart',
              label: `Added ${String(addedDelta)} × ${product.name} to POS cart`,
              state: 'result',
              summary: `Cart total: ${usd(snap.posTotalCents)}`,
            },
            badge(`+${String(addedDelta)} ${product.name}`, 'lime'),
          );
          return { ok: true, added: product.name, quantity: addedDelta, cartTotal: usd(snap.posTotalCents) };
        }

        // set_quantity
        const capped = Math.min(product.quantity, safeQty);
        if (existingIdx >= 0) {
          const cur = snap.posCartLines[existingIdx];
          if (cur !== undefined) snap.posCartLines[existingIdx] = { ...cur, quantity: capped };
        } else {
          snap.posCartLines.push({
            itemId: product.id,
            name: product.name,
            unitPriceCents: product.priceCents,
            quantity: capped,
            maxStock: product.quantity,
          });
        }
        recalcCart();
        hooks.onUiAction({ kind: 'pos_set_quantity', itemId: product.id, quantity: capped });
        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'posManageCart',
            label: `Set ${product.name} quantity to ${String(capped)}`,
            state: 'result',
            summary: `Cart total: ${usd(snap.posTotalCents)}`,
          },
          badge(`${product.name} × ${String(capped)}`, 'lime'),
        );
        return { ok: true, product: product.name, quantity: capped, cartTotal: usd(snap.posTotalCents) };
      },
    }),

    posConfigurePayment: tool({
      description:
        'Select POS single payment method (cash, transfer, card, store_credit), open Split Payment modal, or configure split amounts in dollars (supports remainingTo).',
      inputSchema: z.object({
        mode: z.enum(['single', 'open_split_modal', 'set_split']),
        singleMethod: z.enum(['cash', 'transfer', 'card', 'store_credit']).optional(),
        cashDollars: z.number().min(0).optional(),
        transferDollars: z.number().min(0).optional(),
        cardDollars: z.number().min(0).optional(),
        storeCreditDollars: z.number().min(0).optional(),
        remainingTo: z.enum(['cash', 'transfer', 'card', 'store_credit']).optional(),
      }),
      execute: ({
        mode,
        singleMethod,
        cashDollars = 0,
        transferDollars = 0,
        cardDollars = 0,
        storeCreditDollars = 0,
        remainingTo,
      }) => {
        const callId = nextId('posConfigurePayment');

        if (mode === 'open_split_modal') {
          hooks.onUiAction({ kind: 'navigate', page: 'pos' });
          hooks.onUiAction({ kind: 'pos_open_split_modal' });
          hooks.onStep(
            {
              toolCallId: callId,
              toolName: 'posConfigurePayment',
              label: 'Opened Split Payment Breakdown modal',
              state: 'result',
              summary: `Order total: ${usd(snap.posTotalCents)}`,
            },
            badge('Opened Split Modal', 'blue'),
          );
          return { ok: true, total: usd(snap.posTotalCents) };
        }

        if (mode === 'single') {
          const method = singleMethod ?? 'cash';
          snap.posPayment = method;
          snap.posSplitBreakdown = null;
          hooks.onUiAction({ kind: 'pos_set_payment', method });
          hooks.onStep(
            {
              toolCallId: callId,
              toolName: 'posConfigurePayment',
              label: `Set POS payment method to ${method.replace('_', ' ')}`,
              state: 'result',
              summary: `Total due: ${usd(snap.posTotalCents)}`,
            },
            badge(`Payment · ${method.replace('_', ' ')}`, 'blue'),
          );
          return { ok: true, payment: method, total: usd(snap.posTotalCents) };
        }

        if (snap.posTotalCents <= 0) {
          return { ok: false, message: 'Cart is empty; add items before splitting payment.' };
        }

        const breakdown = {
          cash: dollarsToCents(cashDollars),
          transfer: dollarsToCents(transferDollars),
          card: dollarsToCents(cardDollars),
          store_credit: dollarsToCents(storeCreditDollars),
        };
        if (remainingTo !== undefined) {
          const used = sumMinor([breakdown.cash, breakdown.transfer, breakdown.card, breakdown.store_credit]);
          const rem = subtractMinor(snap.posTotalCents, used);
          if (rem < 0) {
            return { ok: false, message: `Split amounts (${usd(used)}) exceed total (${usd(snap.posTotalCents)}).` };
          }
          breakdown[remainingTo] = sumMinor([breakdown[remainingTo], rem]);
        }
        const vals = [breakdown.cash, breakdown.transfer, breakdown.card, breakdown.store_credit];
        if (vals.filter((v) => v > 0).length < 2 || sumMinor(vals) !== snap.posTotalCents) {
          return {
            ok: false,
            message: `Split must include at least 2 channels summing exactly to ${usd(snap.posTotalCents)}.`,
          };
        }

        snap.posPayment = 'split';
        snap.posSplitBreakdown = breakdown;
        hooks.onUiAction({ kind: 'pos_set_split', breakdown });
        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'posConfigurePayment',
            label: 'Configured POS split payment',
            state: 'result',
            summary: `Balanced exactly to ${usd(snap.posTotalCents)}`,
          },
          badge('Configured Split Payment', 'lime'),
        );
        return { ok: true, split: breakdown, total: usd(snap.posTotalCents) };
      },
    }),

    posCheckoutAndReceipt: tool({
      description:
        'Complete and charge the current POS sale (require explicit user confirmation first), print the 80mm thermal receipt, or close the receipt to start a new sale.',
      inputSchema: z.object({
        action: z.enum(['complete_sale', 'print_receipt', 'start_new_sale']),
        confirmed: z.boolean().optional(),
      }),
      execute: ({ action, confirmed = false }) => {
        const callId = nextId('posCheckoutAndReceipt');

        if (action === 'print_receipt') {
          if (!snap.hasCompletedReceipt) {
            return { ok: false, message: 'No completed sale receipt is currently available to print.' };
          }
          hooks.onUiAction({ kind: 'pos_print_receipt' });
          hooks.onStep(
            {
              toolCallId: callId,
              toolName: 'posCheckoutAndReceipt',
              label: `Sent thermal receipt ${snap.lastReceiptOrderNumber ?? ''} to printer`,
              state: 'result',
              summary: 'Opened 80mm thermal print dialog',
            },
            badge('Printed Receipt', 'blue'),
          );
          return { ok: true, printed: snap.lastReceiptOrderNumber };
        }

        if (action === 'start_new_sale') {
          snap.hasCompletedReceipt = false;
          hooks.onUiAction({ kind: 'pos_start_new_sale' });
          hooks.onStep(
            {
              toolCallId: callId,
              toolName: 'posCheckoutAndReceipt',
              label: 'Closed receipt & started next sale',
              state: 'result',
              summary: 'POS terminal ready for next customer',
            },
            badge('Next Sale Ready', 'lime'),
          );
          return { ok: true, message: 'Receipt closed. Terminal is ready for the next sale.' };
        }

        if (snap.posCartLines.length === 0) {
          return { ok: false, message: 'Cart is empty. Add items before completing a sale.' };
        }
        if (!snap.shiftOpen) {
          return { ok: false, message: 'No shift is open. Open a shift before charging.' };
        }
        if (!confirmed) {
          return {
            ok: false,
            needsConfirmation: true,
            message: `Ask the user to confirm charging ${usd(snap.posTotalCents)} via ${snap.posPayment.replace('_', ' ')} before passing confirmed=true.`,
          };
        }

        const chargedTotal = snap.posTotalCents;
        snap.posCartLines = [];
        recalcCart();
        snap.hasCompletedReceipt = true;
        hooks.onUiAction({ kind: 'pos_complete_sale' });
        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'posCheckoutAndReceipt',
            label: `Completed POS sale (${usd(chargedTotal)})`,
            state: 'result',
            summary: 'Receipt generated and ready for thermal printing',
          },
          badge(`Charged ${usd(chargedTotal)}`, 'lime'),
        );
        return {
          ok: true,
          charged: usd(chargedTotal),
          message: 'Sale completed! Receipt modal is open for printing or starting the next sale.',
        };
      },
    }),

    manageShiftAndTax: tool({
      description: 'Open a POS register shift, close the active shift (requires confirmed=true), or update POS sales tax rate (%).',
      inputSchema: z.object({
        action: z.enum(['open_shift', 'close_shift', 'set_tax_rate']),
        openingCashDollars: z.number().min(0).optional(),
        taxRatePercent: z.number().min(0).max(50).optional(),
        confirmed: z.boolean().optional(),
      }),
      execute: ({ action, openingCashDollars = 200, taxRatePercent, confirmed = false }) => {
        const callId = nextId('manageShiftAndTax');
        if (action === 'open_shift') {
          if (snap.shiftOpen) return { ok: false, message: 'A shift is already open.' };
          const cents = dollarsToCents(openingCashDollars);
          snap.shiftOpen = true;
          snap.openingCashCents = cents;
          hooks.onUiAction({ kind: 'pos_open_shift', openingCashCents: cents });
          hooks.onStep(
            {
              toolCallId: callId,
              toolName: 'manageShiftAndTax',
              label: `Opened register shift with ${usd(cents)} float`,
              state: 'result',
            },
            badge(`Shift opened · ${usd(cents)}`, 'lime'),
          );
          return { ok: true, openingFloat: usd(cents) };
        }

        if (action === 'close_shift') {
          if (!snap.shiftOpen) return { ok: false, message: 'No active shift is open.' };
          if (!confirmed) {
            return {
              ok: false,
              needsConfirmation: true,
              expectedDrawer: usd(snap.shiftExpectedDrawerCents),
              message: `Ask user to confirm closing shift (Expected drawer: ${usd(snap.shiftExpectedDrawerCents)}).`,
            };
          }
          snap.shiftOpen = false;
          hooks.onUiAction({ kind: 'pos_close_shift' });
          hooks.onStep(
            {
              toolCallId: callId,
              toolName: 'manageShiftAndTax',
              label: 'Closed POS register shift',
              state: 'result',
              summary: `Final expected drawer: ${usd(snap.shiftExpectedDrawerCents)}`,
            },
            badge('Closed Shift', 'amber'),
          );
          return { ok: true, closed: true };
        }

        const bps = parsePercentToBps(String(taxRatePercent ?? 8));
        if (bps === null) return { ok: false, message: 'Invalid tax rate (must be 0–50%).' };
        snap.taxRateBps = bps;
        recalcCart();
        hooks.onUiAction({ kind: 'pos_set_tax_rate', taxRateBps: bps });
        const label = formatBpsPercent(bps);
        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'manageShiftAndTax',
            label: `Updated POS sales tax to ${label}`,
            state: 'result',
          },
          badge(`Tax · ${label}`, 'blue'),
        );
        return { ok: true, taxRate: label };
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

    manageTasks: tool({
      description: 'List, create, or move tasks on the Maya Kanban Tasks board.',
      inputSchema: z.object({
        action: z.enum(['list', 'create', 'move']),
        title: z.string().optional(),
        description: z.string().optional(),
        status: z.enum(['backlog', 'todo', 'in_progress', 'for_review']).optional(),
        priority: z.enum(['high', 'medium', 'low']).optional(),
        dueDate: z.string().optional(),
      }),
      execute: ({ action, title = '', description = '', status = 'todo', priority = 'medium', dueDate }) => {
        const callId = nextId('manageTasks');
        if (action === 'list') {
          hooks.onStep({
            toolCallId: callId,
            toolName: 'manageTasks',
            label: 'Inspected Tasks board',
            state: 'result',
            summary: `${String(snap.tasks.length)} tasks tracked`,
          });
          return { count: snap.tasks.length, tasks: snap.tasks };
        }

        if (action === 'create') {
          if (!title.trim()) return { ok: false, message: 'Task title is required.' };
          const validDue = dueDate !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : null;
          hooks.onUiAction({
            kind: 'tasks_create',
            title: title.trim(),
            description,
            status,
            priority,
            dueDate: validDue,
          });
          hooks.onStep(
            {
              toolCallId: callId,
              toolName: 'manageTasks',
              label: `Created task "${title.trim()}"`,
              state: 'result',
              summary: `Column: ${status.replace('_', ' ')} · Priority: ${priority}`,
            },
            badge(`Task · ${title.trim()}`, 'lime'),
          );
          return { ok: true, created: title.trim(), status, priority };
        }

        const needle = title.trim().toLowerCase();
        const found = snap.tasks.find((t) => t.title.toLowerCase().includes(needle) || t.id === title.trim());
        if (found === undefined) return { ok: false, message: `No task matched "${title}".` };
        found.status = status;
        hooks.onUiAction({ kind: 'tasks_move', taskId: found.id, status });
        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'manageTasks',
            label: `Moved "${found.title}" to ${status.replace('_', ' ')}`,
            state: 'result',
          },
          badge(`Moved "${found.title}"`, 'blue'),
        );
        return { ok: true, moved: found.title, status };
      },
    }),

    rememberBusinessFact: tool({
      description:
        'Persist a critical fact about the business, owner preferences, supplier schedules, policies, or kitchen SOPs into the embedded Relate by Neo4j knowledge graph (./data/memory.rl). Automatically supersedes any older open fact in the same slot with [:SUPERSEDES] provenance.',
      inputSchema: z.object({
        slot: z
          .string()
          .min(1)
          .describe(
            'Semantic slot key, e.g. "owner/report-style", "supplier/primary-protein", "policy/refund-limit", "kitchen/prep-par".',
          ),
        text: z.string().min(1).describe('Complete factual statement to remember across shifts.'),
        topic: memoryTopicSchema.optional(),
      }),
      execute: async ({ slot, text, topic = 'BusinessProfile' }) => {
        const callId = nextId('rememberBusinessFact');
        if (relateMemory === undefined) {
          return { ok: false as const, message: 'Relate memory graph is unavailable.' };
        }
        const res = await relateMemory.executeCommand({
          kind: 'remember_fact',
          slot,
          text,
          topic,
          loggedBy: snap.ownerName,
        });
        const superseded = res.matchedFacts[0]?.supersededText ?? null;
        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'rememberBusinessFact',
            label: `Saved fact to Relate graph (${slot})`,
            state: 'result',
            summary:
              superseded !== null
                ? `Superseded prior fact in slot "${slot}" (${String(res.briefing.stats.nodeCount)} nodes · ${String(res.briefing.stats.relationshipCount)} rels)`
                : `Stored under ${topic} (${String(res.briefing.stats.nodeCount)} nodes · ${String(res.briefing.stats.relationshipCount)} rels)`,
            details:
              superseded !== null
                ? [`New: ${text}`, `Superseded [:SUPERSEDES]: ${superseded}`]
                : [`Fact: ${text}`],
          },
          badge(`Relate · Saved ${topic}`, 'lime'),
        );
        return {
          ok: true as const,
          slot,
          text,
          topic,
          supersededText: superseded,
          graphNodes: res.briefing.stats.nodeCount,
          graphRelationships: res.briefing.stats.relationshipCount,
        };
      },
    }),

    recallConnectedMemory: tool({
      description:
        'Query the embedded Relate by Neo4j knowledge graph (./data/memory.rl) across connected :Fact, :Note, :Reminder, :Guest, :Supplier, and :Topic nodes using full-text search and multi-hop Cypher traversal, or omit query to load the full connected shift briefing.',
      inputSchema: z.object({
        query: z
          .string()
          .optional()
          .describe(
            'Optional guest name, supplier, topic, or keyword (e.g. "Sarah Jenkins", "Oatside", "allergy", "supplier"). Omit for full shift & business briefing.',
          ),
      }),
      execute: async ({ query }) => {
        const callId = nextId('recallConnectedMemory');
        if (relateMemory === undefined) {
          return { ok: false as const, message: 'Relate memory graph is unavailable.' };
        }
        const cleanQuery = query?.trim() ?? '';
        const res =
          cleanQuery !== ''
            ? await relateMemory.executeCommand({ kind: 'search_memory', query: cleanQuery })
            : await relateMemory.executeCommand({ kind: 'get_briefing' });

        const details: string[] = [];
        for (const f of (cleanQuery !== '' ? res.matchedFacts : res.briefing.facts).slice(0, 3)) {
          details.push(`[Fact · ${f.slot}] ${f.text}`);
        }
        for (const g of (cleanQuery !== '' ? res.matchedGuests : res.briefing.guests).slice(0, 2)) {
          details.push(`[Guest · ${g.name}] Allergies: ${g.allergies} | Prefs: ${g.preferences}`);
        }
        for (const r of (
          cleanQuery !== '' ? res.matchedReminders : res.briefing.openReminders
        ).slice(0, 2)) {
          details.push(`[Reminder · ${r.dueText}] ${r.text}`);
        }

        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'recallConnectedMemory',
            label:
              cleanQuery !== ''
                ? `Traversed Relate graph for "${cleanQuery}"`
                : 'Loaded connected Relate shift & business briefing',
            state: 'result',
            summary: `${String(res.briefing.stats.nodeCount)} nodes · ${String(res.briefing.stats.relationshipCount)} relationships in ./data/memory.rl`,
            details,
          },
          badge(
            cleanQuery !== '' ? `Relate · "${cleanQuery}"` : 'Relate · Briefing',
            'blue',
          ),
        );

        return {
          ok: true as const,
          summary: res.summary,
          stats: res.briefing.stats,
          facts: cleanQuery !== '' ? res.matchedFacts : res.briefing.facts,
          openReminders:
            cleanQuery !== '' ? res.matchedReminders : res.briefing.openReminders,
          notes: cleanQuery !== '' ? res.matchedNotes : res.briefing.recentNotes,
          guests: cleanQuery !== '' ? res.matchedGuests : res.briefing.guests,
          suppliers: cleanQuery !== '' ? res.matchedSuppliers : res.briefing.suppliers,
        };
      },
    }),

    logShiftNote: tool({
      description:
        'Log a shift handoff note, vendor delivery issue, or equipment warning in Relate (./data/memory.rl), connecting (:Staff)-[:LOGGED]->(:Note)-[:ABOUT]->(:Topic), optional [:MENTIONS] to :Supplier/:Guest, and optional [:TRIGGERS] follow-up :Reminder.',
      inputSchema: z.object({
        text: z.string().min(1),
        topic: memoryTopicSchema.optional(),
        severity: z.enum(['info', 'warning', 'urgent']).optional(),
        supplierName: z.string().optional(),
        guestName: z.string().optional(),
        followUpReminderText: z.string().optional(),
        followUpDueText: z.string().optional(),
      }),
      execute: async ({
        text,
        topic = 'FrontOfHouse',
        severity = 'info',
        supplierName,
        guestName,
        followUpReminderText,
        followUpDueText,
      }) => {
        const callId = nextId('logShiftNote');
        if (relateMemory === undefined) {
          return { ok: false as const, message: 'Relate memory graph is unavailable.' };
        }
        const res = await relateMemory.executeCommand({
          kind: 'log_note',
          text,
          topic,
          severity,
          loggedBy: snap.ownerName,
          ...(supplierName !== undefined ? { supplierName } : {}),
          ...(guestName !== undefined ? { guestName } : {}),
          ...(followUpReminderText !== undefined ? { followUpReminderText } : {}),
          ...(followUpDueText !== undefined ? { followUpDueText } : {}),
        });
        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'logShiftNote',
            label: `Logged shift note in Relate (${topic})`,
            state: 'result',
            summary: res.summary,
          },
          badge(`Relate Note · ${topic}`, 'lime'),
        );
        return { ok: true as const, summary: res.summary, note: res.matchedNotes[0] };
      },
    }),

    manageMemoryReminders: tool({
      description:
        'Create a connected shift :Reminder or mark an open :Reminder completed in Relate (./data/memory.rl).',
      inputSchema: z.object({
        action: z.enum(['create', 'complete']),
        textOrQuery: z.string().min(1),
        topic: memoryTopicSchema.optional(),
        dueText: z.string().optional(),
        priority: z.enum(['high', 'medium', 'low']).optional(),
      }),
      execute: async ({
        action,
        textOrQuery,
        topic = 'FrontOfHouse',
        dueText,
        priority = 'medium',
      }) => {
        const callId = nextId('manageMemoryReminders');
        if (relateMemory === undefined) {
          return { ok: false as const, message: 'Relate memory graph is unavailable.' };
        }
        const res =
          action === 'create'
            ? await relateMemory.executeCommand({
                kind: 'create_reminder',
                text: textOrQuery,
                topic,
                ...(dueText !== undefined ? { dueText } : {}),
                priority,
                assignedTo: snap.ownerName,
                loggedBy: snap.ownerName,
              })
            : await relateMemory.executeCommand({
                kind: 'complete_reminder',
                query: textOrQuery,
              });

        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'manageMemoryReminders',
            label:
              action === 'create'
                ? `Created Relate reminder (${dueText ?? 'Next shift'})`
                : `Completed Relate reminder matching "${textOrQuery}"`,
            state: 'result',
            summary: res.summary,
          },
          badge(
            action === 'create' ? 'Relate · Reminder Added' : 'Relate · Reminder Done',
            res.ok ? 'lime' : 'amber',
          ),
        );
        return { ok: res.ok, summary: res.summary, openReminders: res.briefing.openReminders };
      },
    }),

    upsertGuestMemory: tool({
      description:
        'Save or update a regular or VIP guest profile (:Guest) in Relate (./data/memory.rl), capturing allergies, seating/drink preferences, VIP tier, and service recovery context across shifts.',
      inputSchema: z.object({
        name: z.string().min(1),
        allergies: z.string().optional(),
        preferences: z.string().optional(),
        vipTier: z.enum(['regular', 'vip', 'owner_circle']).optional(),
        recoveryContext: z.string().optional(),
      }),
      execute: async ({ name, allergies, preferences, vipTier, recoveryContext }) => {
        const callId = nextId('upsertGuestMemory');
        if (relateMemory === undefined) {
          return { ok: false as const, message: 'Relate memory graph is unavailable.' };
        }
        const res = await relateMemory.executeCommand({
          kind: 'upsert_guest',
          name,
          ...(allergies !== undefined ? { allergies } : {}),
          ...(preferences !== undefined ? { preferences } : {}),
          ...(vipTier !== undefined ? { vipTier } : {}),
          ...(recoveryContext !== undefined ? { recoveryContext } : {}),
        });
        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'upsertGuestMemory',
            label: `Updated Guest node "${name}" in Relate`,
            state: 'result',
            summary: res.summary,
          },
          badge(`Relate Guest · ${name}`, 'lime'),
        );
        return { ok: true as const, summary: res.summary, guest: res.matchedGuests[0] };
      },
    }),
  };
}
