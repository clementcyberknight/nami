import { describe, expect, it } from "vitest";
import type {
  InventoryHistoryEntry,
  InventoryItem,
  NewInventoryItem,
} from "@/features/inventory/types";
import {
  addProductQuantityToLines,
  calculateOrderTotals,
  setProductQuantityInLines,
  stepLineQuantity,
} from "@/features/pos/domain";
import type {
  CompletedOrderReceipt,
  OrderLine,
  PosPaymentMethod,
  SinglePaymentMethod,
  SplitPaymentBreakdown,
} from "@/features/pos/types";
import type { Sale, SaleLineItem } from "@/features/sales/types";
import type {
  AppPage,
  SalesPaymentFilter,
} from "@/features/shell/NavigationContext";
import type { Task, TaskStatus } from "@/features/tasks/types";
import type { Timeframe } from "@/lib/timeframe";
import {
  matchInventoryProducts,
  parseCandidateSelection,
  type ProductCandidate,
} from "./candidates";
import { executeAgentTool, type AgentAppController } from "./executor";

interface MutableSale {
  id: string;
  orderNumber: string;
  soldAt: string;
  itemCount: number;
  payment: PosPaymentMethod;
  status: "paid" | "refunded";
  totalCents: number;
  lines?: readonly SaleLineItem[];
  splitBreakdown?: SplitPaymentBreakdown;
}

interface MutableRecordSaleInput {
  payment: PosPaymentMethod;
  totalCents: number;
  itemCount: number;
  lines: readonly SaleLineItem[];
  splitBreakdown?: SplitPaymentBreakdown;
}

