import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveAppStoragePaths } from './dataPaths';

describe('resolveAppStoragePaths', () => {
  it('defaults dataDir to <repoRoot>/data in dev even when launched from the desktop workspace', () => {
    const repoRoot = resolve('/workspace/intuition');

    const fromRoot = resolveAppStoragePaths({
      isPackaged: false,
      cwd: repoRoot,
      userDataDir: resolve('/appdata/Maya'),
    });

    const fromDesktop = resolveAppStoragePaths({
      isPackaged: false,
      cwd: join(repoRoot, 'desktop'),
      userDataDir: resolve('/appdata/Maya'),
    });

    expect(fromRoot.dataDir).toBe(join(repoRoot, 'data'));
    expect(fromDesktop.dataDir).toBe(join(repoRoot, 'data'));
    expect(fromDesktop.sqliteDbPath).toBe(join(repoRoot, 'data', 'pos.sqlite'));
    expect(fromDesktop.relateMemoryPath).toBe(join(repoRoot, 'data', 'memory.rl'));
  });

  it('defaults dataDir to <userDataDir>/data in packaged builds', () => {
    const userDataDir = resolve('/appdata/Maya');

    const paths = resolveAppStoragePaths({
      isPackaged: true,
      cwd: resolve('/Program Files/Maya'),
      userDataDir,
    });

    expect(paths.dataDir).toBe(join(userDataDir, 'data'));
    expect(paths.onboardingProfilePath).toBe(join(userDataDir, 'onboarding-profile.json'));
    expect(paths.voiceSettingsPath).toBe(join(userDataDir, 'voice-agent-settings.json'));
    expect(paths.aiSettingsPath).toBe(join(userDataDir, 'ai-sdk-settings.json'));
  });
});
