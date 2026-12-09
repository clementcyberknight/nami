import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import {
  onboardingProfileSchema,
  type OnboardingProfile,
  type SaveOnboardingInput,
} from '@pos/shared/onboarding';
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
      try {
        const raw = await readFile(filePath, 'utf8');
        const parsedJson: unknown = JSON.parse(raw);
        const result = onboardingProfileSchema.safeParse(parsedJson);
        if (!result.success) {
          logger.warn('Stored onboarding profile failed validation; ignoring');
          return null;
        }
        return result.data;
      } catch (err: unknown) {
        if (isNotFoundError(err)) {
          return null;
        }
        logger.error('Failed to read onboarding profile', describeError(err));
        return null;
      }
    },

    async save(input: SaveOnboardingInput): Promise<OnboardingProfile> {
      const profile: OnboardingProfile = {
        ...input,
        completedAt: new Date().toISOString(),
      };
      await mkdir(dirname(filePath), { recursive: true });
      const tempPath = `${filePath}.tmp`;
      await writeFile(tempPath, JSON.stringify(profile, null, 2), 'utf8');
      await rename(tempPath, filePath);
      return profile;
    },

    async reset(): Promise<boolean> {
      try {
        await rm(filePath, { force: true });
        return true;
      } catch (err: unknown) {
        logger.error('Failed to reset onboarding profile', describeError(err));
        return false;
      }
    },
  };
}

function isNotFoundError(err: unknown): boolean {
  return err instanceof Error && 'code' in err && err.code === 'ENOENT';
}
