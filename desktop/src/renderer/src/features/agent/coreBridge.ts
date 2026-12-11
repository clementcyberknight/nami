import type { AgentAppSnapshot, AgentUiAction } from '@pos/shared/aiAgent';
import { buildLiveDashboardData } from '@/features/dashboard/buildLiveDashboard';
import { getSampleSales } from '@/features/sales/sampleData';
import type { AgentAppController } from './toolTypes';

interface MutableRestockInput {
  itemId: string;
  quantity: number;
  expiresOn?: string | null;
  note?: string;
}

/**
 * Builds an immutable, structured-clone-safe snapshot of live Maya workspace state
 * for the core `utilityProcess` Vercel AI SDK tools.
 */
export function buildAgentAppSnapshot(
  ctx: AgentAppController,
  now: Date = new Date(),
): AgentAppSnapshot {
  const timeframe = ctx.navigation.dashboardTimeframe;

  const dashboardData = buildLiveDashboardData({
    timeframe,
    now,
    recordedSales: ctx.operations.recordedSales,
    refundedSaleIds: ctx.operations.refundedSaleIds,
    inventoryItems: ctx.inventory.items,
    includeSampleBaseline: ctx.navigation.isDemoSeeded,
  });

  const sampleSales = ctx.navigation.isDemoSeeded ? getSampleSales('30d', now) : [];
  const seenIds = new Set<string>();

  const mergedSales = [...ctx.operations.recordedSales, ...sampleSales]
    .filter((sale) => {
      if (seenIds.has(sale.id)) return false;
      seenIds.add(sale.id);

      return true;
    })
    .slice(0, 60)
    .map((sale) => ({
      id: sale.id,
      orderNumber: sale.orderNumber,
      soldAt: sale.soldAt,
      itemCount: sale.itemCount,
      payment: sale.payment,
      status: ctx.operations.refundedSaleIds.has(sale.id) ? ('refunded' as const) : sale.status,
      totalCents: sale.totalCents,
    }));

  const shift = ctx.operations.activeShift;
  const summary = ctx.operations.shiftSummary;

  return {
    businessName: ctx.navigation.businessName,
    ownerName: ctx.navigation.ownerName,
    activePage: ctx.navigation.activePage,
    taxRateBps: ctx.operations.taxRateBps,
    shiftOpen: shift !== null,
    openingCashCents: shift?.openingCashCents ?? 0,
    shiftOrderCount: summary.orderCount,
    shiftGrossCents: summary.grossCents,
    shiftCashCents: summary.cashCents,
    shiftNonCashCents: summary.nonCashCents,
    shiftExpectedDrawerCents: summary.expectedDrawerCents,
    posCartLines: ctx.posCart.lines.map((line) => ({
      itemId: line.itemId,
      name: line.name,
      unitPriceCents: line.unitPriceCents,
      quantity: line.quantity,
      maxStock: line.maxStock,
    })),
    posSubtotalCents: ctx.posCart.totals.subtotalCents,
    posTaxCents: ctx.posCart.totals.taxCents,
    posTotalCents: ctx.posCart.totals.totalCents,
    posPayment: ctx.posCart.payment,
    posSplitBreakdown: ctx.posCart.splitBreakdown,
    posCustomerName: ctx.posCart.selectedCustomer?.name ?? null,
    hasCompletedReceipt: ctx.posCart.lastReceipt !== null,
    lastReceiptOrderNumber: ctx.posCart.lastReceipt?.orderNumber ?? null,
    inventory: ctx.inventory.items.map((item) => ({
      id: item.id,
      sku: item.sku,
      barcode: item.barcode,
      name: item.name,
      category: item.category,
      priceCents: item.priceCents,
      quantity: item.quantity,
      unit: item.unit,
      reorderLevel: item.reorderLevel,
      expiresOn: item.expiresOn,
    })),
    inventoryHistory: [...ctx.inventory.history],
    sales: mergedSales,
    tasks: ctx.tasks.tasks.map((task) => ({
      id: task.id,
      title: task.title,
      description: task.description,
      status: task.status,
      priority: task.priority,
      dueDate: task.dueDate,
    })),
    dashboard: {
      timeframe,
      revenueCents: dashboardData.metrics.current.revenueCents,
      previousRevenueCents: dashboardData.metrics.previous.revenueCents,
      orders: dashboardData.metrics.current.orders,
      previousOrders: dashboardData.metrics.previous.orders,
      itemsSold: dashboardData.metrics.current.itemsSold,
      previousItemsSold: dashboardData.metrics.previous.itemsSold,
      categories: dashboardData.categories.map((cat) => ({
        category: cat.category,
        currentCents: cat.currentCents,
        previousCents: cat.previousCents,
      })),
      topProducts: dashboardData.topProducts.map((prod) => ({
        id: prod.id,
        name: prod.name,
        category: prod.category,
        unitsSold: prod.unitsSold,
        revenueCents: prod.revenueCents,
      })),
      expiring: dashboardData.expiring.map((exp) => ({
        id: exp.id,
        name: exp.name,
        quantity: exp.quantity,
        daysLeft: exp.daysLeft,
      })),
    },
  };
}

