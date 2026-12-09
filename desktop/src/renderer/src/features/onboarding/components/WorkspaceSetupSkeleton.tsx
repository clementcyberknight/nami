import { ProgressBar } from '@/components/base/progress/progress';
import { Skeleton, SkeletonText } from '@/components/base/skeleton/skeleton';
import { MayaLogo } from '@/ui/MayaLogo';

interface WorkspaceSetupSkeletonProps {
  readonly businessName: string;
}

/** Skeleton loading state shown while saving the onboarding profile. */
export function WorkspaceSetupSkeleton({ businessName }: WorkspaceSetupSkeletonProps) {
  return (
    <main
      aria-busy="true"
      aria-label="Setting up Maya"
      className="flex min-h-screen w-full flex-col items-center justify-center bg-background-full px-6 py-10"
    >
      <section className="onboarding-stagger flex w-full max-w-[480px] flex-col gap-6">
        <div className="flex items-center gap-2.5">
          <MayaLogo />
          <span className="font-display text-title-3-semibold tracking-tight text-text-primary">
            Maya
          </span>
        </div>

        <h1 className="truncate text-title-2-semibold text-text-primary">
          Setting up {businessName}
        </h1>

        <ProgressBar aria-label="Preparing workspace" isIndeterminate />

        <div className="grid grid-cols-2 gap-3">
          <Skeleton shape="rect" className="h-16 w-full" />
          <Skeleton shape="rect" className="h-16 w-full" />
        </div>
        <SkeletonText lines={2} lineClassName="h-3.5" />
      </section>
    </main>
  );
}
