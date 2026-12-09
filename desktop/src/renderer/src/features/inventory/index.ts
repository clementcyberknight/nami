import { lazy } from 'react';

export {
  InventoryProvider,
  useInventory,
  type InventoryContextValue,
  type StockAdjustment,
} from './InventoryContext';

export {
  stockStatus,
  type InventoryHistoryEntry,
  type InventoryHistoryKind,
  type InventoryItem,
  type NewInventoryItem,
  type ResetRestockResult,
  type RestockItemInput,
  type StockStatus,
} from './types';

/** Loaded on demand to keep the startup bundle small. */
export const InventoryPage = lazy(async () => {
  const module = await import('./components/InventoryPage');

  return { default: module.InventoryPage };
});
