import { useOnboarding } from '@/api/useOnboarding';
import { Button } from '@/components/base/buttons/button';
import {
  OnboardingFlow,
  OnboardingSkeleton,
  WorkspaceSetupSkeleton,
} from '@/features/onboarding';
import { AppShell } from '@/features/shell';
import { ResetIcon } from '@/ui/icons';

export function App() {
  const onboarding = useOnboarding();

  if (onboarding.state.status === 'loading') {
    return <OnboardingSkeleton />;
  }

  if (onboarding.state.status === 'saving') {
    return <WorkspaceSetupSkeleton businessName={onboarding.state.businessName} />;
  }

  if (onboarding.state.status === 'error') {
    return (
      <main className="flex min-h-screen w-full items-center justify-center bg-background-full px-6">
        <div className="flex w-full max-w-[420px] flex-col gap-4 rounded-3xl border border-border-button-default bg-background-primary-default p-6 shadow-xs">
          <h1 className="text-title-3-semibold text-text-primary">Could not load workspace</h1>
          <p className="text-body-regular text-text-secondary">{onboarding.state.message}</p>
          <div className="flex justify-end">
            <Button variant="primary" leadingIcon={ResetIcon} onClick={onboarding.retryLoad}>
              Try again
            </Button>
          </div>
        </div>
      </main>
    );
  }

  if (onboarding.state.status === 'ready') {
    return (
      <AppShell
        profile={onboarding.state.profile}
        isDemoSeeded={onboarding.isDemoSeeded}
      />
    );
  }

  return <OnboardingFlow saveError={onboarding.saveError} onSubmit={onboarding.submitProfile} />;
}
