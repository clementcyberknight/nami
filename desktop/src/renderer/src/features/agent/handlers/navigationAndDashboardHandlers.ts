import { buildLiveDashboardData } from '@/features/dashboard/buildLiveDashboard';
import { isAppPage, type AppPage } from '@/features/shell/NavigationContext';
import { describeDelta, formatCount, formatMoney, formatMoneyWhole } from '@/lib/format';
import { TIMEFRAME_LABELS, type Timeframe } from '@/lib/timeframe';
import {
  isTimeframe,
  makeBadge,
  readBoolean,
  readString,
  type AgentToolHandler,
} from '../toolTypes';

const PAGE_LABELS: Readonly<Record<AppPage, string>> = {
  chat: 'Chat',
  dashboard: 'Dashboard',
  inventory: 'Inventory',
  pos: 'POS',
  sales: 'Sales',
  tasks: 'Tasks',
};

export const handleNavigateToPage: AgentToolHandler = (ctx, args) => {
  const pageRaw = readString(args, 'page')?.toLowerCase() ?? '';
  const openSettings = readBoolean(args, 'open_settings') ?? false;

  if (openSettings) {
    ctx.navigation.setSettingsOpen(true);
  }

  if (!isAppPage(pageRaw)) {
    if (openSettings) {
      return {
        ok: true,
        message: 'Opened Maya Settings.',
        payload: { ok: true, settingsOpen: true },
        badge: makeBadge('Opened Settings', 'blue'),
      };
    }

    return {
      ok: false,
      message: 'Unknown page. Available screens are Chat, Dashboard, Inventory, POS, Sales, and Tasks.',
      payload: { ok: false },
    };
  }

  ctx.navigation.setActivePage(pageRaw);
  const label = PAGE_LABELS[pageRaw];

  return {
    ok: true,
    message: openSettings ? `Switched to ${label} and opened Settings.` : `Switched to ${label}.`,
    payload: { ok: true, page: pageRaw, settingsOpen: openSettings },
    badge: makeBadge(`Opened ${label}`, 'blue'),
  };
};

export const handleGetDashboardSummary: AgentToolHandler = (ctx, args, now) => {
  const tfArg = readString(args, 'timeframe');
  const timeframe: Timeframe = isTimeframe(tfArg) ? tfArg : ctx.navigation.dashboardTimeframe;

  if (isTimeframe(tfArg)) {
    ctx.navigation.setDashboardTimeframe(tfArg);
  }

  if (readBoolean(args, 'navigate') === true) {
    ctx.navigation.setActivePage('dashboard');
  }

  const data = buildLiveDashboardData({
    timeframe,
    now,
    recordedSales: ctx.operations.recordedSales,
    refundedSaleIds: ctx.operations.refundedSaleIds,
    inventoryItems: ctx.inventory.items,
    includeSampleBaseline: ctx.navigation.isDemoSeeded,
  });

  const { current, previous } = data.metrics;
  const avgCents = current.orders === 0 ? 0 : Math.round(current.revenueCents / current.orders);
  const revDelta = describeDelta(current.revenueCents, previous.revenueCents).label;
  const ordersDelta = describeDelta(current.orders, previous.orders).label;
  const topCategory = [...data.categories].sort((a, b) => b.currentCents - a.currentCents)[0];
  const topProd = data.topProducts[0];
  const urgentExpiring = data.expiring.filter((item) => item.daysLeft <= 2);

  const categoryBreakdown = data.categories
    .map((cat) => `${cat.category}: ${formatMoneyWhole(cat.currentCents)}`)
    .join(', ');

  const topProductsSummary = data.topProducts
    .slice(0, 3)
    .map((prod) => `${prod.name} (${String(prod.unitsSold)} sold, ${formatMoneyWhole(prod.revenueCents)})`)
    .join('; ');

  const expiringSummary =
    urgentExpiring.length > 0
      ? urgentExpiring
          .map((exp) =>
            exp.daysLeft === 0
              ? `${exp.name} (${exp.quantity}, expires today)`
              : `${exp.name} (${exp.quantity}, ${String(exp.daysLeft)}d left)`,
          )
          .join(', ')
      : 'No items expiring within 48 hours';

  const periodLabel = TIMEFRAME_LABELS[timeframe];

  const summaryMessage =
    `${periodLabel} Dashboard: Revenue is ${formatMoneyWhole(current.revenueCents)} (${revDelta} vs prior period) across ${formatCount(current.orders)} orders (${ordersDelta}), averaging ${formatMoney(avgCents)} per order with ${formatCount(current.itemsSold)} items sold. ` +
    (topCategory !== undefined
      ? `Top category is ${topCategory.category} at ${formatMoneyWhole(topCategory.currentCents)}. `
      : '') +
    (topProd !== undefined
      ? `Best-seller is ${topProd.name} (${String(topProd.unitsSold)} units). `
      : '') +
    `Expiring watch: ${expiringSummary}.`;

  return {
    ok: true,
    message: summaryMessage,
    payload: {
      ok: true,
      timeframe,
      periodLabel,
      revenue: formatMoneyWhole(current.revenueCents),
      revenueDelta: revDelta,
      orders: current.orders,
      ordersDelta,
      averageOrder: formatMoney(avgCents),
      itemsSold: current.itemsSold,
      categoryBreakdown,
      topProducts: topProductsSummary,
      expiringWatch: expiringSummary,
    },
    badge: makeBadge(`Dashboard · ${periodLabel}`, 'neutral'),
  };
};
