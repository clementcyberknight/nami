import { z } from 'zod';
import { chatToolBadgeSchema, chatToolStepSchema } from './chat.ts';
import {
  memoryCommandResultSchema,
  memoryCommandSchema,
  proactiveReminderEventSchema,
} from './memory.ts';

export const AI_PROVIDER_IDS = ['auto', 'ollama', 'deepseek', 'openai', 'local'] as const;

export type AiProviderId = (typeof AI_PROVIDER_IDS)[number];

export const aiProviderIdSchema = z.enum(AI_PROVIDER_IDS);

export interface AiModelOption {
  readonly id: AiProviderId;
  readonly name: string;
  readonly subtitle: string;
  readonly defaultModel: string;
}

export const AI_MODEL_OPTIONS: readonly AiModelOption[] = [
  {
    id: 'auto',
    name: 'Nami',
    subtitle: 'AI SDK (Auto-selects configured model)',
    defaultModel: 'auto',
  },
  {
    id: 'ollama',
    name: 'Local Ollama (Offline)',
    subtitle: '127.0.0.1:11434 · qwen2.5:3b / llama3.2',
    defaultModel: 'qwen2.5:3b',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek Chat',
    subtitle: 'AI SDK · deepseek-chat',
    defaultModel: 'deepseek-chat',
  },
  {
    id: 'openai',
    name: 'OpenAI GPT-4o Mini',
    subtitle: 'AI SDK · gpt-4o-mini',
    defaultModel: 'gpt-4o-mini',
  },
  {
    id: 'local',
    name: 'Nami Instant',
    subtitle: 'Zero-latency built-in deterministic tools',
    defaultModel: 'instant',
  },
];

export const aiSdkSettingsSchema = z.object({
  preferredProvider: aiProviderIdSchema,
  ollamaBaseUrl: z.string().min(1),
  ollamaModel: z.string().min(1),
  deepseekModel: z.string().min(1),
  openaiModel: z.string().min(1),
  hasDeepseekKey: z.boolean(),
  hasOpenaiKey: z.boolean(),
  maskedDeepseekKey: z.string().nullable(),
  maskedOpenaiKey: z.string().nullable(),
});

export type AiSdkSettings = z.infer<typeof aiSdkSettingsSchema>;

export const saveAiSdkSettingsInputSchema = z.object({
  preferredProvider: aiProviderIdSchema,
  ollamaBaseUrl: z.string().trim().min(1).max(300),
  ollamaModel: z.string().trim().min(1).max(120),
  deepseekModel: z.string().trim().min(1).max(120),
  openaiModel: z.string().trim().min(1).max(120),
  deepseekApiKey: z.string().trim().max(4096).optional(),
  clearDeepseekApiKey: z.boolean().optional(),
  openaiApiKey: z.string().trim().max(4096).optional(),
  clearOpenaiApiKey: z.boolean().optional(),
});

export type SaveAiSdkSettingsInput = z.infer<typeof saveAiSdkSettingsInputSchema>;

// ---- Live App Snapshot passed to Core AI SDK Tools ----

export const snapshotInventoryItemSchema = z.object({
  id: z.string(),
  sku: z.string().optional(),
  barcode: z.string().nullable().optional(),
  name: z.string(),
  category: z.string(),
  priceCents: z.number().int(),
  quantity: z.number().int(),
  unit: z.string(),
  reorderLevel: z.number().int(),
  expiresOn: z.string().nullable(),
});

export type SnapshotInventoryItem = z.infer<typeof snapshotInventoryItemSchema>;

export const INVENTORY_HISTORY_KINDS = [
  'initial',
  'restock',
  'restock_reset',
  'sale',
  'refund',
] as const;

export type InventoryHistoryKind = (typeof INVENTORY_HISTORY_KINDS)[number];

export const inventoryHistoryKindSchema = z.enum(INVENTORY_HISTORY_KINDS);

export const snapshotInventoryHistoryEntrySchema = z.object({
  id: z.string(),
  itemId: z.string(),
  kind: inventoryHistoryKindSchema,
  quantityDelta: z.number().int(),
  previousQuantity: z.number().int(),
  resultingQuantity: z.number().int(),
  note: z.string(),
  createdAt: z.string(),
  resettable: z.boolean(),
});

export type SnapshotInventoryHistoryEntry = z.infer<typeof snapshotInventoryHistoryEntrySchema>;

export const snapshotCartLineSchema = z.object({
  itemId: z.string(),
  name: z.string(),
  unitPriceCents: z.number().int(),
  quantity: z.number().int(),
  maxStock: z.number().int(),
});

export const snapshotSplitBreakdownSchema = z.object({
  cash: z.number().int(),
  transfer: z.number().int(),
  card: z.number().int(),
  store_credit: z.number().int(),
});

export const snapshotSaleSchema = z.object({
  id: z.string(),
  orderNumber: z.string(),
  soldAt: z.string(),
  itemCount: z.number().int(),
  payment: z.enum(['card', 'cash', 'transfer', 'store_credit', 'split']),
  status: z.enum(['paid', 'refunded']),
  totalCents: z.number().int(),
});

