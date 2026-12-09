import { Skeleton } from '@/components/base/skeleton/skeleton';

export function ChatSkeleton() {
  return (
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col justify-between gap-6 p-6">
      <div className="flex flex-col gap-4 pt-6">
        <Skeleton className="h-8 w-56 rounded-xl" />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Skeleton className="h-16 w-full rounded-2xl" />
          <Skeleton className="h-16 w-full rounded-2xl" />
          <Skeleton className="h-16 w-full rounded-2xl" />
          <Skeleton className="h-16 w-full rounded-2xl" />
        </div>
      </div>
      <Skeleton className="h-20 w-full rounded-3xl" />
    </div>
  );
}
