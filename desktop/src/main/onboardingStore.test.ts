import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { saveOnboardingInputSchema } from '@pos/shared/onboarding';
import { createLogger } from './logger';
import { createOnboardingStore } from './onboardingStore';

describe('saveOnboardingInputSchema', () => {
  it('accepts valid restaurant onboarding input and trims whitespace', () => {
    const result = saveOnboardingInputSchema.safeParse({
      businessName: '  Harbor Bistro  ',
      ownerName: '  Maya Chen ',
      revenueBand: '50K_TO_150K',
      teamSizeBand: 'GROWING_6_15',
    });

    expect(result.success).toBe(true);

    if (result.success) {
      expect(result.data.businessName).toBe('Harbor Bistro');
      expect(result.data.ownerName).toBe('Maya Chen');
    }
  });

  it('rejects short business names and invalid revenue bands', () => {
    const result = saveOnboardingInputSchema.safeParse({
      businessName: 'A',
      ownerName: 'Maya Chen',
      revenueBand: 'INVALID',
      teamSizeBand: 'SOLO',
    });

    expect(result.success).toBe(false);
  });
});

describe('createOnboardingStore', () => {
  let tempDir = '';

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'pos-onboarding-'));
  });

  afterEach(async () => {
    if (tempDir.length > 0) {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('returns null when no profile has been saved yet', async () => {
    const store = createOnboardingStore(join(tempDir, 'profile.json'), createLogger('test'));
    expect(await store.load()).toBeNull();
  });

  it('persists, reloads, and resets an onboarding profile', async () => {
    const store = createOnboardingStore(join(tempDir, 'profile.json'), createLogger('test'));

    const saved = await store.save({
      businessName: 'Harbor Bistro',
      ownerName: 'Maya Chen',
      revenueBand: '50K_TO_150K',
      teamSizeBand: 'GROWING_6_15',
    });

    expect(saved.businessName).toBe('Harbor Bistro');
    expect(await store.load()).toEqual(saved);

    expect(await store.reset()).toBe(true);
    expect(await store.load()).toBeNull();
  });

  it('returns null if the stored file is corrupted', async () => {
    const filePath = join(tempDir, 'profile.json');
    await writeFile(filePath, '{"businessName": 123}', 'utf8');
    const store = createOnboardingStore(filePath, createLogger('test'));
    expect(await store.load()).toBeNull();
  });
});