export type SnapshotSale = z.infer<typeof snapshotSaleSchema>;

export const snapshotTaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  status: z.enum(['backlog', 'todo', 'in_progress', 'for_review']),
  priority: z.enum(['high', 'medium', 'low']),
  dueDate: z.string().nullable(),
});

export const snapshotDashboardCategorySchema = z.object({
  category: z.string(),
  currentCents: z.number().int(),
  previousCents: z.number().int(),
});

export const snapshotTopProductSchema = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string(),
  unitsSold: z.number().int(),
  revenueCents: z.number().int(),
});

export const snapshotExpiringSchema = z.object({
  id: z.string(),
  name: z.string(),
  quantity: z.string(),
  daysLeft: z.number().int(),
});

export const agentAppSnapshotSchema = z.object({
  businessName: z.string(),
  ownerName: z.string(),
  activePage: z.enum(['chat', 'dashboard', 'inventory', 'pos', 'sales', 'tasks']),
  taxRateBps: z.number().int(),
  shiftOpen: z.boolean(),
  openingCashCents: z.number().int(),
  shiftOrderCount: z.number().int(),
  shiftGrossCents: z.number().int(),
  shiftCashCents: z.number().int(),
  shiftNonCashCents: z.number().int(),
  shiftExpectedDrawerCents: z.number().int(),
  posCartLines: z.array(snapshotCartLineSchema),
  posSubtotalCents: z.number().int(),
  posTaxCents: z.number().int(),
  posTotalCents: z.number().int(),
  posPayment: z.enum(['cash', 'transfer', 'card', 'store_credit', 'split']),
  posSplitBreakdown: snapshotSplitBreakdownSchema.nullable(),
  hasCompletedReceipt: z.boolean(),
  lastReceiptOrderNumber: z.string().nullable(),
  inventory: z.array(snapshotInventoryItemSchema),
  inventoryHistory: z.array(snapshotInventoryHistoryEntrySchema),
  sales: z.array(snapshotSaleSchema),
  tasks: z.array(snapshotTaskSchema),
  dashboard: z.object({
    timeframe: z.enum(['today', '7d', '30d', 'year']),
    revenueCents: z.number().int(),
    previousRevenueCents: z.number().int(),
    orders: z.number().int(),
    previousOrders: z.number().int(),
    itemsSold: z.number().int(),
    previousItemsSold: z.number().int(),
    categories: z.array(snapshotDashboardCategorySchema),
    topProducts: z.array(snapshotTopProductSchema),
    expiring: z.array(snapshotExpiringSchema),
  }),
});

export type AgentAppSnapshot = z.infer<typeof agentAppSnapshotSchema>;

// ---- Typed UI Mutation Actions emitted by Core AI SDK Tools ----

export const agentUiActionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('navigate'),
    page: z.enum(['chat', 'dashboard', 'inventory', 'pos', 'sales', 'tasks']),
    openSettings: z.boolean().optional(),
  }),
  z.object({
    kind: z.literal('set_dashboard_timeframe'),
    timeframe: z.enum(['today', '7d', '30d', 'year']),
  }),
  z.object({
    kind: z.literal('pos_add_item'),
    itemId: z.string(),
    quantity: z.number().int().min(1),
  }),
  z.object({
    kind: z.literal('pos_set_quantity'),
    itemId: z.string(),
    quantity: z.number().int().min(0),
  }),
  z.object({
    kind: z.literal('pos_remove_item'),
    itemId: z.string(),
  }),
  z.object({ kind: z.literal('pos_clear_cart') }),
  z.object({
    kind: z.literal('pos_set_payment'),
    method: z.enum(['cash', 'transfer', 'card', 'store_credit']),
  }),
  z.object({ kind: z.literal('pos_open_split_modal') }),
  z.object({
    kind: z.literal('pos_set_split'),
    breakdown: snapshotSplitBreakdownSchema,
  }),
  z.object({ kind: z.literal('pos_complete_sale') }),
  z.object({ kind: z.literal('pos_print_receipt') }),
  z.object({ kind: z.literal('pos_start_new_sale') }),
  z.object({
    kind: z.literal('pos_open_shift'),
    openingCashCents: z.number().int().min(0),
  }),
  z.object({ kind: z.literal('pos_close_shift') }),
  z.object({
    kind: z.literal('pos_set_tax_rate'),
    taxRateBps: z.number().int().min(0).max(5_000),
  }),
  z.object({
    kind: z.literal('inventory_add_product'),
    name: z.string(),
    category: z.string(),
    priceCents: z.number().int().min(0),
    quantity: z.number().int().min(0),
    unit: z.string(),
    reorderLevel: z.number().int().min(0),
    expiresOn: z.string().nullable(),
  }),
  z.object({
    kind: z.literal('inventory_restock_product'),
    itemId: z.string(),
    quantity: z.number().int().min(1),
    expiresOn: z.string().nullable().optional(),
    note: z.string().optional(),
  }),
  z.object({
    kind: z.literal('inventory_reset_restock'),
    itemId: z.string(),
    entryId: z.string().optional(),
  }),
  z.object({
    kind: z.literal('inventory_delete_product'),
    itemId: z.string(),
  }),
  z.object({
    kind: z.literal('inventory_open_history'),
    itemId: z.string(),
  }),
  z.object({
    kind: z.literal('set_sales_filters'),
    timeframe: z.enum(['today', '7d', '30d', 'year']).optional(),
    paymentFilter: z.enum(['all', 'card', 'cash', 'transfer', 'store_credit', 'split']).optional(),
    orderQuery: z.string().optional(),
  }),
  z.object({
    kind: z.literal('sales_refund_order'),
    saleId: z.string(),
    restock: z.boolean(),
  }),
  z.object({
    kind: z.literal('tasks_create'),
    title: z.string(),
    description: z.string(),
    status: z.enum(['backlog', 'todo', 'in_progress', 'for_review']),
    priority: z.enum(['high', 'medium', 'low']),
    dueDate: z.string().nullable(),
  }),
  z.object({
    kind: z.literal('tasks_move'),
    taskId: z.string(),
    status: z.enum(['backlog', 'todo', 'in_progress', 'for_review']),
  }),
]);

