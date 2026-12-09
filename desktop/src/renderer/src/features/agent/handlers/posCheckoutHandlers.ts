import { subtractMinor, sumMinor } from '@pos/shared/money';
import { isSinglePaymentMethod } from '@/features/pos/domain';
import type { SinglePaymentMethod } from '@/features/pos/types';
import { formatMoney } from '@/lib/format';
import {
  dollarsToMinor,
  makeBadge,
  readBoolean,
  readNumber,
  readString,
  type AgentToolHandler,
} from '../toolTypes';
import { describeSplitBreakdown } from './posCartHandlers';

export const handlePosSetPaymentMethod: AgentToolHandler = (ctx, args) => {
  const methodRaw = readString(args, 'method')?.toLowerCase() ?? '';
  const normalized = methodRaw === 'credit' ? 'store_credit' : methodRaw;

  if (!isSinglePaymentMethod(normalized)) {
    return {
      ok: false,
      message: 'Payment method must be cash, transfer, card, or store_credit.',
      payload: { ok: false },
    };
  }

  ctx.posCart.selectSinglePayment(normalized);
  const pretty = normalized === 'store_credit' ? 'Store Credit' : normalized.toUpperCase();

  return {
    ok: true,
    message: `Payment method set to ${normalized.replace('_', ' ')}. Total due is ${formatMoney(ctx.posCart.totals.totalCents)}.`,
    payload: { ok: true, payment: normalized, total: formatMoney(ctx.posCart.totals.totalCents) },
    badge: makeBadge(`Payment · ${pretty}`, 'blue'),
  };
};

export const handlePosOpenSplitPayment: AgentToolHandler = (ctx) => {
  ctx.navigation.setActivePage('pos');
  ctx.posCart.setSplitModalOpen(true);

  return {
    ok: true,
    message: `Opened the Split Payment modal on POS. Order total to allocate is ${formatMoney(ctx.posCart.totals.totalCents)}.`,
    payload: { ok: true, total: formatMoney(ctx.posCart.totals.totalCents) },
    badge: makeBadge('Opened Split Payment', 'blue'),
  };
};

export const handlePosSetSplitPayment: AgentToolHandler = (ctx, args) => {
  const totalCents = ctx.posCart.totals.totalCents;

  if (totalCents <= 0) {
    return {
      ok: false,
      message: 'Add items to the POS cart before configuring a split payment.',
      payload: { ok: false },
    };
  }

  const breakdown: Record<SinglePaymentMethod, number> = {
    cash: dollarsToMinor(readNumber(args, 'cash_dollars')),
    transfer: dollarsToMinor(readNumber(args, 'transfer_dollars')),
    card: dollarsToMinor(readNumber(args, 'card_dollars')),
    store_credit: dollarsToMinor(readNumber(args, 'store_credit_dollars')),
  };

  const remainingToRaw = readString(args, 'remaining_to')?.toLowerCase();

  if (remainingToRaw !== undefined && isSinglePaymentMethod(remainingToRaw)) {
    const allocatedSoFar = sumMinor([
      breakdown.cash,
      breakdown.transfer,
      breakdown.card,
      breakdown.store_credit,
    ]);

    const remainder = subtractMinor(totalCents, allocatedSoFar);

    if (remainder < 0) {
      return {
        ok: false,
        message: `Allocated ${formatMoney(allocatedSoFar)}, which exceeds the ${formatMoney(totalCents)} order total.`,
        payload: { ok: false },
      };
    }

    breakdown[remainingToRaw] = sumMinor([breakdown[remainingToRaw], remainder]);
  }

  const values = [breakdown.cash, breakdown.transfer, breakdown.card, breakdown.store_credit];
  const activeCount = values.filter((v) => v > 0).length;
  const sumCents = sumMinor(values);

  if (activeCount < 2) {
    return {
      ok: false,
      message: 'Split payment requires amounts across at least two payment channels.',
      payload: { ok: false },
    };
  }

  if (sumCents !== totalCents) {
    const diff = subtractMinor(totalCents, sumCents);

    const hint =
      diff > 0
        ? `${formatMoney(diff)} is still unallocated.`
        : `Split exceeds the total by ${formatMoney(Math.abs(diff))}.`;

    return {
      ok: false,
      message: `Split amounts (${formatMoney(sumCents)}) must equal the order total (${formatMoney(totalCents)}). ${hint}`,
      payload: { ok: false, allocated: formatMoney(sumCents), total: formatMoney(totalCents) },
    };
  }

  ctx.posCart.confirmSplit(breakdown);
  ctx.posCart.setSplitModalOpen(false);
  const summary = describeSplitBreakdown(breakdown);

  return {
    ok: true,
    message: `Configured split payment: ${summary} (total ${formatMoney(totalCents)}).`,
    payload: { ok: true, split: summary, total: formatMoney(totalCents) },
    badge: makeBadge(`Split · ${summary}`, 'lime'),
  };
};

