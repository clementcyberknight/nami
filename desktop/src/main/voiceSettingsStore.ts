import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import {
  zoomThinkProviderSchema,
  zoomVoiceIdSchema,
  type SaveVoiceAgentSettingsInput,
  type VoiceAgentSettings,
  type ZoomThinkProvider,
  type ZoomVoiceId,
} from '@pos/shared/voiceAgent';
import { describeError, type Logger } from './logger';

const persistedSettingsSchema = z.object({
  voice: zoomVoiceIdSchema,
  providerType: zoomThinkProviderSchema,
  providerModel: z.string().min(1),
  zoomApiKey: z.string().optional(),
  providerApiKey: z.string().optional(),
});
type PersistedVoiceSettings = z.infer<typeof persistedSettingsSchema>;

const DEFAULT_PERSISTED: PersistedVoiceSettings = {
  voice: 'jenna',
  providerType: 'zoom',
  providerModel: 'gemma-4',
};

export interface ResolvedVoiceCredentials {
  readonly apiKey: string | null;
  readonly voice: ZoomVoiceId;
  readonly providerType: ZoomThinkProvider;
  readonly providerModel: string;
  readonly providerApiKey: string | null;
}

export interface VoiceSettingsStore {
  readonly getSettings: () => Promise<VoiceAgentSettings>;
  readonly saveSettings: (input: SaveVoiceAgentSettingsInput) => Promise<VoiceAgentSettings>;
  readonly resolveCredentials: () => Promise<ResolvedVoiceCredentials>;
}

function readEnvZoomApiKey(): string | null {
  const keys = ['ZOOM_API_KEY', 'ZOOM_AI_API_KEY', 'ZOOM_VOICE_API'] as const;
  for (const name of keys) {
    const raw = process.env[name]?.trim();
    if (raw !== undefined && raw !== '') {
      return raw;
    }
  }
  return null;
}

function maskSecret(secret: string | null): string | null {
  if (secret === null || secret.length === 0) return null;
  if (secret.length <= 6) return '••••••';
  return `••••••••${secret.slice(-4)}`;
}

function isNotFoundError(err: unknown): boolean {
  return err instanceof Error && 'code' in err && err.code === 'ENOENT';
}

function readEnvDefaultVoice(logger: Logger): ZoomVoiceId {
  const raw = (process.env.ZOOM_VOICE_AGENT_VOICE ?? process.env.ZOOM_TTS_VOICE)?.trim();
  if (raw === undefined || raw === '') return 'jenna';
  const parsed = zoomVoiceIdSchema.safeParse(raw.toLowerCase());
  if (!parsed.success) {
    logger.warn('Ignoring unsupported Zoom voice in environment; falling back to jenna', {
      providedVoice: raw,
    });
    return 'jenna';
  }
  return parsed.data;
}

export function createVoiceSettingsStore(filePath: string, logger: Logger): VoiceSettingsStore {
  const loadPersisted = async (): Promise<PersistedVoiceSettings> => {
    const fallback: PersistedVoiceSettings = {
      ...DEFAULT_PERSISTED,
      voice: readEnvDefaultVoice(logger),
    };
    try {
      const raw = await readFile(filePath, 'utf8');
      const parsedJson: unknown = JSON.parse(raw);
      const result = persistedSettingsSchema.safeParse(parsedJson);
      if (!result.success) {
        logger.warn('Stored voice settings failed validation; reverting to defaults');
        return fallback;
      }
      return result.data;
    } catch (err: unknown) {
      if (!isNotFoundError(err)) {
        logger.error('Failed to read voice settings', describeError(err));
      }
      return fallback;
    }
  };

  const toPublicSettings = (persisted: PersistedVoiceSettings): VoiceAgentSettings => {
    const custom = persisted.zoomApiKey?.trim() ?? '';
    const envKey = readEnvZoomApiKey();
    const hasCustomKey = custom.length > 0;
    const hasEnvKey = envKey !== null;
    const activeSecret = hasCustomKey ? custom : envKey;
    return {
      voice: persisted.voice,
      providerType: persisted.providerType,
      providerModel: persisted.providerType === 'zoom' ? 'gemma-4' : persisted.providerModel,
      hasCustomKey,
      hasEnvKey,
      hasProviderKey: Boolean(persisted.providerApiKey?.trim()),
      isConfigured: hasCustomKey || hasEnvKey,
      maskedKey: maskSecret(activeSecret),
    };
  };

  return {
    async getSettings(): Promise<VoiceAgentSettings> {
      return toPublicSettings(await loadPersisted());
    },

    async saveSettings(input: SaveVoiceAgentSettingsInput): Promise<VoiceAgentSettings> {
      const current = await loadPersisted();
      let nextZoomKey = current.zoomApiKey;
      if (input.clearZoomApiKey === true) {
        nextZoomKey = undefined;
      } else if (input.zoomApiKey !== undefined && input.zoomApiKey.trim() !== '') {
        nextZoomKey = input.zoomApiKey.trim();
      }

      let nextProviderKey = current.providerApiKey;
      if (input.clearProviderApiKey === true) {
        nextProviderKey = undefined;
      } else if (input.providerApiKey !== undefined && input.providerApiKey.trim() !== '') {
        nextProviderKey = input.providerApiKey.trim();
      }

      const next: PersistedVoiceSettings = {
        voice: input.voice,
        providerType: input.providerType,
        providerModel: input.providerType === 'zoom' ? 'gemma-4' : input.providerModel,
        ...(nextZoomKey !== undefined ? { zoomApiKey: nextZoomKey } : {}),
        ...(nextProviderKey !== undefined ? { providerApiKey: nextProviderKey } : {}),
      };

      await mkdir(dirname(filePath), { recursive: true });
      const tempPath = `${filePath}.tmp`;
      await writeFile(tempPath, JSON.stringify(next, null, 2), 'utf8');
      await rename(tempPath, filePath);
      return toPublicSettings(next);
    },

    async resolveCredentials(): Promise<ResolvedVoiceCredentials> {
      const persisted = await loadPersisted();
      const custom = persisted.zoomApiKey?.trim() ?? '';
      const envKey = readEnvZoomApiKey();
      const providerKey = persisted.providerApiKey?.trim() ?? '';
      return {
        apiKey: custom.length > 0 ? custom : envKey,
        voice: persisted.voice,
        providerType: persisted.providerType,
        providerModel: persisted.providerType === 'zoom' ? 'gemma-4' : persisted.providerModel,
        providerApiKey: providerKey.length > 0 ? providerKey : null,
      };
    },
  };
}
