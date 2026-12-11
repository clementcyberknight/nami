import { tool } from 'ai';
import { z } from 'zod';
import type { AgentUiAction, SnapshotInventoryItem } from '@pos/shared/aiAgent';
import { minorToDecimalString } from '@pos/shared/money';
import { badge, dollarsToCents, findProduct, usd, type CoreToolContext } from './shared';

export function createInventoryTools(ctx: CoreToolContext) {
  const { snap, hooks, nextId, recalcCart } = ctx;

  return {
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
        'Restock an existing Inventory product by ADDING newly arrived units to its current stock (use setInventoryStockCount instead when the user recounts the shelf and gives an exact total count).',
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

        snap.inventory = snap.inventory.map((item) => {
          if (item.id !== target.id) return item;
          const updatedItem: SnapshotInventoryItem = { ...item, quantity: nextQty };

          if (validExpiry !== undefined) updatedItem.expiresOn = validExpiry;

          return updatedItem;
        });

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

        const restockAction: Extract<AgentUiAction, { kind: 'inventory_restock_product' }> = {
          kind: 'inventory_restock_product',
          itemId: target.id,
          quantity,
        };

        if (validExpiry !== undefined) restockAction.expiresOn = validExpiry;

        if (cleanNote !== '') restockAction.note = cleanNote;
        hooks.onUiAction(restockAction);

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

    setInventoryStockCount: tool({
      description:
        'Set the exact on-hand stock count of an Inventory product after a physical shelf recount or stock audit (e.g. "we recounted and have 12 left", "update milk stock to 25", or "set eggs to 0"). Records a recount entry in Product History.',
      inputSchema: z.object({
        productQuery: z.string().min(1),
        quantity: z.number().int().min(0),
        expiresOn: z.string().optional(),
        note: z.string().optional(),
      }),
      execute: ({ productQuery, quantity, expiresOn, note }) => {
        const callId = nextId('setInventoryStockCount');
        const found = findProduct(snap.inventory, productQuery);
        const target = found.exact ?? found.matches[0];

        if (target === undefined) {
          hooks.onStep({
            toolCallId: callId,
            toolName: 'setInventoryStockCount',
            label: `Product "${productQuery}" not found`,
            state: 'result',
            summary: 'No matching Inventory product to update stock count',
          });

          return { ok: false as const, message: `No Inventory product matched "${productQuery}".` };
        }

        const prevQty = target.quantity;
        const nextQty = Math.max(0, Math.trunc(quantity));
        const delta = nextQty - prevQty;

        const validExpiry =
          expiresOn !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(expiresOn)
            ? expiresOn
            : undefined;

        const cleanNote = note?.trim() ?? '';

        target.quantity = nextQty;

        if (validExpiry !== undefined) {
          target.expiresOn = validExpiry;
        }

        snap.inventoryHistory.unshift({
          id: `hist-${crypto.randomUUID()}`,
          itemId: target.id,
          kind: 'recount',
          quantityDelta: delta,
          previousQuantity: prevQty,
          resultingQuantity: nextQty,
          note: cleanNote !== '' ? cleanNote : 'Physical stock recount',
          createdAt: new Date().toISOString(),
          resettable: false,
        });

        const setStockAction: Extract<AgentUiAction, { kind: 'inventory_set_stock' }> = {
          kind: 'inventory_set_stock',
          itemId: target.id,
          quantity: nextQty,
        };

        if (validExpiry !== undefined) setStockAction.expiresOn = validExpiry;

        if (cleanNote !== '') setStockAction.note = cleanNote;
        hooks.onUiAction(setStockAction);

        const deltaLabel = delta >= 0 ? `+${String(delta)}` : String(delta);

        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'setInventoryStockCount',
            label: `Recounted ${target.name} to ${String(nextQty)} ${target.unit}`,
            state: 'result',
            summary: `Stock updated from ${String(prevQty)} → ${String(nextQty)} ${target.unit} (${deltaLabel})`,
          },
          badge(`${target.name} · ${String(nextQty)} ${target.unit}`, 'blue'),
        );

        return {
          ok: true as const,
          product: target.name,
          previousQuantity: prevQty,
          resultingQuantity: nextQty,
          delta,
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

        hooks.onUiAction({ kind: 'inventory_reset_restock', itemId: target.id });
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

        hooks.onUiAction({ kind: 'inventory_delete_product', itemId: target.id });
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
  };
}
