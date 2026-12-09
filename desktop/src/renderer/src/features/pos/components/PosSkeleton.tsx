import { Skeleton } from '@/components/base/skeleton/skeleton';

/** Skeleton mirroring the two-pane POS screen (product catalog + order panel). */
export function PosSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading POS" className="flex h-full w-full flex-col lg:flex-row">
      <div className="flex min-w-0 flex-1 flex-col gap-4 p-5">
        <Skeleton shape="rect" className="h-9 w-full rounded-2lg" />
        <div className="flex gap-1.5">
          {[0, 1, 2, 3, 4].map((index) => (
            <Skeleton key={index} shape="rect" className="h-7 w-18 rounded-lg" />
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5">
          {[0, 1, 2, 3, 4, 5, 6, 7].map((index) => (
            <Skeleton key={index} shape="rect" className="h-52 w-full rounded-2xl" />
          ))}
        </div>
      </div>

      <div className="flex w-full shrink-0 flex-col justify-between border-t border-separator-border p-4 lg:w-[372px] lg:border-s lg:border-t-0 xl:w-[396px]">
        <Skeleton shape="text" className="h-5 w-24" />
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2">
            {[0, 1, 2, 3].map((index) => (
              <Skeleton key={index} shape="rect" className="h-9 w-full rounded-2lg" />
            ))}
          </div>
          <Skeleton shape="rect" className="h-16 w-full rounded-xl" />
          <Skeleton shape="rect" className="h-10 w-full rounded-xl" />
        </div>
      </div>
    </div>
  );
}
