import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import {
  MAX_WAKE_WORD_SAMPLES,
  MIN_WAKE_WORD_SAMPLES,
  WAKE_WORD_EMBEDDING_DIM,
  WAKE_WORD_EMBEDDING_WINDOWS,
  wakeWordSampleMetaSchema,
  wakeWordSensitivitySchema,
  type WakeWordSampleMeta,
  type WakeWordSensitivity,
  type WakeWordStatus,
} from '@pos/shared/wakeWord';
import { createCoreLogger, describeCoreError } from '../logger';

const logger = createCoreLogger('wake-word-store');

const storedSampleSchema = wakeWordSampleMetaSchema.extend({
  embedding: z
    .array(z.array(z.number()).length(WAKE_WORD_EMBEDDING_DIM))
    .length(WAKE_WORD_EMBEDDING_WINDOWS),
});

export type StoredWakeWordSample = z.infer<typeof storedSampleSchema>;

const storedWakeWordProfileSchema = z.object({
  version: z.literal(1),
  enabled: z.boolean(),
  sensitivity: wakeWordSensitivitySchema,
  samples: z.array(storedSampleSchema).max(MAX_WAKE_WORD_SAMPLES),
});

export type StoredWakeWordProfile = z.infer<typeof storedWakeWordProfileSchema>;

function createEmptyProfile(): StoredWakeWordProfile {
  return {
    version: 1,
    enabled: false,
    sensitivity: 'balanced',
    samples: [],
  };
}

export class WakeWordProfileStore {
  private readonly filePath: string;
  private cached: StoredWakeWordProfile | null = null;

  public constructor(filePath: string) {
    this.filePath = filePath;
  }

  public async load(): Promise<StoredWakeWordProfile> {
    if (this.cached !== null) return this.cached;

    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsedJson: unknown = JSON.parse(raw);
      const parsed = storedWakeWordProfileSchema.safeParse(parsedJson);

      if (parsed.success) {
        this.cached = parsed.data;

        return parsed.data;
      }

      logger.warn('Wake-word profile file failed schema validation; resetting to empty');
    } catch (err: unknown) {
      const isMissing = err instanceof Error && 'code' in err && err.code === 'ENOENT';

      if (!isMissing) {
        logger.warn('Failed reading wake-word profile file', describeCoreError(err));
      }
    }

    const fresh = createEmptyProfile();
    this.cached = fresh;

    return fresh;
  }

  public async save(profile: StoredWakeWordProfile): Promise<StoredWakeWordProfile> {
    const validated = storedWakeWordProfileSchema.parse(profile);
    await mkdir(dirname(this.filePath), { recursive: true });
    const tempPath = `${this.filePath}.${String(process.pid)}.tmp`;
    await writeFile(tempPath, `${JSON.stringify(validated, null, 2)}\n`, 'utf8');
    await rename(tempPath, this.filePath);
    this.cached = validated;

    return validated;
  }

  public async getStatus(): Promise<WakeWordStatus> {
    return this.toStatus(await this.load());
  }

  public async appendSample(sample: StoredWakeWordSample): Promise<WakeWordStatus> {
    const current = await this.load();

    const nextSamples =
      current.samples.length >= MAX_WAKE_WORD_SAMPLES
        ? [...current.samples.slice(1), sample]
        : [...current.samples, sample];

    // Auto-enable once the 8-sample baseline is reached!
    const autoEnable =
      nextSamples.length >= MIN_WAKE_WORD_SAMPLES &&
      current.samples.length < MIN_WAKE_WORD_SAMPLES
        ? true
        : current.enabled;

    const saved = await this.save({
      ...current,
      enabled: autoEnable,
      samples: nextSamples,
    });

    return this.toStatus(saved);
  }

  public async removeLastSample(): Promise<WakeWordStatus> {
    const current = await this.load();
    const nextSamples = current.samples.slice(0, -1);

    const saved = await this.save({
      ...current,
      enabled: nextSamples.length >= MIN_WAKE_WORD_SAMPLES ? current.enabled : false,
      samples: nextSamples,
    });

    return this.toStatus(saved);
  }

  public async clearSamples(): Promise<WakeWordStatus> {
    const current = await this.load();

    const saved = await this.save({
      ...current,
      enabled: false,
      samples: [],
    });

    return this.toStatus(saved);
  }

  public async updateSettings(params: {
    readonly enabled?: boolean | undefined;
    readonly sensitivity?: WakeWordSensitivity | undefined;
  }): Promise<WakeWordStatus> {
    const current = await this.load();
    const isReady = current.samples.length >= MIN_WAKE_WORD_SAMPLES;
    const requestedEnabled = params.enabled ?? current.enabled;

    const saved = await this.save({
      ...current,
      enabled: isReady ? requestedEnabled : false,
      sensitivity: params.sensitivity ?? current.sensitivity,
    });

    return this.toStatus(saved);
  }

  private toStatus(profile: StoredWakeWordProfile): WakeWordStatus {
    const isReady = profile.samples.length >= MIN_WAKE_WORD_SAMPLES;

    const sampleMeta: WakeWordSampleMeta[] = profile.samples.map((s) => ({
      id: s.id,
      speakerLabel: s.speakerLabel,
      createdAt: s.createdAt,
      durationMs: s.durationMs,
    }));

    return {
      enabled: isReady && profile.enabled,
      sensitivity: profile.sensitivity,
      sampleCount: profile.samples.length,
      minSamplesRequired: MIN_WAKE_WORD_SAMPLES,
      maxSamplesAllowed: MAX_WAKE_WORD_SAMPLES,
      isReady,
      samples: sampleMeta,
    };
  }
}
