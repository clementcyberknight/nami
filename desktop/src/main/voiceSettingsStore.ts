import { z } from 'zod';
import {
  zoomThinkProviderSchema,
  zoomVoiceIdSchema,
  type SaveVoiceAgentSettingsInput,
  type VoiceAgentSettings,
  type ZoomThinkProvider,
  type ZoomVoiceId,
} from '@pos/shared/voiceAgent';
import {
  readValidatedJsonFile,
  resolveSecretUpdate,
  writeJsonFileAtomic,
} from './jsonFileStore';
import type { Logger } from './logger';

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

    return (
      stored ?? {
        ...DEFAULT_PERSISTED,
        voice: readEnvDefaultVoice(logger),
      }
    );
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

      const nextZoomKey = resolveSecretUpdate(
        current.zoomApiKey,
        input.zoomApiKey,
        input.clearZoomApiKey,
      );

      const nextProviderKey = resolveSecretUpdate(
        current.providerApiKey,
        input.providerApiKey,
        input.clearProviderApiKey,
      );

      const next: PersistedVoiceSettings = {
        voice: input.voice,
        providerType: input.providerType,
        providerModel: input.providerType === 'zoom' ? 'gemma-4' : input.providerModel,
      };

      if (nextZoomKey !== undefined) next.zoomApiKey = nextZoomKey;

      if (nextProviderKey !== undefined) next.providerApiKey = nextProviderKey;

      await writeJsonFileAtomic(filePath, persistedSettingsSchema, next);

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
