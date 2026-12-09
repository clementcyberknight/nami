import { lazy } from 'react';

export { InventoryProvider, useInventory } from './InventoryContext';
export type { InventoryItem, NewInventoryItem } from './types';

/** Loaded on demand to keep the startup bundle small. */
export const InventoryPage = lazy(async () => {
  const module = await import('./components/InventoryPage');
  return { default: module.InventoryPage };
});
