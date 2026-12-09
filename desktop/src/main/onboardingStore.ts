import { rm } from 'node:fs/promises';
import {
  onboardingProfileSchema,
  type OnboardingProfile,
  type SaveOnboardingInput,
} from '@pos/shared/onboarding';
import { readValidatedJsonFile, writeJsonFileAtomic } from './jsonFileStore';
import { describeError, type Logger } from './logger';

export interface OnboardingStore {
  readonly load: () => Promise<OnboardingProfile | null>;
  readonly save: (input: SaveOnboardingInput) => Promise<OnboardingProfile>;
  readonly reset: () => Promise<boolean>;
}

/**
 * Persists the restaurant's onboarding profile locally as a validated JSON file.
 * Atomic write (tmp + rename) prevents partial writes if power drops.
 */
export function createOnboardingStore(filePath: string, logger: Logger): OnboardingStore {
  return {
    async load(): Promise<OnboardingProfile | null> {
      return readValidatedJsonFile(filePath, onboardingProfileSchema, logger, 'onboarding profile');
    },

    async save(input: SaveOnboardingInput): Promise<OnboardingProfile> {
      const profile: OnboardingProfile = {
        ...input,
        completedAt: new Date().toISOString(),
      };

      await writeJsonFileAtomic(filePath, onboardingProfileSchema, profile);

      return profile;
    },

    async reset(): Promise<boolean> {
      try {
        await rm(filePath, { force: true });

        return true;
      } catch (cause: unknown) {
        logger.error('Failed to reset onboarding profile', describeError(cause));

        return false;
      }
    },
  };
}
