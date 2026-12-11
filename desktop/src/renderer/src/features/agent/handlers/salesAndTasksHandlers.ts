import { getSampleSales } from '@/features/sales/sampleData';
import type { Sale } from '@/features/sales/types';
import { isSalesPaymentFilter } from '@/features/shell/NavigationContext';
import type { TaskPriority, TaskStatus } from '@/features/tasks/types';
import { formatMoney, formatMoneyWhole } from '@/lib/format';
import { TIMEFRAME_LABELS, type Timeframe } from '@/lib/timeframe';
import {
  isTaskPriority,
  isTaskStatus,
  isTimeframe,
  makeBadge,
  readBoolean,
  readString,
  type AgentAppController,
  type AgentToolHandler,
} from '../toolTypes';

const TASK_COLUMN_LABELS: Readonly<Record<TaskStatus, string>> = {
  backlog: 'Backlog',
  todo: 'To Do',
  in_progress: 'In Progress',
  for_review: 'For Review',
};

function mergedSalesForTimeframe(
  ctx: AgentAppController,
  timeframe: Timeframe,
  now: Date,
): readonly Sale[] {
  const sample = ctx.navigation.isDemoSeeded ? getSampleSales(timeframe, now) : [];
  const combined = [...ctx.operations.recordedSales, ...sample];

  return combined.map((sale) =>
    ctx.operations.refundedSaleIds.has(sale.id) ? { ...sale, status: 'refunded' } : sale,
  );
}

export const handleSalesQueryRecords: AgentToolHandler = (ctx, args, now) => {
  const tfArg = readString(args, 'timeframe');
  const timeframe: Timeframe = isTimeframe(tfArg) ? tfArg : ctx.navigation.salesTimeframe;

  if (isTimeframe(tfArg)) {
    ctx.navigation.setSalesTimeframe(tfArg);
  }

  const paymentArg = readString(args, 'payment_filter')?.toLowerCase();

  if (paymentArg !== undefined && isSalesPaymentFilter(paymentArg)) {
    ctx.navigation.setSalesPaymentFilter(paymentArg);
  }

  const orderQueryRaw = readString(args, 'order_query');

  if (orderQueryRaw !== undefined) {
    ctx.navigation.setSalesSearchQuery(orderQueryRaw);
  }

  if (readBoolean(args, 'navigate') === true) {
    ctx.navigation.setActivePage('sales');
  }

  const allSales = mergedSalesForTimeframe(ctx, timeframe, now);
  const needle = (orderQueryRaw ?? '').toLowerCase().replace('#', '').trim();

  const paymentFilter =
    paymentArg !== undefined && isSalesPaymentFilter(paymentArg)
      ? paymentArg
      : ctx.navigation.salesPaymentFilter;

  const filtered = allSales.filter(
    (sale) =>
      (paymentFilter === 'all' || sale.payment === paymentFilter) &&
      (needle === '' || sale.orderNumber.toLowerCase().includes(needle)),
  );

  const paid = filtered.filter((sale) => sale.status === 'paid');
  const refunded = filtered.length - paid.length;
  const revenueCents = paid.reduce((sum, sale) => sum + sale.totalCents, 0);

  const recentText = filtered
    .slice(0, 4)
    .map(
      (sale) =>
        `${sale.orderNumber} (${formatMoney(sale.totalCents)}, ${String(sale.itemCount)} items, ${sale.payment.replace('_', ' ')}, ${sale.status})`,
    )
    .join('; ');

  const periodLabel = TIMEFRAME_LABELS[timeframe];

  return {
    ok: true,
    message:
      filtered.length === 0
        ? `No sales transactions matched in ${periodLabel}.`
        : `${periodLabel} Sales: ${String(paid.length)} paid orders totaling ${formatMoneyWhole(revenueCents)} (${String(refunded)} refunded). Top matching records: ${recentText}.`,
    payload: {
      ok: true,
      timeframe,
      paidOrders: paid.length,
      refundedOrders: refunded,
      revenue: formatMoneyWhole(revenueCents),
      records: filtered.slice(0, 6).map((sale) => ({
        orderNumber: sale.orderNumber,
        total: formatMoney(sale.totalCents),
        items: sale.itemCount,
        payment: sale.payment,
        status: sale.status,
      })),
    },
    badge: makeBadge(`Sales · ${periodLabel}`, 'neutral'),
  };
};

