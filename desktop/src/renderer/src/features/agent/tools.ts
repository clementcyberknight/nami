import type { ZoomToolDefinition } from '@pos/shared/voiceAgent';
import { VOICE_MEMORY_TOOLS } from './voiceMemoryTools';

/**
 * JSON Schema function definitions passed in `session.update.session.think.tools`
 * for the Zoom Voice Agent API, covering every user action and Relate graph memory across Maya.
 */
export const MAYA_AGENT_TOOLS: readonly ZoomToolDefinition[] = [
  ...VOICE_MEMORY_TOOLS,
  {
    type: 'function',
    name: 'navigate_to_page',
    description:
      'Switch the active screen in Maya when the user asks to open or go to Chat, Dashboard, Inventory, POS, Sales, Tasks, or Settings.',
    parameters: {
      type: 'object',
      properties: {
        page: {
          type: 'string',
          enum: ['chat', 'dashboard', 'inventory', 'pos', 'sales', 'tasks'],
          description: 'Target screen to navigate to.',
        },
        open_settings: {
          type: 'boolean',
          description: 'Set true if the user asked to open the settings dialog.',
        },
      },
      required: ['page'],
    },
  },
  {
    type: 'function',
    name: 'get_dashboard_summary',
    description:
      'Summarize and explain Maya Dashboard metrics (revenue, orders, average order, items sold, period comparison, sales by category, top selling products, expiring products, and recent sales). Optionally changes the dashboard timeframe.',
    parameters: {
      type: 'object',
      properties: {
        timeframe: {
          type: 'string',
          enum: ['today', '7d', '30d', 'year'],
          description: 'Time period to summarize. Defaults to current dashboard timeframe.',
        },
        navigate: {
          type: 'boolean',
          description: 'Set true if the user also wants to view the Dashboard screen.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'search_products',
    description:
      'Search products in the catalog by name or category and check live prices and stock counts.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Product name, keyword, or category to search for.',
        },
        filter_pos_screen: {
          type: 'boolean',
          description: 'If true, also updates the POS product search bar with this query.',
        },
      },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'pos_add_item',
    description:
      'Add a product and quantity to the live POS order cart. Pass candidate_number (1, 2, 3...) if the user is choosing from a numbered candidate list you just read out.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Spoken or typed product name (e.g. "Grilled Chicken Bowl").',
        },
        quantity: {
          type: 'integer',
          minimum: 1,
          description: 'Quantity to add (defaults to 1).',
        },
        candidate_number: {
          type: 'integer',
          minimum: 1,
          description: '1-based index if resolving an earlier ambiguous product list.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'pos_set_quantity',
    description:
      'Set the exact quantity of a product in the POS cart (set quantity to 0 to remove it).',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Product name in the cart or catalog.',
        },
        quantity: {
          type: 'integer',
          minimum: 0,
          description: 'Exact new quantity for the line.',
        },
      },
      required: ['query', 'quantity'],
    },
  },
  {
    type: 'function',
    name: 'pos_remove_item',
    description: 'Remove a product line from the current POS order cart.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Product name to remove from the cart.',
        },
      },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'pos_clear_cart',
    description: 'Clear all items from the current POS order cart.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'pos_get_cart',
    description:
      'Read the current POS cart lines, subtotal, tax, total, selected payment method, split breakdown, and shift status.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'pos_set_payment_method',
    description:
      'Select a single payment method on the POS order: cash, transfer, card, or store_credit.',
    parameters: {
      type: 'object',
      properties: {
        method: {
          type: 'string',
          enum: ['cash', 'transfer', 'card', 'store_credit'],
          description: 'Payment method for the current order.',
        },
      },
      required: ['method'],
    },
  },
  {
    type: 'function',
    name: 'pos_open_split_payment',
    description: 'Open the Split Payment Breakdown modal on the POS screen.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'pos_set_customer',
    description:
      'Link the current POS sale/order to a customer by name, or clear back to Walk-in customer. Checks known Relate customers for allergies, VIP status, preferences, or store credit notes.',
    parameters: {
      type: 'object',
      properties: {
        customer_name: {
          type: 'string',
          description: 'Customer name to link to the current POS sale (e.g. "Sarah Jenkins" or "Clement Mark").',
        },
        clear: {
          type: 'boolean',
          description: 'Set true to unlink the customer and return to a Walk-in sale.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'pos_set_split_payment',
    description:
      'Configure split payment across multiple channels (cash, transfer, card, store_credit) in dollars. Use remaining_to when the user says "the rest on card/transfer/etc." so exact cent remainder is computed automatically.',
    parameters: {
      type: 'object',
      properties: {
        cash_dollars: {
          type: 'number',
          minimum: 0,
          description: 'Dollar amount allocated to Cash (e.g. 20 or 12.50).',
        },
        transfer_dollars: {
          type: 'number',
          minimum: 0,
          description: 'Dollar amount allocated to Bank Transfer.',
        },
        card_dollars: {
          type: 'number',
          minimum: 0,
          description: 'Dollar amount allocated to Card / POS.',
        },
        store_credit_dollars: {
          type: 'number',
          minimum: 0,
          description: 'Dollar amount allocated to Store Credit.',
        },
        remaining_to: {
          type: 'string',
          enum: ['cash', 'transfer', 'card', 'store_credit'],
          description: 'Channel that receives the remaining balance of the order total.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'pos_complete_sale',
    description:
      'Complete and charge the current POS order. If confirmed is false and checkout was not yet confirmed, asks the user to confirm ("Is that all?") before charging. Set confirmed=true only after the user explicitly confirms charging/completing the order.',
    parameters: {
      type: 'object',
      properties: {
        confirmed: {
          type: 'boolean',
          description:
            'True only when the user explicitly confirmed the cart/payment (e.g. "yes, charge it", "that is all, complete the sale").',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'pos_print_receipt',
    description:
      'Print the 80mm thermal receipt for the most recently completed POS sale and open the receipt dialog.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'pos_start_new_sale',
    description:
      'Close the completed sale receipt dialog, reset the POS order cart, and prepare the terminal for the next sale.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'pos_dismiss_receipt',
    description: 'Dismiss the last completed sale receipt banner to start a fresh POS order.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'pos_open_shift',
    description: 'Open a new POS register shift with an opening cash drawer float in dollars.',
    parameters: {
      type: 'object',
      properties: {
        opening_cash_dollars: {
          type: 'number',
          minimum: 0,
          description: 'Opening cash float in dollars (e.g. 200).',
        },
      },
      required: ['opening_cash_dollars'],
    },
  },
  {
    type: 'function',
    name: 'pos_close_shift',
    description:
      'Close the active POS register shift. Set confirmed=true only after the user explicitly confirms closing the shift; otherwise returns the shift summary and asks for confirmation.',
    parameters: {
      type: 'object',
      properties: {
        confirmed: {
          type: 'boolean',
          description: 'True only when the user explicitly confirmed closing the shift.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'pos_set_tax_rate',
    description: 'Update the POS sales tax percentage (between 0 and 50, up to 2 decimal places).',
    parameters: {
      type: 'object',
      properties: {
        rate_percent: {
          type: 'number',
          minimum: 0,
          maximum: 50,
          description: 'Sales tax percentage, e.g. 8 or 7.5.',
        },
      },
      required: ['rate_percent'],
    },
  },
  {
    type: 'function',
    name: 'inventory_get_summary',
    description:
      'Inspect inventory stock levels, low-stock alerts, out-of-stock products, expiring-soon items, or search specific inventory records.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Optional product name or category filter.',
        },
        alert_filter: {
          type: 'string',
          enum: ['all', 'low', 'out', 'expiring'],
          description: 'Filter to low stock, out of stock, or expiring items.',
        },
        navigate: {
          type: 'boolean',
          description: 'Set true to also switch to the Inventory screen.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'inventory_add_product',
    description:
      'Add a new product to Maya Inventory (also immediately available in POS). Requires name, category, price_dollars, and quantity.',
    parameters: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Product display name (e.g. "Cold Brew Latte").',
        },
        category: {
          type: 'string',
          description: 'Category name (e.g. "Drinks", "Mains", "Sides", "Desserts", "Starters").',
        },
        price_dollars: {
          type: 'number',
          minimum: 0,
          description: 'Selling price in dollars (e.g. 5.50).',
        },
        quantity: {
          type: 'integer',
          minimum: 0,
          description: 'Initial stock count on hand.',
        },
        unit: {
          type: 'string',
          description: 'Stock unit (e.g. "pcs", "bowls", "cups", "orders"). Defaults to "pcs".',
        },
        reorder_level: {
          type: 'integer',
          minimum: 0,
          description: 'Low-stock alert threshold. Defaults to 10.',
        },
        expires_on: {
          type: 'string',
          description: 'Optional expiry date in YYYY-MM-DD format.',
        },
      },
      required: ['name', 'category', 'price_dollars', 'quantity'],
    },
  },
  {
    type: 'function',
    name: 'inventory_restock_product',
    description:
      'Restock an existing Inventory product by ADDING newly arrived stock units to the current count (use inventory_set_stock instead when recounting the store to an exact total).',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Product name, SKU, or barcode in Inventory.',
        },
        quantity: {
          type: 'integer',
          minimum: 1,
          description: 'Whole number of new stock units to add.',
        },
        expires_on: {
          type: 'string',
          description: 'Optional updated expiry date in YYYY-MM-DD format.',
        },
        note: {
          type: 'string',
          description: 'Optional restock note (e.g. "Morning supplier delivery").',
        },
      },
      required: ['query', 'quantity'],
    },
  },
  {
    type: 'function',
    name: 'inventory_set_stock',
    description:
      'Set the exact on-hand stock count of an existing Inventory product after a physical shelf recount or audit (e.g. "we recounted and have 12 milk left", "update yam to 30", or "set eggs to 0").',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Product name, SKU, or barcode in Inventory.',
        },
        quantity: {
          type: 'integer',
          minimum: 0,
          description: 'Exact new stock count on hand (0 or higher).',
        },
        expires_on: {
          type: 'string',
          description: 'Optional updated expiry date in YYYY-MM-DD format.',
        },
        note: {
          type: 'string',
          description: 'Optional recount note (e.g. "End-of-day shelf recount").',
        },
      },
      required: ['query', 'quantity'],
    },
  },
  {
    type: 'function',
    name: 'inventory_get_product_history',
    description:
      'View the stock movement and restock history for a specific Inventory product, and optionally open its Product History dialog on the Inventory screen.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Product name to inspect history for.',
        },
        open_modal: {
          type: 'boolean',
          description: 'Set true to open the Product History modal on the Inventory screen.',
        },
      },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'inventory_reset_restock',
    description:
      'Reset/undo active restock additions on an Inventory product, reverting its stock count prior to those restocks.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Product name whose active restocks should be reset.',
        },
      },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'inventory_delete_product',
    description:
      'Delete a product from Inventory and the POS catalog. Requires confirmed=true after asking the user for confirmation.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Product name to delete from Inventory.',
        },
        confirmed: {
          type: 'boolean',
          description: 'True only after the user explicitly confirmed deleting this product.',
        },
      },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'sales_query_records',
    description:
      'Search, filter, and summarize sales transactions by timeframe, order number (e.g. "#1048"), or payment method.',
    parameters: {
      type: 'object',
      properties: {
        timeframe: {
          type: 'string',
          enum: ['today', '7d', '30d', 'year'],
          description: 'Sales timeframe filter.',
        },
        order_query: {
          type: 'string',
          description: 'Optional order number search (e.g. "1048" or "#1048").',
        },
        payment_filter: {
          type: 'string',
          enum: ['all', 'card', 'cash', 'transfer', 'store_credit', 'split'],
          description: 'Optional payment method filter.',
        },
        navigate: {
          type: 'boolean',
          description: 'Set true to switch to the Sales screen and apply these filters.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'sales_refund_order',
    description:
      'Refund a paid sale by order number (e.g. "#1048"). Requires confirmed=true; if confirmed is false, returns order details and asks the user to confirm the refund.',
    parameters: {
      type: 'object',
      properties: {
        order_number: {
          type: 'string',
          description: 'Order number to refund (e.g. "#1048" or "1048").',
        },
        restock: {
          type: 'boolean',
          description: 'Whether to return items back to inventory stock (defaults to true).',
        },
        confirmed: {
          type: 'boolean',
          description: 'True only after the user explicitly confirmed refunding this order.',
        },
      },
      required: ['order_number'],
    },
  },
  {
    type: 'function',
    name: 'tasks_list',
    description:
      'List tasks on Maya Tasks board across Backlog, To Do, In Progress, and For Review.',
    parameters: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          enum: ['all', 'backlog', 'todo', 'in_progress', 'for_review'],
          description: 'Optional column filter.',
        },
        navigate: {
          type: 'boolean',
          description: 'Set true to also switch to the Tasks screen.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'tasks_create',
    description: 'Create a new task card on the Maya Tasks board.',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Short actionable task title.',
        },
        description: {
          type: 'string',
          description: 'Optional task notes or details.',
        },
        status: {
          type: 'string',
          enum: ['backlog', 'todo', 'in_progress', 'for_review'],
          description: 'Column for the task (defaults to "todo").',
        },
        priority: {
          type: 'string',
          enum: ['high', 'medium', 'low'],
          description: 'Task priority (defaults to "medium").',
        },
        due_date: {
          type: 'string',
          description: 'Optional due date in YYYY-MM-DD format.',
        },
      },
      required: ['title'],
    },
  },
  {
    type: 'function',
    name: 'tasks_move',
    description: 'Move an existing task card to another column (backlog, todo, in_progress, for_review).',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Task title or ID to move.',
        },
        status: {
          type: 'string',
          enum: ['backlog', 'todo', 'in_progress', 'for_review'],
          description: 'Destination column.',
        },
      },
      required: ['query', 'status'],
    },
  },
];
