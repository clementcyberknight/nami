import { useCallback, useEffect, useState } from 'react';
import type { OnboardingProfile, SaveOnboardingInput } from '@pos/shared/onboarding';

export type OnboardingLoadState =
  | { readonly status: 'loading' }
  | { readonly status: 'needs_onboarding' }
  | { readonly status: 'saving'; readonly businessName: string }
  | { readonly status: 'ready'; readonly profile: OnboardingProfile }
  | { readonly status: 'error'; readonly message: string };

export interface UseOnboardingResult {
  readonly state: OnboardingLoadState;
  readonly isDemoSeeded: boolean;
  readonly saveError: string | null;
  readonly submitProfile: (input: SaveOnboardingInput) => Promise<void>;
  readonly resetProfile: () => Promise<void>;
  readonly retryLoad: () => void;
}

/** Minimum skeleton display duration (ms) when saving so the workspace transition feels composed rather than flashing. */
const PROVISIONING_SKELETON_MS = 450;

export function useOnboarding(): UseOnboardingResult {
  const [state, setState] = useState<OnboardingLoadState>({ status: 'loading' });
  const [isDemoSeeded, setIsDemoSeeded] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    const lifecycle = { active: true };

    void (async () => {
      try {
        const [result, infoRes] = await Promise.all([
          window.posDesktop.getOnboardingProfile(),
          window.posDesktop.getAppInfo(),
        ]);

        if (!lifecycle.active) return;

        if (infoRes.ok) {
          setIsDemoSeeded(infoRes.data.isDemoSeeded);
        }

        if (!result.ok) {
          setState({ status: 'error', message: result.error.message });

          return;
        }

        setState(
          result.data === null
            ? { status: 'needs_onboarding' }
            : { status: 'ready', profile: result.data },
        );
      } catch (cause: unknown) {
        if (!lifecycle.active) return;
        setState({
          status: 'error',
          message: cause instanceof Error ? cause.message : 'Unable to load workspace profile',
        });
      }
    })();

    return () => {
      lifecycle.active = false;
    };
  }, [reloadToken]);

  const submitProfile = useCallback(async (input: SaveOnboardingInput): Promise<void> => {
    setSaveError(null);
    setState({ status: 'saving', businessName: input.businessName });

    try {
      const [result] = await Promise.all([
        window.posDesktop.saveOnboardingProfile(input),
        wait(PROVISIONING_SKELETON_MS),
      ]);

      if (!result.ok) {
        setSaveError(result.error.message);
        setState({ status: 'needs_onboarding' });

        return;
      }

      setState({ status: 'ready', profile: result.data });
    } catch (err: unknown) {
      setSaveError(err instanceof Error ? err.message : 'Could not save your restaurant profile');
      setState({ status: 'needs_onboarding' });
    }
  }, []);

  const resetProfile = useCallback(async (): Promise<void> => {
    setState({ status: 'loading' });
    setSaveError(null);
    const result = await window.posDesktop.resetOnboardingProfile();

    if (!result.ok) {
      setState({ status: 'error', message: result.error.message });

      return;
    }

    setState({ status: 'needs_onboarding' });
  }, []);

  const retryLoad = useCallback((): void => {
    setState({ status: 'loading' });
    setReloadToken((n) => n + 1);
  }, []);

  return { state, isDemoSeeded, saveError, submitProfile, resetProfile, retryLoad };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
