import { jsonObjectSchema, stringSchema } from '@pos/shared/json';
import { createRendererLogger } from '@/lib/logger';
import {
  handleInventoryAddProduct,
  handleInventoryDeleteProduct,
  handleInventoryGetProductHistory,
  handleInventoryGetSummary,
  handleInventoryResetRestock,
  handleInventoryRestockProduct,
  handleInventorySetStock,
} from './handlers/inventoryHandlers';
import {
  handleGetDashboardSummary,
  handleNavigateToPage,
} from './handlers/navigationAndDashboardHandlers';
import {
  handlePosCloseShift,
  handlePosOpenShift,
  handlePosSetTaxRate,
} from './handlers/operationsHandlers';
import {
  handlePosAddItem,
  handlePosClearCart,
  handlePosGetCart,
  handlePosRemoveItem,
  handlePosSetCustomer,
  handlePosSetQuantity,
  handleSearchProducts,
} from './handlers/posCartHandlers';
import {
  handlePosCompleteSale,
  handlePosDismissReceipt,
  handlePosOpenSplitPayment,
  handlePosPrintReceipt,
  handlePosSetPaymentMethod,
  handlePosSetSplitPayment,
  handlePosStartNewSale,
} from './handlers/posCheckoutHandlers';
import {
  handleSalesQueryRecords,
  handleSalesRefundOrder,
  handleTasksCreate,
  handleTasksList,
  handleTasksMove,
} from './handlers/salesAndTasksHandlers';
import {
  isMayaToolName,
  parseJsonObject,
  type AgentAppController,
  type AgentToolExecutionResult,
  type AgentToolHandler,
  type MayaToolName,
  type ToolArgs,
} from './toolTypes';

export type { AgentAppController, AgentToolExecutionResult } from './toolTypes';

const logger = createRendererLogger('agent-executor');

/**
 * Exhaustive compile-time Dispatcher Map (`AGENTS.md §8.C`).
 * Adding a tool name to `MAYA_TOOL_NAMES` fails compilation until registered here.
 */
const TOOL_REGISTRY: Readonly<Record<MayaToolName, AgentToolHandler>> = {
  navigate_to_page: handleNavigateToPage,
  get_dashboard_summary: handleGetDashboardSummary,
  search_products: handleSearchProducts,
  pos_add_item: handlePosAddItem,
  pos_set_quantity: handlePosSetQuantity,
  pos_remove_item: handlePosRemoveItem,
  pos_clear_cart: handlePosClearCart,
  pos_get_cart: handlePosGetCart,
  pos_set_customer: handlePosSetCustomer,
  pos_set_payment_method: handlePosSetPaymentMethod,
  pos_open_split_payment: handlePosOpenSplitPayment,
  pos_set_split_payment: handlePosSetSplitPayment,
  pos_complete_sale: handlePosCompleteSale,
  pos_print_receipt: handlePosPrintReceipt,
  pos_start_new_sale: handlePosStartNewSale,
  pos_dismiss_receipt: handlePosDismissReceipt,
  pos_open_shift: handlePosOpenShift,
  pos_close_shift: handlePosCloseShift,
  pos_set_tax_rate: handlePosSetTaxRate,
  inventory_get_summary: handleInventoryGetSummary,
  inventory_add_product: handleInventoryAddProduct,
  inventory_restock_product: handleInventoryRestockProduct,
  inventory_set_stock: handleInventorySetStock,
  inventory_get_product_history: handleInventoryGetProductHistory,
  inventory_reset_restock: handleInventoryResetRestock,
  inventory_delete_product: handleInventoryDeleteProduct,
  sales_query_records: handleSalesQueryRecords,
  sales_refund_order: handleSalesRefundOrder,
  tasks_list: handleTasksList,
  tasks_create: handleTasksCreate,
  tasks_move: handleTasksMove,
};

export function executeAgentTool(
  ctx: AgentAppController,
  toolName: string,
  rawArgs: string | ToolArgs,
): AgentToolExecutionResult {
  if (!isMayaToolName(toolName)) {
    logger.warn('Rejected unknown agent tool invocation', { toolName });

    return {
      ok: false,
      message: `Unknown tool "${toolName}".`,
      payload: { ok: false, error: `Unknown tool ${toolName}` },
    };
  }

  let args: ToolArgs;
  const parsedRawString = stringSchema.safeParse(rawArgs);

  if (parsedRawString.success) {
    const parsedArgs = parseJsonObject(parsedRawString.data);

    if (!parsedArgs.ok) {
      logger.warn('Rejected malformed tool arguments JSON', {
        toolName,
        byteLength: parsedRawString.data.length,
        reason: parsedArgs.error.message,
      });

      return {
        ok: false,
        message: 'Tool call arguments could not be parsed as valid JSON.',
        payload: { ok: false, error: parsedArgs.error.message },
      };
    }

    args = parsedArgs.data;
  } else {
    const parsedObject = jsonObjectSchema.safeParse(rawArgs);
    args = parsedObject.success ? parsedObject.data : {};
  }

  const now = ctx.now !== undefined ? ctx.now() : new Date();

  return TOOL_REGISTRY[toolName](ctx, args, now);
}
