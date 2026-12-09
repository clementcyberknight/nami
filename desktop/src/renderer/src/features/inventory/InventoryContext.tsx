import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { getSampleInventory } from './sampleData';
import type { InventoryItem, NewInventoryItem } from './types';

export interface StockAdjustment {
  readonly itemId: string;
  readonly quantity: number;
}

export interface InventoryContextValue {
  readonly items: readonly InventoryItem[];
  readonly addItem: (item: NewInventoryItem) => void;
  readonly deductStock: (deductions: readonly StockAdjustment[]) => void;
  readonly restoreStock: (additions: readonly StockAdjustment[]) => void;
}

const InventoryContext = createContext<InventoryContextValue | null>(null);

export function InventoryProvider({ children }: { readonly children: ReactNode }) {
  const [items, setItems] = useState<readonly InventoryItem[]>(() => getSampleInventory(new Date()));

  const addItem = useCallback((item: NewInventoryItem): void => {
    setItems((current) => [{ ...item, id: crypto.randomUUID() }, ...current]);
  }, []);

  const deductStock = useCallback((deductions: readonly StockAdjustment[]): void => {
    const byId = new Map<string, number>();
    for (const entry of deductions) {
      byId.set(entry.itemId, (byId.get(entry.itemId) ?? 0) + entry.quantity);
    }
    setItems((current) =>
      current.map((item) => {
        const used = byId.get(item.id);
        if (used === undefined) return item;
        return { ...item, quantity: Math.max(0, item.quantity - used) };
      }),
    );
  }, []);

  const restoreStock = useCallback((additions: readonly StockAdjustment[]): void => {
    const byId = new Map<string, number>();
    for (const entry of additions) {
      byId.set(entry.itemId, (byId.get(entry.itemId) ?? 0) + entry.quantity);
    }
    setItems((current) =>
      current.map((item) => {
        const added = byId.get(item.id);
        if (added === undefined) return item;
        return { ...item, quantity: item.quantity + added };
      }),
    );
  }, []);

  const value = useMemo<InventoryContextValue>(
    () => ({ items, addItem, deductStock, restoreStock }),
    [items, addItem, deductStock, restoreStock],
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
