import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { z } from 'zod';
import { useNavigation } from '@/features/shell/NavigationContext';
import { createRendererLogger, describeError } from '@/lib/logger';
import { getSampleInventory } from './sampleData';
import type {
  InventoryHistoryEntry,
  InventoryItem,
  NewInventoryItem,
  ResetRestockResult,
  RestockItemInput,
  SetStockCountInput,
} from './types';

const logger = createRendererLogger('inventory-store');

function inventoryStorageKey(isDemoSeeded: boolean): string {
  return isDemoSeeded ? 'nami.inventory.seeded.v1' : 'nami.inventory.live.v1';
}

const persistedInventorySchema = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      sku: z.string(),
      barcode: z.string().nullable(),
      name: z.string(),
      category: z.string(),
      priceCents: z.number().int(),
      quantity: z.number().int(),
      unit: z.string(),
      reorderLevel: z.number().int(),
      expiresOn: z.string().nullable(),
      imageUrl: z.string().nullable(),
    }),
  ),
  history: z.array(
    z.object({
      id: z.string(),
      itemId: z.string(),
      kind: z.enum(['initial', 'restock', 'recount', 'restock_reset', 'sale', 'refund']),
      quantityDelta: z.number().int(),
      previousQuantity: z.number().int(),
      resultingQuantity: z.number().int(),
      note: z.string(),
      createdAt: z.string(),
      resettable: z.boolean(),
    }),
  ),
});

interface InitialInventoryState {
  readonly items: readonly InventoryItem[];
  readonly history: readonly InventoryHistoryEntry[];
}

function loadInitialInventoryState(isDemoSeeded: boolean): InitialInventoryState {
  try {
    const raw = window.localStorage.getItem(inventoryStorageKey(isDemoSeeded));

    if (raw !== null) {
      const parsedJson: unknown = JSON.parse(raw);
      const parsed = persistedInventorySchema.safeParse(parsedJson);

      if (parsed.success) {
        return parsed.data;
      }
    }
  } catch (err: unknown) {
    logger.warn('Failed reading persisted inventory state', describeError(err));
  }

  if (!isDemoSeeded) {
    return { items: [], history: [] };
  }

  const now = new Date();
  const seededItems = getSampleInventory(now);

  return {
    items: seededItems,
    history: seedInitialHistory(seededItems, now),
  };
}

export interface StockAdjustment {
  readonly itemId: string;
  readonly quantity: number;
}

export interface InventoryContextValue {
  readonly items: readonly InventoryItem[];
  readonly history: readonly InventoryHistoryEntry[];
  readonly historyModalItemId: string | null;
  readonly setHistoryModalItemId: (itemId: string | null) => void;
  readonly getItemHistory: (itemId: string) => readonly InventoryHistoryEntry[];
  readonly addItem: (item: NewInventoryItem) => void;
  readonly restockItem: (input: RestockItemInput) => boolean;
  readonly setStockCount: (input: SetStockCountInput) => boolean;
  readonly resetRestock: (itemId: string, entryId?: string) => ResetRestockResult;
  readonly deleteItem: (itemId: string) => boolean;
  readonly deductStock: (deductions: readonly StockAdjustment[]) => void;
  readonly restoreStock: (additions: readonly StockAdjustment[]) => void;
}

const InventoryContext = createContext<InventoryContextValue | null>(null);

function seedInitialHistory(
  seededItems: readonly InventoryItem[],
  now: Date,
): readonly InventoryHistoryEntry[] {
  const createdIso = new Date(now.getTime() - 2 * 3_600_000).toISOString();

  return seededItems.map((item) => ({
    id: `hist-init-${item.id}`,
    itemId: item.id,
    kind: 'initial',
    quantityDelta: item.quantity,
    previousQuantity: 0,
    resultingQuantity: item.quantity,
    note: 'Opening inventory count',
    createdAt: createdIso,
    resettable: false,
  }));
}

function generateFallbackSku(category: string, name: string): string {
  const prefix =
    category
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 3)
      .toUpperCase() ||
    name
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 3)
      .toUpperCase() ||
    'SKU';

  const suffix = String(Math.floor(100 + Math.random() * 900));

  return `${prefix}-${suffix}`;
}

