import { formatBpsPercent } from '@pos/shared/money';
import type { SplitPaymentBreakdown } from '@/features/pos/types';
import { formatMoney } from '@/lib/format';
import {
  formatCandidateList,
  matchInventoryProducts,
  toProductCandidate,
} from '../candidates';
import {
  makeBadge,
  readBoolean,
  readNumber,
  readString,
  type AgentToolHandler,
} from '../toolTypes';

export function describeSplitBreakdown(breakdown: SplitPaymentBreakdown): string {
  const parts: string[] = [];

  if (breakdown.cash > 0) parts.push(`${formatMoney(breakdown.cash)} cash`);

  if (breakdown.transfer > 0) parts.push(`${formatMoney(breakdown.transfer)} transfer`);

  if (breakdown.card > 0) parts.push(`${formatMoney(breakdown.card)} card`);

  if (breakdown.store_credit > 0) parts.push(`${formatMoney(breakdown.store_credit)} store credit`);

  return parts.join(' + ');
}

export const handleSearchProducts: AgentToolHandler = (ctx, args) => {
  const query = readString(args, 'query') ?? '';

  if (!query) {
    return {
      ok: false,
      message: 'Tell me the product name or category you want to search for.',
      payload: { ok: false },
    };
  }

  if (readBoolean(args, 'filter_pos_screen') === true) {
    ctx.navigation.setPosSearchQuery(query);
  }

  const { matches } = matchInventoryProducts(ctx.inventory.items, query);

  if (matches.length === 0) {
    return {
      ok: false,
      message: `No products matched "${query}".`,
      payload: { ok: false, matches: [] },
    };
  }

  const candidates = matches.slice(0, 5).map(toProductCandidate);
  ctx.setPendingCandidates(candidates);
  const formatted = formatCandidateList(candidates);

  return {
    ok: true,
    message:
      candidates.length === 1
        ? `Found ${formatted}.`
        : `Found ${String(matches.length)} matching products: ${formatted}.`,
    payload: { ok: true, candidates: candidates.map((c) => ({ ...c })) },
    candidates,
    badge: makeBadge(`Searched "${query}"`, 'neutral'),
  };
};

export const handlePosAddItem: AgentToolHandler = (ctx, args) => {
  const candidateNumber = readNumber(args, 'candidate_number');
  const query = readString(args, 'query') ?? '';
  const rawQty = readNumber(args, 'quantity');
  const quantity = rawQty !== undefined && rawQty >= 1 ? Math.trunc(rawQty) : 1;

  let chosen =
    candidateNumber !== undefined && candidateNumber >= 1
      ? ctx.inventory.items.find(
          (item) => item.id === ctx.pendingCandidates[candidateNumber - 1]?.id,
        ) ?? null
      : null;

  if (chosen === null) {
    if (!query) {
      return {
        ok: false,
        message: 'Which product should I add to the POS order?',
        payload: { ok: false },
      };
    }

    const { exact, matches } = matchInventoryProducts(ctx.inventory.items, query);

    if (matches.length === 0) {
      return {
        ok: false,
        message: `I couldn't find "${query}" in Inventory.`,
        payload: { ok: false },
      };
    }

    if (exact === null && matches.length > 1) {
      const candidates = matches.slice(0, 5).map(toProductCandidate);
      ctx.setPendingCandidates(candidates);

      return {
        ok: false,
        message: `I found ${String(matches.length)} matches for "${query}": ${formatCandidateList(candidates)}. Reply with 1, 2, or 3.`,
        payload: { ok: false, candidates: candidates.map((c) => ({ ...c })) },
        candidates,
      };
    }

    chosen = exact ?? matches[0] ?? null;
  }

  if (chosen === null) {
    return { ok: false, message: 'Product could not be resolved.', payload: { ok: false } };
  }

  if (chosen.quantity <= 0) {
    return {
      ok: false,
      message: `${chosen.name} is currently out of stock.`,
      payload: { ok: false, stock: 0 },
    };
  }

  const existingInCart =
    ctx.posCart.lines.find((line) => line.itemId === chosen.id)?.quantity ?? 0;

  const availableToAdd = chosen.quantity - existingInCart;

  if (availableToAdd <= 0) {
    return {
      ok: false,
      message: `All ${String(chosen.quantity)} ${chosen.unit} of ${chosen.name} are already in the cart.`,
      payload: { ok: false, stock: chosen.quantity },
    };
  }

  const actualAdded = Math.min(quantity, availableToAdd);
  ctx.posCart.addQuantity(chosen, actualAdded);
  ctx.setPendingCandidates([]);

  const cappedNote =
    actualAdded < quantity ? ` (capped at ${String(chosen.quantity)} ${chosen.unit} in stock)` : '';

  return {
    ok: true,
    message: `Added ${String(actualAdded)} × ${chosen.name} (${formatMoney(chosen.priceCents)} each)${cappedNote} to the POS order.`,
    payload: {
      ok: true,
      added: {
        id: chosen.id,
        name: chosen.name,
        quantity: actualAdded,
        unitPrice: formatMoney(chosen.priceCents),
      },
    },
    badge: makeBadge(`+${String(actualAdded)} ${chosen.name}`, 'lime'),
  };
};

