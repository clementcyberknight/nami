import { z } from 'zod';
import {
  zoomVoiceIdSchema,
  type SaveVoiceAgentSettingsInput,
  type VoiceAgentSettings,
  type ZoomThinkProvider,
  type ZoomVoiceId,
} from '@pos/shared/voiceAgent';
import { readValidatedJsonFile, writeJsonFileAtomic } from './jsonFileStore';
import type { Logger } from './logger';

const persistedSettingsSchema = z.object({
  voice: zoomVoiceIdSchema,
});

type PersistedVoiceSettings = z.infer<typeof persistedSettingsSchema>;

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
    const stored = await readValidatedJsonFile(
      filePath,
      persistedSettingsSchema,
      logger,
      'voice settings',
    );

    return stored ?? { voice: readEnvDefaultVoice(logger) };
  };

  const toPublicSettings = (persisted: PersistedVoiceSettings): VoiceAgentSettings => ({
    voice: persisted.voice,
    isConfigured: readEnvZoomApiKey() !== null,
  });

  return {
    async getSettings(): Promise<VoiceAgentSettings> {
      return toPublicSettings(await loadPersisted());
    },

    async saveSettings(input: SaveVoiceAgentSettingsInput): Promise<VoiceAgentSettings> {
      const next: PersistedVoiceSettings = { voice: input.voice };
      await writeJsonFileAtomic(filePath, persistedSettingsSchema, next);

      return toPublicSettings(next);
    },

    async resolveCredentials(): Promise<ResolvedVoiceCredentials> {
      const persisted = await loadPersisted();

      return {
        apiKey: readEnvZoomApiKey(),
        voice: persisted.voice,
        providerType: 'zoom',
        providerModel: 'gemma-4',
        providerApiKey: null,
      };
    },
  };
}
