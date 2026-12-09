import { lazy } from 'react';

/** Loaded on demand to keep the startup bundle small. */
export const SalesPage = lazy(async () => {
  const module = await import('./components/SalesPage');

  return { default: module.SalesPage };
});