export const handlePosSetQuantity: AgentToolHandler = (ctx, args) => {
  const query = readString(args, 'query') ?? '';
  const rawQty = readNumber(args, 'quantity');

  if (!query || rawQty === undefined || rawQty < 0) {
    return {
      ok: false,
      message: 'Specify both the product name and the new quantity.',
      payload: { ok: false },
    };
  }

  const quantity = Math.trunc(rawQty);
  const { exact, matches } = matchInventoryProducts(ctx.inventory.items, query);
  const target = exact ?? matches[0] ?? null;

  if (target === null) {
    return {
      ok: false,
      message: `Could not find "${query}" in the catalog.`,
      payload: { ok: false },
    };
  }

  if (quantity === 0) {
    ctx.posCart.removeLine(target.id);

    return {
      ok: true,
      message: `Removed ${target.name} from the POS order.`,
      payload: { ok: true, removed: target.name },
      badge: makeBadge(`Removed ${target.name}`, 'amber'),
    };
  }

  if (target.quantity <= 0) {
    return { ok: false, message: `${target.name} is out of stock.`, payload: { ok: false } };
  }

  const capped = Math.min(target.quantity, quantity);
  ctx.posCart.setItemQuantity(target, capped);

  return {
    ok: true,
    message: `Set ${target.name} quantity to ${String(capped)}.`,
    payload: { ok: true, product: target.name, quantity: capped },
    badge: makeBadge(`${target.name} × ${String(capped)}`, 'lime'),
  };
};

export const handlePosRemoveItem: AgentToolHandler = (ctx, args) => {
  const query = readString(args, 'query') ?? '';
  const needle = query.toLowerCase();
  const cartMatch = ctx.posCart.lines.find((line) => line.name.toLowerCase().includes(needle));

  if (cartMatch === undefined) {
    return {
      ok: false,
      message: `"${query}" is not currently in the POS cart.`,
      payload: { ok: false },
    };
  }

  ctx.posCart.removeLine(cartMatch.itemId);

  return {
    ok: true,
    message: `Removed ${cartMatch.name} from the POS cart.`,
    payload: { ok: true, removed: cartMatch.name },
    badge: makeBadge(`Removed ${cartMatch.name}`, 'amber'),
  };
};

export const handlePosClearCart: AgentToolHandler = (ctx) => {
  if (ctx.posCart.lines.length === 0) {
    return {
      ok: true,
      message: 'The POS cart is already empty.',
      payload: { ok: true, cleared: false },
    };
  }

  ctx.posCart.clearCart();
  ctx.setPendingCandidates([]);

  return {
    ok: true,
    message: 'Cleared all items from the POS cart.',
    payload: { ok: true, cleared: true },
    badge: makeBadge('Cleared POS cart', 'amber'),
  };
};

