import type { ChatToolBadge } from '@pos/shared/chat';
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
  readonly payload: Readonly<Record<string, unknown>>;
  readonly badge?: ChatToolBadge | undefined;
  readonly candidates?: readonly ProductCandidate[] | undefined;
}

export type ToolArgs = Readonly<Record<string, unknown>>;

export type AgentToolHandler = (
  ctx: AgentAppController,
  args: ToolArgs,
  now: Date,
) => AgentToolExecutionResult;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseJsonObject(raw: string): Result<Record<string, unknown>> {
  if (!raw.trim()) return ok({});
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : String(err);
    return fail('INVALID_INPUT', `Malformed tool arguments JSON: ${reason}`);
  }
  if (!isRecord(parsed)) {
    return fail('INVALID_INPUT', 'Tool arguments must be a JSON object');
  }
  return ok(parsed);
}

export function readString(args: ToolArgs, key: string): string | undefined {
  const value = args[key];
  return typeof value === 'string' ? value.trim() : undefined;
}

export function readNumber(args: ToolArgs, key: string): number | undefined {
  const value = args[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const num = Number(value);
    return Number.isFinite(num) ? num : undefined;
  }
  return undefined;
}

export function readBoolean(args: ToolArgs, key: string): boolean | undefined {
  const value = args[key];
  if (typeof value === 'boolean') return value;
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
