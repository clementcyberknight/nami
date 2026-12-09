import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import {
  aiProviderIdSchema,
  type AiProviderId,
  type AiSdkSettings,
  type SaveAiSdkSettingsInput,
} from '@pos/shared/aiAgent';
import { describeError, type Logger } from './logger';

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

function isNotFoundError(err: unknown): boolean {
  return err instanceof Error && 'code' in err && err.code === 'ENOENT';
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

export function createAiSettingsStore(filePath: string, logger: Logger): AiSettingsStore {
  const loadPersisted = async (): Promise<PersistedAiSettings> => {
    const fallback = defaultPersisted();
    try {
      const raw = await readFile(filePath, 'utf8');
      const parsedJson: unknown = JSON.parse(raw);
      const validated = persistedAiSettingsSchema.safeParse(parsedJson);
      if (!validated.success) {
        logger.warn('Stored AI SDK settings failed validation; reverting to defaults');
        return fallback;
      }
      return validated.data;
    } catch (err: unknown) {
      if (!isNotFoundError(err)) {
        logger.error('Failed to read AI SDK settings', describeError(err));
      }
      return fallback;
    }
  };

  const resolveKeys = (persisted: PersistedAiSettings) => {
    const customDs = persisted.deepseekApiKey?.trim() ?? '';
    const envDs = process.env.DEEPSEEK_API_KEY?.trim() ?? '';
    const deepseek = customDs.length > 0 ? customDs : envDs.length > 0 ? envDs : null;

    const customOa = persisted.openaiApiKey?.trim() ?? '';
    const envOa = process.env.OPENAI_API_KEY?.trim() ?? '';
    const openai = customOa.length > 0 ? customOa : envOa.length > 0 ? envOa : null;

    return { deepseek, openai };
  };

  const toPublic = (persisted: PersistedAiSettings): AiSdkSettings => {
    const { deepseek, openai } = resolveKeys(persisted);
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
      let nextDs = current.deepseekApiKey;
      if (input.clearDeepseekApiKey === true) {
        nextDs = undefined;
      } else if (input.deepseekApiKey !== undefined && input.deepseekApiKey.trim() !== '') {
        nextDs = input.deepseekApiKey.trim();
      }

      let nextOa = current.openaiApiKey;
      if (input.clearOpenaiApiKey === true) {
        nextOa = undefined;
      } else if (input.openaiApiKey !== undefined && input.openaiApiKey.trim() !== '') {
        nextOa = input.openaiApiKey.trim();
      }

      const next: PersistedAiSettings = {
        preferredProvider: input.preferredProvider,
        ollamaBaseUrl: input.ollamaBaseUrl,
        ollamaModel: input.ollamaModel,
        deepseekModel: input.deepseekModel,
        openaiModel: input.openaiModel,
        ...(nextDs !== undefined ? { deepseekApiKey: nextDs } : {}),
        ...(nextOa !== undefined ? { openaiApiKey: nextOa } : {}),
      };

      await mkdir(dirname(filePath), { recursive: true });
      const tmp = `${filePath}.tmp`;
      await writeFile(tmp, JSON.stringify(next, null, 2), 'utf8');
      await rename(tmp, filePath);
      return toPublic(next);
    },

    async resolveRuntimeConfig(): Promise<ResolvedAiRuntimeConfig> {
      const persisted = await loadPersisted();
      const { deepseek, openai } = resolveKeys(persisted);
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