export const handleSalesRefundOrder: AgentToolHandler = (ctx, args, now) => {
  const rawOrder = readString(args, 'order_number') ?? '';
  const cleanDigits = rawOrder.replace('#', '').trim().toLowerCase();

  if (!cleanDigits) {
    return {
      ok: false,
      message: 'Specify the order number you want to refund (for example, #1048).',
      payload: { ok: false },
    };
  }

  const allSales = mergedSalesForTimeframe(ctx, ctx.navigation.salesTimeframe, now);

  const target = allSales.find(
    (sale) => sale.orderNumber.replace('#', '').toLowerCase() === cleanDigits,
  );

  if (target === undefined) {
    return { ok: false, message: `Could not find order #${cleanDigits} in Sales.`, payload: { ok: false } };
  }

  if (target.status === 'refunded') {
    return { ok: false, message: `Order ${target.orderNumber} has already been refunded.`, payload: { ok: false } };
  }

  const restock = readBoolean(args, 'restock') ?? true;
  const confirmed = readBoolean(args, 'confirmed') === true;

  if (!confirmed) {
    return {
      ok: true,
      message: `Found order ${target.orderNumber} for ${formatMoney(target.totalCents)} (${String(target.itemCount)} items, paid via ${target.payment.replace('_', ' ')}). Please confirm if I should refund ${target.orderNumber}${restock ? ' and return its items to stock' : ''}.`,
      payload: {
        ok: true,
        needsConfirmation: true,
        orderNumber: target.orderNumber,
        total: formatMoney(target.totalCents),
      },
    };
  }

  ctx.operations.refundSale(target.id, restock);

  return {
    ok: true,
    message: `Refunded order ${target.orderNumber} (${formatMoney(target.totalCents)})${restock ? ' and restored stock to Inventory' : ''}.`,
    payload: {
      ok: true,
      refunded: target.orderNumber,
      total: formatMoney(target.totalCents),
      restocked: restock,
    },
    badge: makeBadge(`Refunded ${target.orderNumber}`, 'rose'),
  };
};

export const handleTasksList: AgentToolHandler = (ctx, args) => {
  const statusArg = readString(args, 'status')?.toLowerCase();

  if (readBoolean(args, 'navigate') === true) {
    ctx.navigation.setActivePage('tasks');
  }

  const list =
    statusArg !== undefined && statusArg !== 'all' && isTaskStatus(statusArg)
      ? ctx.tasks.tasksByStatus[statusArg]
      : ctx.tasks.tasks;

  if (list.length === 0) {
    return {
      ok: true,
      message: 'There are currently no tasks on the board.',
      payload: { ok: true, count: 0, tasks: [] },
    };
  }

  const summary = list
    .slice(0, 8)
    .map((task) => `${task.title} [${TASK_COLUMN_LABELS[task.status]}, ${task.priority}]`)
    .join('; ');

  return {
    ok: true,
    message: `${String(list.length)} task${list.length === 1 ? '' : 's'}: ${summary}.`,
    payload: {
      ok: true,
      count: list.length,
      tasks: list.map((task) => ({
        id: task.id,
        title: task.title,
        status: task.status,
        priority: task.priority,
        dueDate: task.dueDate,
      })),
    },
    badge: makeBadge(`Listed ${String(list.length)} tasks`, 'neutral'),
  };
};

export const handleTasksCreate: AgentToolHandler = (ctx, args) => {
  const title = readString(args, 'title') ?? '';

  if (!title) {
    return { ok: false, message: 'Provide a title for the task.', payload: { ok: false } };
  }

  const description = readString(args, 'description') ?? '';
  const statusRaw = readString(args, 'status')?.toLowerCase();
  const status: TaskStatus = isTaskStatus(statusRaw) ? statusRaw : 'todo';
  const priorityRaw = readString(args, 'priority')?.toLowerCase();
  const priority: TaskPriority = isTaskPriority(priorityRaw) ? priorityRaw : 'medium';
  const dueRaw = readString(args, 'due_date');
  const dueDate = dueRaw !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(dueRaw) ? dueRaw : null;

  const created = ctx.tasks.addTask({ title, description, status, priority, dueDate });

  return {
    ok: true,
    message: `Created task "${created.title}" in ${TASK_COLUMN_LABELS[created.status]} (${created.priority} priority).`,
    payload: { ok: true, task: { ...created } },
    badge: makeBadge(`Task · ${created.title}`, 'lime'),
  };
};

export const handleTasksMove: AgentToolHandler = (ctx, args) => {
  const query = readString(args, 'query') ?? '';
  const statusRaw = readString(args, 'status')?.toLowerCase();

  if (!query || !isTaskStatus(statusRaw)) {
    return {
      ok: false,
      message: 'Specify the task title and a valid destination column (backlog, todo, in_progress, for_review).',
      payload: { ok: false },
    };
  }

  const needle = query.toLowerCase();

  const match = ctx.tasks.tasks.find(
    (task) => task.id === query || task.title.toLowerCase().includes(needle),
  );

  if (match === undefined) {
    return { ok: false, message: `No task matched "${query}".`, payload: { ok: false } };
  }

  ctx.tasks.moveTask(match.id, statusRaw);

  return {
    ok: true,
    message: `Moved "${match.title}" to ${TASK_COLUMN_LABELS[statusRaw]}.`,
    payload: { ok: true, title: match.title, status: statusRaw },
    badge: makeBadge(`Moved "${match.title}" → ${TASK_COLUMN_LABELS[statusRaw]}`, 'blue'),
  };
};
