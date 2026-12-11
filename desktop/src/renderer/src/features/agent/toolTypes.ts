import type { ChatToolBadge } from '@pos/shared/chat';
import {
  booleanSchema,
  finiteNumberSchema,
  jsonObjectSchema,
  stringSchema,
  type JsonObject,
  type LogContext,
} from '@pos/shared/json';
import type { MemoryBriefing } from '@pos/shared/memory';
import { parseMajorToMinor } from '@pos/shared/money';
import { fail, ok, type Result } from '@pos/shared/result';
import type { InventoryContextValue } from '@/features/inventory';
import type { StoreOperationsContextValue } from '@/features/operations/StoreOperationsContext';
import type { PosCartContextValue } from '@/features/pos/PosCartContext';
import type { NavigationContextValue } from '@/features/shell/NavigationContext';
import type { TasksContextValue } from '@/features/tasks/TasksContext';
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  type TaskPriority,
  type TaskStatus,
} from '@/features/tasks/types';
import { TIMEFRAMES, type Timeframe } from '@/lib/timeframe';
import type { ProductCandidate } from './candidates';

export const MAYA_TOOL_NAMES = [
  'navigate_to_page',
  'get_dashboard_summary',
  'search_products',
  'pos_add_item',
  'pos_set_quantity',
  'pos_remove_item',
  'pos_clear_cart',
  'pos_get_cart',
  'pos_set_customer',
  'pos_set_payment_method',
  'pos_open_split_payment',
  'pos_set_split_payment',
  'pos_complete_sale',
  'pos_print_receipt',
  'pos_start_new_sale',
  'pos_dismiss_receipt',
  'pos_open_shift',
  'pos_close_shift',
  'pos_set_tax_rate',
  'inventory_get_summary',
  'inventory_add_product',
  'inventory_restock_product',
  'inventory_set_stock',
  'inventory_get_product_history',
  'inventory_reset_restock',
  'inventory_delete_product',
  'sales_query_records',
  'sales_refund_order',
  'tasks_list',
  'tasks_create',
  'tasks_move',
] as const;

export type MayaToolName = (typeof MAYA_TOOL_NAMES)[number];

export function isMayaToolName(name: string): name is MayaToolName {
  return MAYA_TOOL_NAMES.some((candidate) => candidate === name);
}

export interface AgentAppController {
  readonly navigation: NavigationContextValue;
  readonly inventory: InventoryContextValue;
  readonly operations: StoreOperationsContextValue;
  readonly posCart: PosCartContextValue;
  readonly tasks: TasksContextValue;
  readonly pendingCandidates: readonly ProductCandidate[];
  readonly setPendingCandidates: (candidates: readonly ProductCandidate[]) => void;
  readonly memoryBriefing?: MemoryBriefing | null;
  readonly now?: () => Date;
}

export interface AgentToolExecutionResult {
  readonly ok: boolean;
  readonly message: string;
  readonly payload: LogContext;
  readonly badge?: ChatToolBadge | undefined;
  readonly candidates?: readonly ProductCandidate[] | undefined;
}

export type ToolArgs = JsonObject;

export type AgentToolHandler = (
  ctx: AgentAppController,
  args: ToolArgs,
  now: Date,
) => AgentToolExecutionResult;

export function parseJsonObject(raw: string): Result<JsonObject> {
  if (!raw.trim()) return ok({});
  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch (cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);

    return fail('INVALID_INPUT', `Malformed tool arguments JSON: ${reason}`);
  }

  const validated = jsonObjectSchema.safeParse(parsed);

  if (!validated.success) {
    return fail('INVALID_INPUT', 'Tool arguments must be a JSON object');
  }

  return ok(validated.data);
}

export function readString(args: ToolArgs, key: string): string | undefined {
  const parsed = stringSchema.safeParse(args[key]);

  return parsed.success ? parsed.data.trim() : undefined;
}

export function readNumber(args: ToolArgs, key: string): number | undefined {
  const value = args[key];
  const parsedNum = finiteNumberSchema.safeParse(value);

  if (parsedNum.success) return parsedNum.data;
  const parsedStr = stringSchema.safeParse(value);

  if (parsedStr.success && parsedStr.data.trim() !== '') {
    const num = Number(parsedStr.data);

    return Number.isFinite(num) ? num : undefined;
  }

  return undefined;
}

export function readBoolean(args: ToolArgs, key: string): boolean | undefined {
  const value = args[key];
  const parsedBool = booleanSchema.safeParse(value);

  if (parsedBool.success) return parsedBool.data;

  if (value === 'true') return true;

  if (value === 'false') return false;

  return undefined;
}

export function isTimeframe(value: string | undefined): value is Timeframe {
  return value !== undefined && TIMEFRAMES.some((tf) => tf === value);
}

export function isTaskStatus(value: string | undefined): value is TaskStatus {
  return value !== undefined && TASK_STATUSES.some((st) => st === value);
}

export function isTaskPriority(value: string | undefined): value is TaskPriority {
  return value !== undefined && TASK_PRIORITIES.some((pr) => pr === value);
}

export function makeBadge(label: string, tone: ChatToolBadge['tone'] = 'neutral'): ChatToolBadge {
  return { id: crypto.randomUUID(), label, tone };
}

export function dollarsToMinor(amountDollars: number | undefined): number {
  if (amountDollars === undefined || !Number.isFinite(amountDollars) || amountDollars < 0) {
    return 0;
  }

  return parseMajorToMinor(amountDollars.toFixed(2)) ?? Math.round(amountDollars * 100);
}
