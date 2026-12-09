import { lazy } from 'react';

export { PosSkeleton } from './components/PosSkeleton';

/** Loaded on demand to keep the startup bundle small. */
export const PosPage = lazy(async () => {
  const module = await import('./components/PosPage');
  return { default: module.PosPage };
});