/**
 * Applies a typed UI mutation emitted by a Core Vercel AI SDK tool to live React contexts.
 */
export function applyAgentUiAction(ctx: AgentAppController, action: AgentUiAction): void {
  switch (action.kind) {
    case 'navigate':
      ctx.navigation.setActivePage(action.page);

      if (action.openSettings === true) {
        ctx.navigation.setSettingsOpen(true);
      }

      return;

    case 'set_dashboard_timeframe':
      ctx.navigation.setDashboardTimeframe(action.timeframe);

      return;

    case 'pos_add_item': {
      const product = ctx.inventory.items.find((item) => item.id === action.itemId);

      if (product !== undefined) {
        ctx.posCart.addQuantity(product, action.quantity);
      }

      return;
    }

    case 'pos_set_quantity': {
      const product = ctx.inventory.items.find((item) => item.id === action.itemId);

      if (product !== undefined) {
        ctx.posCart.setItemQuantity(product, action.quantity);
      } else if (action.quantity === 0) {
        ctx.posCart.removeLine(action.itemId);
      }

      return;
    }

    case 'pos_remove_item':
      ctx.posCart.removeLine(action.itemId);

      return;

    case 'pos_clear_cart':
      ctx.posCart.clearCart();

      return;

    case 'pos_set_customer':
      if (action.customerName === null) {
        ctx.posCart.selectCustomer(null);
      } else {
        ctx.posCart.selectCustomer({
          key:
            action.customerKey ??
            action.customerName.trim().toLowerCase().replace(/\s+/g, '-'),
          name: action.customerName,
          vipTier: action.vipTier ?? 'regular',
          allergies: action.allergies ?? '',
          preferences: action.preferences ?? '',
          recoveryContext: action.recoveryContext ?? '',
        });
      }

      return;

    case 'pos_set_payment':
      ctx.posCart.selectSinglePayment(action.method);

      return;

    case 'pos_open_split_modal':
      ctx.navigation.setActivePage('pos');
      ctx.posCart.setSplitModalOpen(true);

      return;

    case 'pos_set_split':
      ctx.posCart.confirmSplit(action.breakdown);
      ctx.posCart.setSplitModalOpen(false);

      return;

    case 'pos_complete_sale':
      ctx.posCart.chargeOrder();

      return;

    case 'pos_print_receipt':
      ctx.navigation.setActivePage('pos');
      ctx.posCart.setReceiptModalOpen(true);
      void ctx.posCart.printLastReceipt();

      return;

    case 'pos_start_new_sale':
      ctx.navigation.setActivePage('pos');
      ctx.posCart.startNewSale();

      return;

    case 'pos_open_shift':
      ctx.operations.openShift(action.openingCashCents);

      return;

    case 'pos_close_shift':
      ctx.operations.closeShift();

      return;

    case 'pos_set_tax_rate':
      ctx.operations.setTaxRateBps(action.taxRateBps);

      return;

    case 'inventory_add_product':
      ctx.inventory.addItem({
        name: action.name,
        category: action.category,
        priceCents: action.priceCents,
        quantity: action.quantity,
        unit: action.unit,
        reorderLevel: action.reorderLevel,
        expiresOn: action.expiresOn,
        imageUrl: null,
      });

      return;

    case 'inventory_restock_product': {
      const restockInput: MutableRestockInput = {
        itemId: action.itemId,
        quantity: action.quantity,
      };

      if (action.expiresOn !== undefined) restockInput.expiresOn = action.expiresOn;

      if (action.note !== undefined) restockInput.note = action.note;
      ctx.inventory.restockItem(restockInput);

      return;
    }

    case 'inventory_set_stock': {
      const setStockInput: MutableRestockInput = {
        itemId: action.itemId,
        quantity: action.quantity,
      };

      if (action.expiresOn !== undefined) setStockInput.expiresOn = action.expiresOn;

      if (action.note !== undefined) setStockInput.note = action.note;
      ctx.inventory.setStockCount(setStockInput);

      return;
    }

    case 'inventory_reset_restock':
      ctx.inventory.resetRestock(action.itemId, action.entryId);

      return;

    case 'inventory_delete_product':
      ctx.posCart.removeLine(action.itemId);
      ctx.inventory.deleteItem(action.itemId);

      return;

    case 'inventory_open_history':
      ctx.navigation.setActivePage('inventory');
      ctx.inventory.setHistoryModalItemId(action.itemId);

      return;

    case 'set_sales_filters':
      if (action.timeframe !== undefined) {
        ctx.navigation.setSalesTimeframe(action.timeframe);
      }

      if (action.paymentFilter !== undefined) {
        ctx.navigation.setSalesPaymentFilter(action.paymentFilter);
      }

      if (action.orderQuery !== undefined) {
        ctx.navigation.setSalesSearchQuery(action.orderQuery);
      }

      return;

    case 'sales_refund_order':
      ctx.operations.refundSale(action.saleId, action.restock);

      return;

    case 'tasks_create':
      ctx.tasks.addTask({
        title: action.title,
        description: action.description,
        status: action.status,
        priority: action.priority,
        dueDate: action.dueDate,
      });

      return;

    case 'tasks_move':
      ctx.tasks.moveTask(action.taskId, action.status);

      return;
  }
}
