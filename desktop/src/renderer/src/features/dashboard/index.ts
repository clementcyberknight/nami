import { lazy } from 'react';

export { DashboardSkeleton } from './components/DashboardSkeleton';

/** Loaded on demand so the chart library stays out of the startup bundle. */
export const DashboardPage = lazy(async () => {
  const module = await import('./components/DashboardPage');

  return { default: module.DashboardPage };
});