export type AgentUiAction = z.infer<typeof agentUiActionSchema>;

export const agentHistoryTurnSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string(),
});

export const agentRunChatInputSchema = z.object({
  requestId: z.string().min(1).max(128),
  providerOverride: aiProviderIdSchema.optional(),
  prompt: z.string().trim().min(1).max(6_000),
  history: z.array(agentHistoryTurnSchema).max(48),
  snapshot: agentAppSnapshotSchema,
});

export type AgentRunChatInput = z.infer<typeof agentRunChatInputSchema>;

export const agentCancelChatInputSchema = z.object({
  requestId: z.string().min(1).max(128),
});

export type AgentCancelChatInput = z.infer<typeof agentCancelChatInputSchema>;

export const agentChatStreamEventSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('turn_started'),
    requestId: z.string(),
    providerUsed: z.string(),
  }),
  z.object({
    kind: z.literal('tool_step'),
    requestId: z.string(),
    step: chatToolStepSchema,
    badge: chatToolBadgeSchema.optional(),
  }),
  z.object({
    kind: z.literal('ui_action'),
    requestId: z.string(),
    action: agentUiActionSchema,
  }),
  z.object({
    kind: z.literal('reasoning_delta'),
    requestId: z.string(),
    delta: z.string(),
  }),
  z.object({
    kind: z.literal('text_delta'),
    requestId: z.string(),
    delta: z.string(),
  }),
  z.object({
    kind: z.literal('turn_completed'),
    requestId: z.string(),
    fullText: z.string(),
  }),
  z.object({
    kind: z.literal('turn_error'),
    requestId: z.string(),
    message: z.string(),
  }),
]);

export type AgentChatStreamEvent = z.infer<typeof agentChatStreamEventSchema>;

// ---- Main <-> Core utilityProcess Message Schemas ----

export const mainToCoreMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('run_chat'),
    input: agentRunChatInputSchema,
    resolvedConfig: z.object({
      preferredProvider: aiProviderIdSchema,
      ollamaBaseUrl: z.string(),
      ollamaModel: z.string(),
      deepseekModel: z.string(),
      openaiModel: z.string(),
      deepseekApiKey: z.string().nullable(),
      openaiApiKey: z.string().nullable(),
    }),
  }),
  z.object({
    type: z.literal('cancel_chat'),
    requestId: z.string(),
  }),
  z.object({
    type: z.literal('memory_command'),
    requestId: z.string(),
    command: memoryCommandSchema,
    resolvedConfig: z
      .object({
        preferredProvider: aiProviderIdSchema,
        ollamaBaseUrl: z.string(),
        ollamaModel: z.string(),
        deepseekModel: z.string(),
        openaiModel: z.string(),
        deepseekApiKey: z.string().nullable(),
        openaiApiKey: z.string().nullable(),
      })
      .optional(),
  }),
  z.object({
    type: z.literal('shutdown'),
  }),
]);

export type MainToCoreMessage = z.infer<typeof mainToCoreMessageSchema>;

export const coreToMainMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('ready'),
  }),
  z.object({
    type: z.literal('stream_event'),
    event: agentChatStreamEventSchema,
  }),
  z.object({
    type: z.literal('memory_result'),
    requestId: z.string(),
    result: memoryCommandResultSchema,
  }),
  z.object({
    type: z.literal('memory_error'),
    requestId: z.string(),
    message: z.string(),
  }),
  z.object({
    type: z.literal('reminder_due'),
    payload: proactiveReminderEventSchema,
  }),
  z.object({
    type: z.literal('shutdown_ack'),
  }),
]);

export type CoreToMainMessage = z.infer<typeof coreToMainMessageSchema>;
