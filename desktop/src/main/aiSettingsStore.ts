import { z } from 'zod';
import {
  aiProviderIdSchema,
  type AiProviderId,
  type AiSdkSettings,
  type SaveAiSdkSettingsInput,
} from '@pos/shared/aiAgent';
import {
  readValidatedJsonFile,
  resolveSecretUpdate,
  writeJsonFileAtomic,
} from './jsonFileStore';
import type { Logger } from './logger';

const persistedAiSettingsSchema = z.object({
  preferredProvider: aiProviderIdSchema,
  ollamaBaseUrl: z.string().min(1),
  ollamaModel: z.string().min(1),
  deepseekModel: z.string().min(1),
  openaiModel: z.string().min(1),
  deepseekApiKey: z.string().optional(),
  openaiApiKey: z.string().optional(),
});

type PersistedAiSettings = z.infer<typeof persistedAiSettingsSchema>;

export interface ResolvedAiRuntimeConfig {
  readonly preferredProvider: AiProviderId;
  readonly ollamaBaseUrl: string;
  readonly ollamaModel: string;
  readonly deepseekModel: string;
  readonly openaiModel: string;
  readonly deepseekApiKey: string | null;
  readonly openaiApiKey: string | null;
}

export interface AiSettingsStore {
  readonly getSettings: () => Promise<AiSdkSettings>;
  readonly saveSettings: (input: SaveAiSdkSettingsInput) => Promise<AiSdkSettings>;
  readonly resolveRuntimeConfig: () => Promise<ResolvedAiRuntimeConfig>;
}

function maskSecret(secret: string | null): string | null {
  if (secret === null || secret.length === 0) return null;

  if (secret.length <= 6) return '••••••';

  return `••••••••${secret.slice(-4)}`;
}

function nonEmptyEnv(raw: string | undefined): string | null {
  const trimmed = raw?.trim() ?? '';

  return trimmed.length > 0 ? trimmed : null;
}

function defaultPersisted(): PersistedAiSettings {
  return {
    preferredProvider: 'auto',
    ollamaBaseUrl: nonEmptyEnv(process.env.OLLAMA_BASE_URL) ?? 'http://127.0.0.1:11434/v1',
    ollamaModel: nonEmptyEnv(process.env.OLLAMA_MODEL) ?? 'qwen2.5:3b',
    deepseekModel: nonEmptyEnv(process.env.DEEPSEEK_MODEL) ?? 'deepseek-chat',
    openaiModel: nonEmptyEnv(process.env.OPENAI_MODEL) ?? 'gpt-4o-mini',
  };
}

interface ResolvedApiKeys {
  readonly deepseek: string | null;
  readonly openai: string | null;
}

function resolveApiKeys(persisted: PersistedAiSettings): ResolvedApiKeys {
  const customDs = persisted.deepseekApiKey?.trim() ?? '';
  const envDs = process.env.DEEPSEEK_API_KEY?.trim() ?? '';
  const deepseek = customDs.length > 0 ? customDs : envDs.length > 0 ? envDs : null;

  const customOa = persisted.openaiApiKey?.trim() ?? '';
  const envOa = process.env.OPENAI_API_KEY?.trim() ?? '';
  const openai = customOa.length > 0 ? customOa : envOa.length > 0 ? envOa : null;

  return { deepseek, openai };
}

export function createAiSettingsStore(filePath: string, logger: Logger): AiSettingsStore {
  const loadPersisted = async (): Promise<PersistedAiSettings> =>
    (await readValidatedJsonFile(
      filePath,
      persistedAiSettingsSchema,
      logger,
      'AI SDK settings',
    )) ?? defaultPersisted();

  const toPublic = (persisted: PersistedAiSettings): AiSdkSettings => {
    const { deepseek, openai } = resolveApiKeys(persisted);

    return {
      preferredProvider: persisted.preferredProvider,
      ollamaBaseUrl: persisted.ollamaBaseUrl,
      ollamaModel: persisted.ollamaModel,
      deepseekModel: persisted.deepseekModel,
      openaiModel: persisted.openaiModel,
      hasDeepseekKey: deepseek !== null,
      hasOpenaiKey: openai !== null,
      maskedDeepseekKey: maskSecret(deepseek),
      maskedOpenaiKey: maskSecret(openai),
    };
  };

  return {
    async getSettings(): Promise<AiSdkSettings> {
      return toPublic(await loadPersisted());
    },

    async saveSettings(input: SaveAiSdkSettingsInput): Promise<AiSdkSettings> {
      const current = await loadPersisted();

      const nextDs = resolveSecretUpdate(
        current.deepseekApiKey,
        input.deepseekApiKey,
        input.clearDeepseekApiKey,
      );

      const nextOa = resolveSecretUpdate(
        current.openaiApiKey,
        input.openaiApiKey,
        input.clearOpenaiApiKey,
      );

      const next: PersistedAiSettings = {
        preferredProvider: input.preferredProvider,
        ollamaBaseUrl: input.ollamaBaseUrl,
        ollamaModel: input.ollamaModel,
        deepseekModel: input.deepseekModel,
        openaiModel: input.openaiModel,
      };

      if (nextDs !== undefined) next.deepseekApiKey = nextDs;

      if (nextOa !== undefined) next.openaiApiKey = nextOa;

      await writeJsonFileAtomic(filePath, persistedAiSettingsSchema, next);

      return toPublic(next);
    },

    async resolveRuntimeConfig(): Promise<ResolvedAiRuntimeConfig> {
      const persisted = await loadPersisted();
      const { deepseek, openai } = resolveApiKeys(persisted);

      return {
        preferredProvider: persisted.preferredProvider,
        ollamaBaseUrl: persisted.ollamaBaseUrl,
        ollamaModel: persisted.ollamaModel,
        deepseekModel: persisted.deepseekModel,
        openaiModel: persisted.openaiModel,
        deepseekApiKey: deepseek,
        openaiApiKey: openai,
      };
    },
  };
}