export const handlePosGetCart: AgentToolHandler = (ctx) => {
  const { lines, totals, payment, splitBreakdown } = ctx.posCart;
  const taxLabel = formatBpsPercent(ctx.operations.taxRateBps);
  const shiftStatus = ctx.operations.activeShift !== null ? 'open' : 'closed';

  if (lines.length === 0) {
    return {
      ok: true,
      message: `The POS cart is empty. Shift is ${shiftStatus}; tax rate is ${taxLabel}.`,
      payload: { ok: true, lines: [], total: '$0.00', shiftStatus, taxRate: taxLabel },
    };
  }

  const lineSummary = lines
    .map((line) => `${String(line.quantity)} × ${line.name} (${formatMoney(line.unitPriceCents * line.quantity)})`)
    .join(', ');

  const paymentDesc =
    payment === 'split' && splitBreakdown !== null
      ? `split (${describeSplitBreakdown(splitBreakdown)})`
      : payment.replace('_', ' ');

  const customerSummary =
    ctx.posCart.selectedCustomer !== null
      ? ` Customer: ${ctx.posCart.selectedCustomer.name}.`
      : '';

  return {
    ok: true,
    message: `Cart (${String(totals.itemCount)} items): ${lineSummary}. Subtotal ${formatMoney(totals.subtotalCents)}, tax (${taxLabel}) ${formatMoney(totals.taxCents)}, total ${formatMoney(totals.totalCents)}. Payment: ${paymentDesc}.${customerSummary} Shift is ${shiftStatus}.`,
    payload: {
      ok: true,
      itemCount: totals.itemCount,
      subtotal: formatMoney(totals.subtotalCents),
      tax: formatMoney(totals.taxCents),
      total: formatMoney(totals.totalCents),
      payment: paymentDesc,
      customer: ctx.posCart.selectedCustomer?.name ?? 'Walk-in',
      shiftStatus,
    },
  };
};

export const handlePosSetCustomer: AgentToolHandler = (ctx, args) => {
  const clear = readBoolean(args, 'clear') === true;
  const rawName = (readString(args, 'customer_name') ?? '').trim();

  if (clear || rawName === '' || /^walk[-\s]?in(?:\s+customer)?$/i.test(rawName)) {
    ctx.posCart.selectCustomer(null);

    return {
      ok: true,
      message: 'Unlinked the customer; the POS order is now set to Walk-in.',
      payload: { ok: true, customer: null },
      badge: makeBadge('Walk-in sale', 'neutral'),
    };
  }

  const guests = ctx.memoryBriefing?.guests ?? [];
  const lower = rawName.toLowerCase();

  const matched =
    guests.find((guest) => guest.name.toLowerCase() === lower) ??
    guests.find((guest) => guest.name.toLowerCase().includes(lower));

  const linked =
    matched !== undefined
      ? {
          key: matched.key,
          name: matched.name,
          vipTier: matched.vipTier,
          allergies: matched.allergies,
          preferences: matched.preferences,
          recoveryContext: matched.recoveryContext,
        }
      : {
          key: lower.replace(/[^a-z0-9]+/g, '-'),
          name: rawName,
          vipTier: 'regular' as const,
          allergies: '',
          preferences: '',
          recoveryContext: '',
        };

  ctx.posCart.selectCustomer(linked);

  const notes: string[] = [];

  if (linked.allergies !== '' && linked.allergies.toLowerCase() !== 'none noted') {
    notes.push(`Allergy alert: ${linked.allergies}`);
  }

  if (linked.recoveryContext !== '') {
    notes.push(`Note: ${linked.recoveryContext}`);
  }

  const extra = notes.length > 0 ? ` ${notes.join('. ')}.` : '';

  return {
    ok: true,
    message: `Linked this POS sale to ${linked.name}.${extra}`,
    payload: {
      ok: true,
      customer: linked.name,
      vipTier: linked.vipTier,
      allergies: linked.allergies,
      recoveryContext: linked.recoveryContext,
    },
    badge: makeBadge(`Customer · ${linked.name}`, 'lime'),
  };
};
