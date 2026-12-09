import type {
  AgentAppSnapshot,
  AgentUiAction,
  SnapshotInventoryItem,
} from '@pos/shared/aiAgent';
import type { ChatToolBadge, ChatToolStep } from '@pos/shared/chat';
import { minorToDecimalString, parseMajorToMinor } from '@pos/shared/money';
import type { RelateMemoryClient } from '../../memory/relateClient';

export interface CoreToolHooks {
  readonly onStep: (step: ChatToolStep, badge?: ChatToolBadge) => void;
  readonly onUiAction: (action: AgentUiAction) => void;
}

export interface CoreToolContext {
  readonly snap: AgentAppSnapshot;
  readonly hooks: CoreToolHooks;
  readonly relateMemory: RelateMemoryClient | undefined;
  readonly nextId: (name: string) => string;
  readonly recalcCart: () => void;
}

export interface ProductLookupResult {
  readonly exact: SnapshotInventoryItem | null;
  readonly matches: SnapshotInventoryItem[];
}

export function usd(cents: number): string {
  return `$${minorToDecimalString(cents)}`;
}

export function dollarsToCents(dollars: number): number {
  if (!Number.isFinite(dollars) || dollars < 0) return 0;

  return parseMajorToMinor(dollars.toFixed(2)) ?? Math.round(dollars * 100);
}

export function badge(label: string, tone: ChatToolBadge['tone'] = 'neutral'): ChatToolBadge {
  return { id: crypto.randomUUID(), label, tone };
}

export function findProduct(
  items: readonly SnapshotInventoryItem[],
  query: string,
): ProductLookupResult {
  const needle = query.trim().toLowerCase().replace(/s$/, '');

  if (!needle) return { exact: null, matches: [] };

  for (const item of items) {
    const norm = item.name.toLowerCase().replace(/s$/, '');

    if (norm === needle || item.name.toLowerCase() === query.trim().toLowerCase()) {
      return { exact: item, matches: [item] };
    }
  }

  const tokens = needle.split(/\s+/).filter((t) => t.length > 1);

  const matches = items.filter((item) => {
    const hay = `${item.name.toLowerCase()} ${item.category.toLowerCase()}`;

    return hay.includes(needle) || (tokens.length > 0 && tokens.every((t) => hay.includes(t)));
  });

  return { exact: matches.length === 1 ? (matches[0] ?? null) : null, matches };
}