export function InventoryProvider({ children }: { readonly children: ReactNode }) {
  const { isDemoSeeded } = useNavigation();
  const [initialSeed] = useState(() => loadInitialInventoryState(isDemoSeeded));

  const [items, setItems] = useState<readonly InventoryItem[]>(initialSeed.items);
  const [history, setHistory] = useState<readonly InventoryHistoryEntry[]>(initialSeed.history);
  const [historyModalItemId, setHistoryModalItemId] = useState<string | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        inventoryStorageKey(isDemoSeeded),
        JSON.stringify({ items, history }),
      );
    } catch (err: unknown) {
      logger.warn('Failed saving inventory state', describeError(err));
    }
  }, [isDemoSeeded, items, history]);

  const getItemHistory = useCallback(
    (itemId: string): readonly InventoryHistoryEntry[] =>
      history.filter((entry) => entry.itemId === itemId),
    [history],
  );

  const addItem = useCallback((item: NewInventoryItem): void => {
    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    const normalizedSku =
      item.sku !== undefined && item.sku.trim() !== ''
        ? item.sku.trim().toUpperCase()
        : generateFallbackSku(item.category, item.name);

    const normalizedBarcode =
      item.barcode !== undefined && item.barcode !== null && item.barcode.trim() !== ''
        ? item.barcode.trim()
        : null;

    const created: InventoryItem = {
      ...item,
      id,
      sku: normalizedSku,
      barcode: normalizedBarcode,
    };

    const entry: InventoryHistoryEntry = {
      id: crypto.randomUUID(),
      itemId: id,
      kind: 'initial',
      quantityDelta: item.quantity,
      previousQuantity: 0,
      resultingQuantity: item.quantity,
      note: 'Product created',
      createdAt: nowIso,
      resettable: false,
    };

    setItems((current) => [created, ...current]);
    setHistory((current) => [entry, ...current]);
  }, []);

  const restockItem = useCallback(
    (input: RestockItemInput): boolean => {
      const qty = Math.trunc(input.quantity);

      if (!Number.isFinite(qty) || qty <= 0) return false;
      const target = items.find((item) => item.id === input.itemId);

      if (target === undefined) return false;

      const previousQuantity = target.quantity;
      const resultingQuantity = previousQuantity + qty;

      const nextExpiresOn =
        input.expiresOn !== undefined ? input.expiresOn : target.expiresOn;

      const cleanNote = input.note?.trim() ?? '';

      const entry: InventoryHistoryEntry = {
        id: crypto.randomUUID(),
        itemId: target.id,
        kind: 'restock',
        quantityDelta: qty,
        previousQuantity,
        resultingQuantity,
        note: cleanNote !== '' ? cleanNote : 'Stock replenishment',
        createdAt: new Date().toISOString(),
        resettable: true,
      };

      setItems((current) =>
        current.map((item) =>
          item.id === target.id
            ? { ...item, quantity: resultingQuantity, expiresOn: nextExpiresOn }
            : item,
        ),
      );
      setHistory((current) => [entry, ...current]);

      return true;
    },
    [items],
  );

  const setStockCount = useCallback(
    (input: SetStockCountInput): boolean => {
      const nextQty = Math.trunc(input.quantity);

      if (!Number.isFinite(nextQty) || nextQty < 0) return false;
      const target = items.find((item) => item.id === input.itemId);

      if (target === undefined) return false;

      const previousQuantity = target.quantity;
      const delta = nextQty - previousQuantity;

      const nextExpiresOn =
        input.expiresOn !== undefined ? input.expiresOn : target.expiresOn;

      const cleanNote = input.note?.trim() ?? '';

      const entry: InventoryHistoryEntry = {
        id: crypto.randomUUID(),
        itemId: target.id,
        kind: 'recount',
        quantityDelta: delta,
        previousQuantity,
        resultingQuantity: nextQty,
        note: cleanNote !== '' ? cleanNote : 'Physical stock recount',
        createdAt: new Date().toISOString(),
        resettable: false,
      };

      setItems((current) =>
        current.map((item) =>
          item.id === target.id
            ? { ...item, quantity: nextQty, expiresOn: nextExpiresOn }
            : item,
        ),
      );
      setHistory((current) => [entry, ...current]);

      return true;
    },
    [items],
  );

  const resetRestock = useCallback(
    (itemId: string, entryId?: string): ResetRestockResult => {
      const target = items.find((item) => item.id === itemId);

      if (target === undefined) {
        return {
          ok: false,
          revertedQuantity: 0,
          resultingQuantity: 0,
          reason: 'Product was not found in Inventory.',
        };
      }

      const matchingEntries = history.filter(
        (entry) =>
          entry.itemId === itemId &&
          entry.kind === 'restock' &&
          entry.resettable &&
          (entryId === undefined || entry.id === entryId),
      );

      if (matchingEntries.length === 0) {
        return {
          ok: false,
          revertedQuantity: 0,
          resultingQuantity: target.quantity,
          reason: `No active restock entries to reset for ${target.name}.`,
        };
      }

      const totalToRevert = matchingEntries.reduce(
        (sum, entry) => sum + Math.max(0, entry.quantityDelta),
        0,
      );

      const previousQuantity = target.quantity;
      const resultingQuantity = Math.max(0, previousQuantity - totalToRevert);
      const revertedQuantity = previousQuantity - resultingQuantity;
      const resetIds = new Set(matchingEntries.map((entry) => entry.id));

      const resetEntry: InventoryHistoryEntry = {
        id: crypto.randomUUID(),
        itemId: target.id,
        kind: 'restock_reset',
        quantityDelta: -revertedQuantity,
        previousQuantity,
        resultingQuantity,
        note:
          matchingEntries.length === 1
            ? 'Reset restock entry'
            : `Reset ${String(matchingEntries.length)} restock entries`,
        createdAt: new Date().toISOString(),
        resettable: false,
      };

      setItems((current) =>
        current.map((item) =>
          item.id === target.id ? { ...item, quantity: resultingQuantity } : item,
        ),
      );
      setHistory((current) => [
        resetEntry,
        ...current.map((entry) =>
          resetIds.has(entry.id) ? { ...entry, resettable: false } : entry,
        ),
      ]);

      return {
        ok: true,
        revertedQuantity,
        resultingQuantity,
      };
    },
    [items, history],
  );

  const deleteItem = useCallback(
    (itemId: string): boolean => {
      const exists = items.some((item) => item.id === itemId);

      if (!exists) return false;
      setItems((current) => current.filter((item) => item.id !== itemId));
      setHistory((current) => current.filter((entry) => entry.itemId !== itemId));
      setHistoryModalItemId((current) => (current === itemId ? null : current));

      return true;
    },
    [items],
  );

  const deductStock = useCallback(
    (deductions: readonly StockAdjustment[]): void => {
      const byId = new Map<string, number>();

      for (const entry of deductions) {
        if (entry.quantity > 0) {
          byId.set(entry.itemId, (byId.get(entry.itemId) ?? 0) + entry.quantity);
        }
      }

      if (byId.size === 0) return;

      const nowIso = new Date().toISOString();
      const newEntries: InventoryHistoryEntry[] = [];

      for (const item of items) {
        const used = byId.get(item.id);

        if (used === undefined) continue;
        const resulting = Math.max(0, item.quantity - used);
        newEntries.push({
          id: crypto.randomUUID(),
          itemId: item.id,
          kind: 'sale',
          quantityDelta: -(item.quantity - resulting),
          previousQuantity: item.quantity,
          resultingQuantity: resulting,
          note: 'POS order sale',
          createdAt: nowIso,
          resettable: false,
        });
      }

      setItems((current) =>
        current.map((item) => {
          const used = byId.get(item.id);

          if (used === undefined) return item;

          return { ...item, quantity: Math.max(0, item.quantity - used) };
        }),
      );

      if (newEntries.length > 0) {
        setHistory((current) => [...newEntries, ...current]);
      }
    },
    [items],
  );

  const restoreStock = useCallback(
    (additions: readonly StockAdjustment[]): void => {
      const byId = new Map<string, number>();

      for (const entry of additions) {
        if (entry.quantity > 0) {
          byId.set(entry.itemId, (byId.get(entry.itemId) ?? 0) + entry.quantity);
        }
      }

      if (byId.size === 0) return;

      const nowIso = new Date().toISOString();
      const newEntries: InventoryHistoryEntry[] = [];

      for (const item of items) {
        const added = byId.get(item.id);

        if (added === undefined) continue;
        newEntries.push({
          id: crypto.randomUUID(),
          itemId: item.id,
          kind: 'refund',
          quantityDelta: added,
          previousQuantity: item.quantity,
          resultingQuantity: item.quantity + added,
          note: 'Order refund restock',
          createdAt: nowIso,
          resettable: false,
        });
      }

      setItems((current) =>
        current.map((item) => {
          const added = byId.get(item.id);

          if (added === undefined) return item;

          return { ...item, quantity: item.quantity + added };
        }),
      );

      if (newEntries.length > 0) {
        setHistory((current) => [...newEntries, ...current]);
      }
    },
    [items],
  );

  const value = useMemo<InventoryContextValue>(
    () => ({
      items,
      history,
      historyModalItemId,
      setHistoryModalItemId,
      getItemHistory,
      addItem,
      restockItem,
      setStockCount,
      resetRestock,
      deleteItem,
      deductStock,
      restoreStock,
    }),
    [
      items,
      history,
      historyModalItemId,
      getItemHistory,
      addItem,
      restockItem,
      setStockCount,
      resetRestock,
      deleteItem,
      deductStock,
      restoreStock,
    ],
  );

  return <InventoryContext.Provider value={value}>{children}</InventoryContext.Provider>;
}

export function useInventory(): InventoryContextValue {
  const context = useContext(InventoryContext);

  if (context === null) {
    throw new Error('useInventory must be used inside an InventoryProvider');
  }

  return context;
}