function createHarness(isDemoSeeded = true) {
  let activePage: AppPage = "dashboard";
  let settingsOpen = false;
  let dashboardTimeframe: Timeframe = "today";
  let salesTimeframe: Timeframe = "today";
  let salesPaymentFilter: SalesPaymentFilter = "all";
  let salesSearchQuery = "";
  let inventorySearchQuery = "";
  let posSearchQuery = "";
  let posCategory = "all";

  let items: InventoryItem[] = [
    {
      id: "i1",
      sku: "DRY-101",
      barcode: "8901012001014",
      name: "Grilled Chicken Bowl",
      category: "Mains",
      priceCents: 1_450,
      quantity: 20,
      unit: "bowls",
      reorderLevel: 5,
      expiresOn: null,
      imageUrl: null,
    },
    {
      id: "i2",
      sku: "BEV-201",
      barcode: "8901012002011",
      name: "Iced Oat Latte",
      category: "Drinks",
      priceCents: 525,
      quantity: 30,
      unit: "cups",
      reorderLevel: 8,
      expiresOn: null,
      imageUrl: null,
    },
    {
      id: "i3",
      sku: "BEV-202",
      barcode: "8901012002028",
      name: "Iced Matcha Latte",
      category: "Drinks",
      priceCents: 575,
      quantity: 12,
      unit: "cups",
      reorderLevel: 5,
      expiresOn: null,
      imageUrl: null,
    },
  ];

  let history: InventoryHistoryEntry[] = items.map((it) => ({
    id: `hist-init-${it.id}`,
    itemId: it.id,
    kind: "initial",
    quantityDelta: it.quantity,
    previousQuantity: 0,
    resultingQuantity: it.quantity,
    note: "Opening inventory count",
    createdAt: "2026-12-09T09:00:00.000Z",
    resettable: false,
  }));

  let historyModalItemId: string | null = null;

  let taxRateBps = 800;

  let activeShift: {
    id: string;
    openedAt: string;
    openedBy: string;
    openingCashCents: number;
    salesIds: string[];
  } | null = {
    id: "shift-1",
    openedAt: "2026-12-09T09:00:00.000Z",
    openedBy: "Alex",
    openingCashCents: 20_000,
    salesIds: [],
  };

  const recordedSales: Sale[] = [];
  const refundedSaleIds = new Set<string>();

  let lines: readonly OrderLine[] = [];
  let payment: PosPaymentMethod = "cash";
  let paymentMethodConfirmed = false;
  let checkoutConfirmed = false;
  let splitBreakdown: SplitPaymentBreakdown | null = null;
  let splitModalOpen = false;
  let lastReceipt: CompletedOrderReceipt | null = null;
  let receiptModalOpen = false;
  let printCount = 0;

  const tasks: Task[] = [];
  let pendingCandidates: readonly ProductCandidate[] = [];

  const getController = (): AgentAppController => ({
    now: () => new Date("2026-12-09T12:00:00.000Z"),
    pendingCandidates,
    setPendingCandidates: (next) => {
      pendingCandidates = next;
    },
    navigation: {
      businessName: "Nami Market",
      ownerName: "Alex Rivera",
      isDemoSeeded,
      activePage,
      setActivePage: (p) => {
        activePage = p;
      },
      settingsOpen,
      setSettingsOpen: (o) => {
        settingsOpen = o;
      },
      dashboardTimeframe,
      setDashboardTimeframe: (t) => {
        dashboardTimeframe = t;
      },
      salesTimeframe,
      setSalesTimeframe: (t) => {
        salesTimeframe = t;
      },
      salesPaymentFilter,
      setSalesPaymentFilter: (f) => {
        salesPaymentFilter = f;
      },
      salesSearchQuery,
      setSalesSearchQuery: (q) => {
        salesSearchQuery = q;
      },
      inventorySearchQuery,
      setInventorySearchQuery: (q) => {
        inventorySearchQuery = q;
      },
      posSearchQuery,
      setPosSearchQuery: (q) => {
        posSearchQuery = q;
      },
      posCategory,
      setPosCategory: (c) => {
        posCategory = c;
      },
    },
    inventory: {
      get items() {
        return items;
      },
      get history() {
        return history;
      },
      get historyModalItemId() {
        return historyModalItemId;
      },
      setHistoryModalItemId: (id) => {
        historyModalItemId = id;
      },
      getItemHistory: (itemId) => history.filter((e) => e.itemId === itemId),
      addItem: (item: NewInventoryItem) => {
        const id = `i${String(items.length + 1)}`;

        const sku =
          item.sku !== undefined && item.sku !== ""
            ? item.sku
            : `SKU-${String(items.length + 1)}`;

        const barcode = item.barcode ?? null;
        items = [{ ...item, id, sku, barcode }, ...items];
        history = [
          {
            id: `hist-${String(history.length + 1)}`,
            itemId: id,
            kind: "initial",
            quantityDelta: item.quantity,
            previousQuantity: 0,
            resultingQuantity: item.quantity,
            note: "Product created",
            createdAt: "2026-12-09T12:00:00.000Z",
            resettable: false,
          },
          ...history,
        ];
      },
      restockItem: (input) => {
        const target = items.find((it) => it.id === input.itemId);

        if (target === undefined || input.quantity <= 0) return false;
        const nextQty = target.quantity + input.quantity;
        items = items.map((it) =>
          it.id === target.id ? { ...it, quantity: nextQty } : it,
        );
        history = [
          {
            id: `hist-${String(history.length + 1)}`,
            itemId: target.id,
            kind: "restock",
            quantityDelta: input.quantity,
            previousQuantity: target.quantity,
            resultingQuantity: nextQty,
            note: input.note ?? "Stock replenishment",
            createdAt: "2026-12-09T12:05:00.000Z",
            resettable: true,
          },
          ...history,
        ];

        return true;
      },
      setStockCount: (input) => {
        const target = items.find((it) => it.id === input.itemId);

        if (target === undefined || input.quantity < 0) return false;
        const nextQty = Math.trunc(input.quantity);

        items = items.map((it) =>
          it.id === input.itemId
            ? {
                ...it,
                quantity: nextQty,
                expiresOn: input.expiresOn !== undefined ? input.expiresOn : it.expiresOn,
              }
            : it,
        );
        history = [
          {
            id: `hist-recount-${String(history.length + 1)}`,
            itemId: target.id,
            kind: "recount",
            quantityDelta: nextQty - target.quantity,
            previousQuantity: target.quantity,
            resultingQuantity: nextQty,
            note: input.note ?? "Physical stock recount",
            createdAt: "2026-12-09T12:10:00.000Z",
            resettable: false,
          },
          ...history,
        ];

        return true;
      },
      resetRestock: (itemId, entryId) => {
        const target = items.find((it) => it.id === itemId);

        if (target === undefined) {
          return {
            ok: false,
            revertedQuantity: 0,
            resultingQuantity: 0,
            reason: "Not found",
          };
        }

        const active = history.filter(
          (e) =>
            e.itemId === itemId &&
            e.kind === "restock" &&
            e.resettable &&
            (entryId === undefined || e.id === entryId),
        );

        if (active.length === 0) {
          return {
            ok: false,
            revertedQuantity: 0,
            resultingQuantity: target.quantity,
            reason: `No active restock entries to reset for ${target.name}.`,
          };
        }

        const revertSum = active.reduce((s, e) => s + e.quantityDelta, 0);
        const nextQty = Math.max(0, target.quantity - revertSum);
        const reverted = target.quantity - nextQty;
        const ids = new Set(active.map((e) => e.id));
        items = items.map((it) =>
          it.id === target.id ? { ...it, quantity: nextQty } : it,
        );
        history = [
          {
            id: `hist-${String(history.length + 1)}`,
            itemId: target.id,
            kind: "restock_reset",
            quantityDelta: -reverted,
            previousQuantity: target.quantity,
            resultingQuantity: nextQty,
            note: "Reset restock",
            createdAt: "2026-12-09T12:10:00.000Z",
            resettable: false,
          },
          ...history.map((e) =>
            ids.has(e.id) ? { ...e, resettable: false } : e,
          ),
        ];

        return {
          ok: true,
          revertedQuantity: reverted,
          resultingQuantity: nextQty,
        };
      },
      deleteItem: (itemId) => {
        const before = items.length;
        items = items.filter((it) => it.id !== itemId);
        history = history.filter((e) => e.itemId !== itemId);

        return items.length < before;
      },
      deductStock: (deductions) => {
        for (const d of deductions) {
          items = items.map((it) =>
            it.id === d.itemId
              ? { ...it, quantity: Math.max(0, it.quantity - d.quantity) }
              : it,
          );
        }
      },
      restoreStock: (additions) => {
        for (const a of additions) {
          items = items.map((it) =>
            it.id === a.itemId
              ? { ...it, quantity: it.quantity + a.quantity }
              : it,
          );
        }
      },
    },
    operations: {
      get taxRateBps() {
        return taxRateBps;
      },
      setTaxRateBps: (bps) => {
        taxRateBps = bps;
      },
      get activeShift() {
        return activeShift;
      },
      openShift: (openingCashCents, openedBy) => {
        activeShift = {
          id: "shift-new",
          openedAt: "2026-12-09T12:00:00.000Z",
          openedBy: openedBy ?? "Alex",
          openingCashCents,
          salesIds: [],
        };
      },
      closeShift: () => {
        activeShift = null;
      },
      get shiftSummary() {
        const gross = recordedSales.reduce((s, sale) => s + sale.totalCents, 0);

        return {
          orderCount: recordedSales.length,
          refundCount: refundedSaleIds.size,
          grossCents: gross,
          cashCents: gross,
          nonCashCents: 0,
          expectedDrawerCents: (activeShift?.openingCashCents ?? 0) + gross,
        };
      },
      get recordedSales() {
        return recordedSales;
      },
      get refundedSaleIds() {
        return refundedSaleIds;
      },
      recordSale: (input) => {
        const sale: MutableSale = {
          id: `sale-${String(recordedSales.length + 1)}`,
          orderNumber: `#${String(1049 + recordedSales.length)}`,
          soldAt: "2026-12-09T12:00:00.000Z",
          itemCount: input.itemCount,
          payment: input.payment,
          status: "paid",
          totalCents: input.totalCents,
          lines: input.lines,
        };

        if (input.splitBreakdown !== undefined) {
          sale.splitBreakdown = input.splitBreakdown;
        }

        recordedSales.unshift(sale);

        for (const line of input.lines) {
          items = items.map((it) =>
            it.id === line.itemId
              ? { ...it, quantity: it.quantity - line.quantity }
              : it,
          );
        }

        return sale;
      },
      refundSale: (saleId) => {
        refundedSaleIds.add(saleId);
      },
    },
    posCart: {
      get lines() {
        return lines;
      },
      get totals() {
        return calculateOrderTotals(lines, taxRateBps);
      },
      selectedCustomer: null,
      selectCustomer: () => undefined,
      get payment() {
        return payment;
      },
      get paymentMethodConfirmed() {
        return paymentMethodConfirmed;
      },
      get checkoutConfirmed() {
        return checkoutConfirmed;
      },
      get splitBreakdown() {
        return splitBreakdown;
      },
      get splitModalOpen() {
        return splitModalOpen;
      },
      get lastReceipt() {
        return lastReceipt;
      },
      get receiptModalOpen() {
        return receiptModalOpen;
      },
      isPrintingReceipt: false,
      printError: null,
      selectProduct: (item) => {
        lines = addProductQuantityToLines(lines, item, 1);
      },
      addQuantity: (item, qty) => {
        lines = addProductQuantityToLines(lines, item, qty);
      },
      setItemQuantity: (item, qty) => {
        lines = setProductQuantityInLines(lines, item, qty);
      },
      stepQuantity: (itemId, delta) => {
        lines = stepLineQuantity(lines, itemId, delta);
      },
      removeLine: (itemId) => {
        lines = lines.filter((l) => l.itemId !== itemId);
      },
      clearCart: () => {
        lines = [];
        splitBreakdown = null;
        checkoutConfirmed = false;
      },
      selectSinglePayment: (method: SinglePaymentMethod) => {
        payment = method;
        splitBreakdown = null;
        paymentMethodConfirmed = true;
      },
      confirmSplit: (breakdown) => {
        splitBreakdown = breakdown;
        payment = "split";
        paymentMethodConfirmed = true;
      },
      setSplitModalOpen: (open) => {
        splitModalOpen = open;
      },
      setReceiptModalOpen: (open) => {
        receiptModalOpen = open;
      },
      setCheckoutConfirmed: (c) => {
        checkoutConfirmed = c;
      },
      dismissReceipt: () => {
        lastReceipt = null;
        receiptModalOpen = false;
      },
      startNewSale: () => {
        lastReceipt = null;
        receiptModalOpen = false;
        lines = [];
        splitBreakdown = null;
        checkoutConfirmed = false;
        paymentMethodConfirmed = false;
        payment = "cash";
      },
      printLastReceipt: () => {
        if (lastReceipt === null) return Promise.resolve(false);
        printCount += 1;

        return Promise.resolve(true);
      },
      chargeOrder: () => {
        const totals = calculateOrderTotals(lines, taxRateBps);

        const receiptLines = lines.map((l) => ({
          itemId: l.itemId,
          name: l.name,
          quantity: l.quantity,
          unitPriceCents: l.unitPriceCents,
          lineTotalCents: l.unitPriceCents * l.quantity,
        }));

        const recordSaleInput: MutableRecordSaleInput = {
          payment,
          totalCents: totals.totalCents,
          itemCount: totals.itemCount,
          lines: lines.map((l) => ({
            itemId: l.itemId,
            name: l.name,
            quantity: l.quantity,
            unitPriceCents: l.unitPriceCents,
          })),
        };

        if (payment === "split" && splitBreakdown !== null) {
          recordSaleInput.splitBreakdown = splitBreakdown;
        }

        const sale = getController().operations.recordSale(recordSaleInput);
        lines = [];
        lastReceipt = {
          orderNumber: sale.orderNumber,
          soldAt: sale.soldAt,
          businessName: "Maya Bistro",
          cashierName: "Alex Rivera",
          lines: receiptLines,
          subtotalCents: totals.subtotalCents,
          taxRateBps,
          taxCents: totals.taxCents,
          totalCents: sale.totalCents,
          payment,
          splitBreakdown: payment === "split" ? splitBreakdown : null,
        };
        receiptModalOpen = true;

        return { ok: true, sale, receipt: lastReceipt };
      },
    },
    tasks: {
      get tasks() {
        return tasks;
      },
      get tasksByStatus() {
        const grouped: Record<TaskStatus, Task[]> = {
          backlog: [],
          todo: [],
          in_progress: [],
          for_review: [],
        };

        for (const t of tasks) grouped[t.status].push(t);

        return grouped;
      },
      addTask: (input) => {
        const created: Task = { ...input, id: `t${String(tasks.length + 1)}` };
        tasks.push(created);

        return created;
      },
      moveTask: (id, status) => {
        const idx = tasks.findIndex((t) => t.id === id);
        const found = tasks[idx];

        if (found !== undefined) {
          tasks[idx] = { ...found, status };
        }
      },
      syncReminderTasks: () => undefined,
    },
  });

  return {
    getController,
    getState: () => ({
      activePage,
      dashboardTimeframe,
      items,
      lines,
      payment,
      splitBreakdown,
      recordedSales,
      refundedSaleIds,
      tasks,
      taxRateBps,
      activeShift,
      printCount,
    }),
  };
}

