import { basename, join, resolve } from 'node:path';

export interface AppStoragePaths {
  readonly dataDir: string;
  readonly sqliteDbPath: string;
  readonly relateMemoryPath: string;
  readonly onboardingProfilePath: string;
  readonly voiceSettingsPath: string;
  readonly aiSettingsPath: string;
}

export interface ResolveAppStoragePathsOptions {
  readonly isPackaged: boolean;
  readonly cwd: string;
  readonly userDataDir: string;
}

/**
 * Resolves Maya's default local storage paths in code without requiring `.env` entries:
 * - Dev runs (`!isPackaged`): `<repoRoot>/data` (`./data/pos.sqlite`, `./data/memory.rl`).
 * - Packaged builds (`isPackaged`): `<userDataDir>/data`.
 */
export function resolveAppStoragePaths({
  isPackaged,
  cwd,
  userDataDir,
}: ResolveAppStoragePathsOptions): AppStoragePaths {
  const repoRoot = basename(cwd).toLowerCase() === 'desktop' ? resolve(cwd, '..') : resolve(cwd);
  const dataDir = isPackaged ? join(userDataDir, 'data') : join(repoRoot, 'data');

  return {
    dataDir,
    sqliteDbPath: join(dataDir, 'pos.sqlite'),
    relateMemoryPath: join(dataDir, 'memory.rl'),
    onboardingProfilePath: join(userDataDir, 'onboarding-profile.json'),
    voiceSettingsPath: join(userDataDir, 'voice-agent-settings.json'),
    aiSettingsPath: join(userDataDir, 'ai-sdk-settings.json'),
  };
}