export const handlePosCompleteSale: AgentToolHandler = (ctx, args) => {
  if (ctx.posCart.lines.length === 0) {
    return {
      ok: false,
      message: 'The POS cart is empty. Add at least one product before completing a sale.',
      payload: { ok: false, checkout: 'blocked' },
    };
  }

  if (ctx.operations.activeShift === null) {
    return {
      ok: false,
      message: 'No shift is currently open. Open a shift before taking payment.',
      payload: { ok: false, checkout: 'blocked' },
    };
  }

  const confirmed = readBoolean(args, 'confirmed') === true || ctx.posCart.checkoutConfirmed;

  if (!confirmed) {
    ctx.posCart.setCheckoutConfirmed(true);
    const { totals, payment } = ctx.posCart;

    return {
      ok: true,
      message: `Ready to charge ${formatMoney(totals.totalCents)} (${String(totals.itemCount)} items) via ${payment.replace('_', ' ')}. Is that all—should I complete the sale now?`,
      payload: {
        ok: true,
        checkout: 'ask_confirmation',
        total: formatMoney(totals.totalCents),
        payment,
      },
    };
  }

  const result = ctx.posCart.chargeOrder();

  if (!result.ok) {
    return { ok: false, message: result.reason, payload: { ok: false, checkout: 'blocked' } };
  }

  return {
    ok: true,
    message: `Sale ${result.sale.orderNumber} completed for ${formatMoney(result.sale.totalCents)} via ${result.sale.payment.replace('_', ' ')}. Inventory stock has been updated.`,
    payload: {
      ok: true,
      checkout: 'complete',
      orderNumber: result.sale.orderNumber,
      total: formatMoney(result.sale.totalCents),
      payment: result.sale.payment,
    },
    badge: makeBadge(`Charged ${result.sale.orderNumber} · ${formatMoney(result.sale.totalCents)}`, 'lime'),
  };
};

export const handlePosPrintReceipt: AgentToolHandler = (ctx) => {
  const receipt = ctx.posCart.lastReceipt;

  if (receipt === null) {
    return {
      ok: false,
      message: 'There is no completed sale receipt available to print yet.',
      payload: { ok: false },
    };
  }

  ctx.navigation.setActivePage('pos');
  ctx.posCart.setReceiptModalOpen(true);
  void ctx.posCart.printLastReceipt();

  return {
    ok: true,
    message: `Sending thermal receipt ${receipt.orderNumber} (${formatMoney(receipt.totalCents)}) to printer.`,
    payload: {
      ok: true,
      orderNumber: receipt.orderNumber,
      total: formatMoney(receipt.totalCents),
    },
    badge: makeBadge(`Printed ${receipt.orderNumber}`, 'blue'),
  };
};

export const handlePosStartNewSale: AgentToolHandler = (ctx) => {
  ctx.navigation.setActivePage('pos');
  ctx.posCart.startNewSale();

  return {
    ok: true,
    message: 'POS terminal cleared and ready for the next sale.',
    payload: { ok: true },
    badge: makeBadge('Ready for Next Sale', 'lime'),
  };
};

export const handlePosDismissReceipt: AgentToolHandler = (ctx) => {
  ctx.posCart.dismissReceipt();

  return {
    ok: true,
    message: 'Receipt cleared. Ready for the next order.',
    payload: { ok: true },
  };
};