describe("candidate disambiguation & matching", () => {
  it("parses numeric and ordinal spoken choices", () => {
    expect(parseCandidateSelection("1")).toBe(1);
    expect(parseCandidateSelection("option 2 please")).toBe(2);
    expect(parseCandidateSelection("the third one")).toBe(3);
    expect(parseCandidateSelection("add 2 burgers")).toBeNull();
  });

  it("matches plural spoken product queries exactly", () => {
    const harness = createHarness();

    const { exact } = matchInventoryProducts(
      harness.getController().inventory.items,
      "Grilled Chicken Bowls",
    );

    expect(exact?.id).toBe("i1");
  });

  it("matches products exactly by SKU or barcode", () => {
    const harness = createHarness();
    const items = harness.getController().inventory.items;

    expect(matchInventoryProducts(items, "BEV-201").exact?.id).toBe("i2");
    expect(matchInventoryProducts(items, "8901012002028").exact?.id).toBe("i3");
  });
});

describe("Nami Agent unified tool suite", () => {
  it("switches pages and summarizes the dashboard", () => {
    const harness = createHarness();

    const navRes = executeAgentTool(
      harness.getController(),
      "navigate_to_page",
      { page: "pos" },
    );

    expect(navRes.ok).toBe(true);
    expect(harness.getState().activePage).toBe("pos");

    const dashRes = executeAgentTool(
      harness.getController(),
      "get_dashboard_summary",
      {
        timeframe: "30d",
        navigate: true,
      },
    );

    expect(dashRes.ok).toBe(true);
    expect(harness.getState().activePage).toBe("dashboard");
    expect(harness.getState().dashboardTimeframe).toBe("30d");
    expect(dashRes.message).toContain("Last 30 days Dashboard");
  });

  it("disambiguates ambiguous product searches, configures split payment with remaining_to, and enforces checkout confirmation", () => {
    const harness = createHarness();

    // Ambiguous "latte" returns numbered candidates
    const ambig = executeAgentTool(harness.getController(), "pos_add_item", {
      query: "latte",
      quantity: 2,
    });

    expect(ambig.ok).toBe(false);
    expect(ambig.candidates?.length).toBe(2);

    // Selecting candidate 1 resolves Iced Oat Latte ($5.25 * 2 = $10.50; 8% tax = $0.84; total = $11.34 = 1134 cents)
    const resolved = executeAgentTool(harness.getController(), "pos_add_item", {
      candidate_number: 1,
      quantity: 2,
    });

    expect(resolved.ok).toBe(true);
    expect(harness.getController().posCart.totals.totalCents).toBe(1_134);

    // Split payment: $5.00 cash + remaining_to card ($6.34 = 634 cents)
    const splitRes = executeAgentTool(
      harness.getController(),
      "pos_set_split_payment",
      {
        cash_dollars: 5,
        remaining_to: "card",
      },
    );

    expect(splitRes.ok).toBe(true);
    expect(harness.getState().payment).toBe("split");
    expect(harness.getState().splitBreakdown).toEqual({
      cash: 500,
      transfer: 0,
      card: 634,
      store_credit: 0,
    });

    // First complete_sale call asks confirmation instead of charging silently
    const confirmStep = executeAgentTool(
      harness.getController(),
      "pos_complete_sale",
      {
        confirmed: false,
      },
    );

    expect(confirmStep.ok).toBe(true);
    expect(confirmStep.payload.checkout).toBe("ask_confirmation");
    expect(harness.getState().recordedSales.length).toBe(0);

    // Confirmed call charges order and deducts stock
    const completeStep = executeAgentTool(
      harness.getController(),
      "pos_complete_sale",
      {
        confirmed: true,
      },
    );

    expect(completeStep.ok).toBe(true);
    expect(harness.getState().recordedSales.length).toBe(1);
    expect(harness.getState().recordedSales[0]?.orderNumber).toBe("#1049");
    expect(harness.getState().items.find((i) => i.id === "i2")?.quantity).toBe(
      28,
    );
  });

  it("adds inventory products, creates/moves tasks, and handles two-step refund confirmation", () => {
    const harness = createHarness();

    const invRes = executeAgentTool(
      harness.getController(),
      "inventory_add_product",
      {
        name: "Sparkling Water",
        category: "Drinks",
        price_dollars: 3.5,
        quantity: 15,
      },
    );

    expect(invRes.ok).toBe(true);
    expect(invRes.message).toContain("Sparkling Water");
    expect(harness.getState().items[0]?.priceCents).toBe(350);

    const taskRes = executeAgentTool(harness.getController(), "tasks_create", {
      title: "Order fresh mozzarella",
      priority: "high",
    });

    expect(taskRes.ok).toBe(true);
    expect(taskRes.message).toContain("Order fresh mozzarella");
    expect(harness.getState().tasks[0]?.priority).toBe("high");

    const moveRes = executeAgentTool(
      harness.getController(),
      "tasks_move",
      {
        query: "Order fresh mozzarella",
        status: "in_progress",
      },
    );

    expect(moveRes.ok).toBe(true);
    expect(moveRes.message).toContain("In Progress");
    expect(harness.getState().tasks[0]?.status).toBe("in_progress");

    // Refund confirmation gate
    const askRefund = executeAgentTool(
      harness.getController(),
      "sales_refund_order",
      {
        order_number: "#1048",
        confirmed: false,
      },
    );

    expect(askRefund.message).toContain("Please confirm");
    expect(harness.getState().refundedSaleIds.size).toBe(0);

    const confirmRefund = executeAgentTool(
      harness.getController(),
      "sales_refund_order",
      {
        order_number: "#1048",
        confirmed: true,
      },
    );

    expect(confirmRefund.message).toContain("Refunded order #1048");
    expect(harness.getState().refundedSaleIds.size).toBe(1);
  });

  it("prints thermal receipt and starts next sale after checkout", () => {
    const harness = createHarness();

    const noReceiptPrint = executeAgentTool(
      harness.getController(),
      "pos_print_receipt",
      {},
    );

    expect(noReceiptPrint.ok).toBe(false);

    executeAgentTool(harness.getController(), "pos_add_item", {
      query: "Grilled Chicken Bowl",
      quantity: 1,
    });
    executeAgentTool(harness.getController(), "pos_complete_sale", {
      confirmed: true,
    });

    const printRes = executeAgentTool(
      harness.getController(),
      "pos_print_receipt",
      {},
    );

    expect(printRes.ok).toBe(true);
    expect(printRes.message).toContain("#1049");
    expect(harness.getState().printCount).toBe(1);

    const nextSaleRes = executeAgentTool(
      harness.getController(),
      "pos_start_new_sale",
      {},
    );

    expect(nextSaleRes.ok).toBe(true);
    expect(nextSaleRes.message).toContain("ready for the next sale");
    expect(harness.getController().posCart.lastReceipt).toBeNull();
    expect(harness.getController().posCart.receiptModalOpen).toBe(false);
  });

  it("restocks products, views product history, resets restock, and deletes products with confirmation", () => {
    const harness = createHarness();

    const restockRes = executeAgentTool(
      harness.getController(),
      "inventory_restock_product",
      {
        query: "Grilled Chicken Bowl",
        quantity: 15,
      },
    );

    expect(restockRes.ok).toBe(true);
    expect(restockRes.message).toContain("+15 bowls");
    expect(harness.getState().items.find((i) => i.id === "i1")?.quantity).toBe(
      35,
    );

    const historyRes = executeAgentTool(
      harness.getController(),
      "inventory_get_product_history",
      {
        query: "Grilled Chicken Bowl",
        open_modal: true,
      },
    );

    expect(historyRes.ok).toBe(true);
    expect(historyRes.message).toContain("35 bowls");
    expect(historyRes.message).toContain("+15 bowls active restocked");
    expect(harness.getController().inventory.historyModalItemId).toBe("i1");

    const resetRes = executeAgentTool(
      harness.getController(),
      "inventory_reset_restock",
      {
        query: "Grilled Chicken Bowl",
      },
    );

    expect(resetRes.ok).toBe(true);
    expect(resetRes.message).toContain("-15 bowls");
    expect(harness.getState().items.find((i) => i.id === "i1")?.quantity).toBe(
      20,
    );

    const askDelete = executeAgentTool(
      harness.getController(),
      "inventory_delete_product",
      {
        query: "Iced Matcha Latte",
        confirmed: false,
      },
    );

    expect(askDelete.ok).toBe(true);
    expect(askDelete.message).toContain("Please confirm deleting");
    expect(harness.getState().items.some((i) => i.id === "i3")).toBe(true);

    const confirmDelete = executeAgentTool(
      harness.getController(),
      "inventory_delete_product",
      {
        query: "Iced Matcha Latte",
        confirmed: true,
      },
    );

    expect(confirmDelete.ok).toBe(true);
    expect(confirmDelete.message).toContain('Deleted "Iced Matcha Latte"');
    expect(harness.getState().items.some((i) => i.id === "i3")).toBe(false);
  });

  it("shows zero dummy sales and zero dashboard revenue when isDemoSeeded is false", () => {
    const unseeded = createHarness(false);

    const dashRes = executeAgentTool(
      unseeded.getController(),
      "get_dashboard_summary",
      { timeframe: "today" },
    );

    expect(dashRes.ok).toBe(true);
    expect(dashRes.message).toContain("Revenue is $0");
    expect(dashRes.message).toContain("across 0 orders");

    const salesRes = executeAgentTool(
      unseeded.getController(),
      "sales_query_records",
      { timeframe: "today" },
    );

    expect(salesRes.ok).toBe(true);
    expect(salesRes.message).toContain("No sales transactions matched");
  });

  it("updates exact stock count on physical store recount via inventory_set_stock", () => {
    const harness = createHarness();

    const recountDown = executeAgentTool(
      harness.getController(),
      "inventory_set_stock",
      {
        query: "Grilled Chicken Bowl",
        quantity: 7,
        note: "Evening shelf recount",
      },
    );

    expect(recountDown.ok).toBe(true);
    expect(recountDown.message).toContain("7 bowls");
    expect(recountDown.message).toContain("-13");
    expect(harness.getState().items.find((i) => i.id === "i1")?.quantity).toBe(7);

    const recountZero = executeAgentTool(
      harness.getController(),
      "inventory_set_stock",
      {
        query: "Iced Matcha Latte",
        quantity: 0,
      },
    );

    expect(recountZero.ok).toBe(true);
    expect(harness.getState().items.find((i) => i.id === "i3")?.quantity).toBe(0);
  });
});
