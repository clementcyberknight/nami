import { formatBpsPercent, parsePercentToBps } from '@pos/shared/money';
import { formatMoney } from '@/lib/format';
import {
  dollarsToMinor,
  makeBadge,
  readBoolean,
  readNumber,
  readString,
  type AgentToolHandler,
} from '../toolTypes';

export const handlePosOpenShift: AgentToolHandler = (ctx, args) => {
  if (ctx.operations.activeShift !== null) {
    return {
      ok: false,
      message: `A shift is already open (float ${formatMoney(ctx.operations.activeShift.openingCashCents)}).`,
      payload: { ok: false },
    };
  }

  const floatDollars = readNumber(args, 'opening_cash_dollars') ?? 200;
  const floatCents = dollarsToMinor(floatDollars);
  const cashierRaw = readString(args, 'cashier_name')?.trim();
  const openedBy = cashierRaw !== undefined && cashierRaw !== '' ? cashierRaw : ctx.navigation.ownerName;
  ctx.operations.openShift(floatCents, openedBy);

  return {
    ok: true,
    message: `Opened a new POS shift for ${openedBy} with an opening cash drawer float of ${formatMoney(floatCents)}.`,
    payload: { ok: true, openedBy, openingCash: formatMoney(floatCents) },
    badge: makeBadge(`Shift opened · ${openedBy}`, 'lime'),
  };
};

export const handlePosCloseShift: AgentToolHandler = (ctx, args) => {
  if (ctx.operations.activeShift === null) {
    return {
      ok: false,
      message: 'There is no active shift to close.',
      payload: { ok: false },
    };
  }

  const summary = ctx.operations.shiftSummary;
  const confirmed = readBoolean(args, 'confirmed') === true;

  if (!confirmed) {
    return {
      ok: true,
      message: `Current shift has ${String(summary.orderCount)} orders, gross sales ${formatMoney(summary.grossCents)}, and expected drawer cash ${formatMoney(summary.expectedDrawerCents)}. Please confirm if you want me to close the shift now.`,
      payload: {
        ok: true,
        needsConfirmation: true,
        orderCount: summary.orderCount,
        grossSales: formatMoney(summary.grossCents),
        expectedDrawerCash: formatMoney(summary.expectedDrawerCents),
      },
    };
  }

  ctx.operations.closeShift();

  return {
    ok: true,
    message: `Closed the POS shift. Final tally: ${String(summary.orderCount)} orders, ${formatMoney(summary.grossCents)} gross sales, ${formatMoney(summary.expectedDrawerCents)} expected cash in drawer.`,
    payload: {
      ok: true,
      closed: true,
      orderCount: summary.orderCount,
      grossSales: formatMoney(summary.grossCents),
    },
    badge: makeBadge('Closed POS shift', 'amber'),
  };
};

export const handlePosSetTaxRate: AgentToolHandler = (ctx, args) => {
  const ratePercent = readNumber(args, 'rate_percent');

  if (ratePercent === undefined) {
    return {
      ok: false,
      message: 'Provide a tax percentage between 0 and 50.',
      payload: { ok: false },
    };
  }

  const bps = parsePercentToBps(String(ratePercent));

  if (bps === null) {
    return {
      ok: false,
      message: 'Tax rate must be between 0% and 50% with up to 2 decimal places.',
      payload: { ok: false },
    };
  }

  ctx.operations.setTaxRateBps(bps);
  const formatted = formatBpsPercent(bps);

  return {
    ok: true,
    message: `Updated POS sales tax rate to ${formatted}.`,
    payload: { ok: true, taxRate: formatted },
    badge: makeBadge(`Tax set to ${formatted}`, 'blue'),
  };
};
