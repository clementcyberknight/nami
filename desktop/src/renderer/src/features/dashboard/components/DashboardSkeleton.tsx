import { Skeleton } from '@/components/base/skeleton/skeleton';

/** Shown while the dashboard's chart code loads. Mirrors the page layout. */
export function DashboardSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading dashboard" className="flex flex-col gap-4 p-6">
      <div className="flex justify-end">
        <Skeleton shape="rect" className="h-9 w-40 rounded-2lg" />
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} shape="rect" className="h-[132px] w-full rounded-2xl" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[2fr_1fr]">
        <Skeleton shape="rect" className="h-[344px] w-full rounded-2xl" />
        <Skeleton shape="rect" className="h-[344px] w-full rounded-2xl" />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Skeleton shape="rect" className="h-72 w-full rounded-2xl" />
        <Skeleton shape="rect" className="h-72 w-full rounded-2xl" />
      </div>
    </div>
  );
}
