import { Skeleton } from '@/components/base/skeleton/skeleton';

/** Skeleton mirroring the two-column onboarding layout. */
export function OnboardingSkeleton() {
  return (
    <main
      aria-busy="true"
      aria-label="Loading"
      className="flex min-h-screen w-full items-center justify-center bg-background-full px-6 pb-16"
    >
      <div className="grid w-full max-w-[730px] grid-cols-1 gap-8 sm:grid-cols-[1fr_348px] sm:gap-0">
        <div className="flex flex-col gap-2">
          <Skeleton shape="text" className="h-6 w-28" />
          <Skeleton shape="text" className="h-6 w-56" />
        </div>

        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-1.5">
            <Skeleton shape="text" className="h-3 w-32" />
            <Skeleton shape="rect" className="h-9 w-full rounded-2lg" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Skeleton shape="text" className="h-3 w-40" />
            <Skeleton shape="rect" className="h-9 w-full rounded-2lg" />
          </div>
          <Skeleton shape="rect" className="h-10 w-full rounded-lg" />
          <Skeleton shape="rect" className="h-8 w-[74px] rounded-xl" />
        </div>
      </div>
    </main>
  );
}
