import { Skeleton } from '@/components/base/skeleton/skeleton';

/** Shown while a table page's code loads: stat row over a table card. */
export function TablePageSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col gap-4 p-6">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} shape="rect" className="h-[132px] w-full rounded-2xl" />
        ))}
      </div>
      <Skeleton shape="rect" className="h-96 w-full rounded-2xl" />
    </div>
  );
}
