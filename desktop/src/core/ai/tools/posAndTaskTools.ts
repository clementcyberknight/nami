import { tool } from 'ai';
import { z } from 'zod';
import { formatBpsPercent, parsePercentToBps, subtractMinor, sumMinor } from '@pos/shared/money';
import { badge, dollarsToCents, findProduct, usd, type CoreToolContext } from './shared';

export function createPosAndTaskTools(ctx: CoreToolContext) {
  const { snap, hooks, relateMemory, nextId, recalcCart } = ctx;

  return {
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

    posSetCustomer: tool({
      description:
        'Link the current POS order/sale to a customer by name (or pass null / "walk-in" to unlink back to a walk-in sale). Checks Relate memory for existing customer allergies, preferences, or store credit notes, and saves new customers into Relate.',
      inputSchema: z.object({
        customerName: z
          .string()
          .nullable()
          .describe('Customer name to link to this sale, or null / "walk-in" to unlink.'),
        preferences: z.string().optional().describe('Optional note or preference when creating a new customer.'),
      }),
      execute: async ({ customerName, preferences }) => {
        const callId = nextId('posSetCustomer');
        const trimmed = customerName?.trim() ?? '';

        if (trimmed === '' || /^walk[-\s]?in(?:\s+customer)?$/i.test(trimmed)) {
          snap.posCustomerName = null;
          hooks.onUiAction({ kind: 'pos_set_customer', customerName: null });
          hooks.onStep(
            {
              toolCallId: callId,
              toolName: 'posSetCustomer',
              label: 'Unlinked customer from POS order',
              state: 'result',
              summary: 'Order is now set to Walk-in customer',
            },
            badge('Walk-in sale', 'neutral'),
          );

          return { ok: true, customerName: null, message: 'Sale set to Walk-in customer.' };
        }

        let matched = relateMemory
          ?.getBriefing()
          .guests.find((guest) => guest.name.toLowerCase() === trimmed.toLowerCase());

        if (matched === undefined && relateMemory !== undefined) {
          matched = relateMemory
            .getBriefing()
            .guests.find((guest) => guest.name.toLowerCase().includes(trimmed.toLowerCase()));
        }

        if (matched === undefined && relateMemory !== undefined) {
          const upsertCommand =
            preferences !== undefined && preferences.trim() !== ''
              ? {
                  kind: 'upsert_guest' as const,
                  name: trimmed,
                  vipTier: 'regular' as const,
                  preferences: preferences.trim(),
                }
              : {
                  kind: 'upsert_guest' as const,
                  name: trimmed,
                  vipTier: 'regular' as const,
                };

          const createdRes = await relateMemory.executeCommand(upsertCommand);
          matched = createdRes.matchedGuests[0];
        }

        const resolvedName = matched?.name ?? trimmed;

        const resolvedKey =
          matched?.key ?? resolvedName.toLowerCase().replace(/[^a-z0-9]+/g, '-');

        snap.posCustomerName = resolvedName;

        hooks.onUiAction({
          kind: 'pos_set_customer',
          customerName: resolvedName,
          customerKey: resolvedKey,
          vipTier: matched?.vipTier ?? 'regular',
          allergies: matched?.allergies ?? '',
          preferences: matched?.preferences ?? preferences?.trim() ?? '',
          recoveryContext: matched?.recoveryContext ?? '',
        });

        const alertNotes: string[] = [];

        if (
          matched !== undefined &&
          matched.allergies !== '' &&
          matched.allergies.toLowerCase() !== 'none noted'
        ) {
          alertNotes.push(`Allergy: ${matched.allergies}`);
        }

        if (matched !== undefined && matched.recoveryContext !== '') {
          alertNotes.push(`Note: ${matched.recoveryContext}`);
        }

        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'posSetCustomer',
            label: `Linked POS order to ${resolvedName}`,
            state: 'result',
            summary:
              alertNotes.length > 0
                ? alertNotes.join(' · ')
                : `Linked sale to customer ${resolvedName}`,
          },
          badge(`Customer · ${resolvedName}`, 'lime'),
        );

        return {
          ok: true,
          customerName: resolvedName,
          vipTier: matched?.vipTier ?? 'regular',
          allergies: matched?.allergies ?? '',
          preferences: matched?.preferences ?? '',
          recoveryContext: matched?.recoveryContext ?? '',
        };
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
  };
}
