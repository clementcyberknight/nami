import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';
import type { AiProviderId } from '@pos/shared/aiAgent';
import { createCoreLogger, describeCoreError } from '../logger';

const logger = createCoreLogger('model-factory');

export interface ResolvedAiConfig {
  readonly preferredProvider: AiProviderId;
  readonly ollamaBaseUrl: string;
  readonly ollamaModel: string;
  readonly deepseekModel: string;
  readonly openaiModel: string;
  readonly deepseekApiKey: string | null;
  readonly openaiApiKey: string | null;
}

export type SelectedModelEngine =
  | { readonly kind: 'ai_sdk'; readonly model: LanguageModel; readonly label: string }
  | { readonly kind: 'instant_fallback'; readonly label: string };

async function isOllamaReachable(baseUrl: string): Promise<boolean> {
  const cleanRoot = baseUrl.replace(/\/v1\/?$/, '').replace(/\/$/, '');

  try {
    const res = await fetch(`${cleanRoot}/api/tags`, {
      method: 'GET',
      signal: AbortSignal.timeout(650),
    });

    return res.ok;
  } catch (err: unknown) {
    logger.debug('Local Ollama runtime not reachable during probe', describeCoreError(err));

    return false;
  }
}

function buildDeepseekModel(apiKey: string, modelId: string): SelectedModelEngine {
  const provider = createOpenAICompatible({
    name: 'deepseek',
    baseURL: 'https://api.deepseek.com/v1',
    apiKey,
  });

  return {
    kind: 'ai_sdk',
    model: provider.chatModel(modelId),
    label: `DeepSeek (${modelId})`,
  };
}

function buildOpenaiModel(apiKey: string, modelId: string): SelectedModelEngine {
  const provider = createOpenAICompatible({
    name: 'openai',
    baseURL: 'https://api.openai.com/v1',
    apiKey,
  });

  return {
    kind: 'ai_sdk',
    model: provider.chatModel(modelId),
    label: `OpenAI (${modelId})`,
  };
}

function buildOllamaModel(baseUrl: string, modelId: string): SelectedModelEngine {
  const normalizedUrl = baseUrl.endsWith('/v1')
    ? baseUrl
    : `${baseUrl.replace(/\/$/, '')}/v1`;

  const provider = createOpenAICompatible({
    name: 'ollama',
    baseURL: normalizedUrl,
    apiKey: 'ollama',
  });

  return {
    kind: 'ai_sdk',
    model: provider.chatModel(modelId),
    label: `Local Ollama (${modelId})`,
  };
}

/**
 * Selects the active Vercel AI SDK `LanguageModel` based on user selection or configured keys,
 * falling back cleanly to the built-in instant engine when offline without Ollama.
 */
export async function resolveLanguageModel(
  config: ResolvedAiConfig,
  override?: AiProviderId,
): Promise<SelectedModelEngine> {
  const choice = override ?? config.preferredProvider;

  if (choice === 'local') {
    return { kind: 'instant_fallback', label: 'Nami Instant Engine' };
  }

  if (choice === 'deepseek') {
    if (config.deepseekApiKey !== null && config.deepseekApiKey.trim() !== '') {
      return buildDeepseekModel(config.deepseekApiKey, config.deepseekModel);
    }

    return { kind: 'instant_fallback', label: 'Nami Instant Engine (DeepSeek key unset)' };
  }

  if (choice === 'openai') {
    if (config.openaiApiKey !== null && config.openaiApiKey.trim() !== '') {
      return buildOpenaiModel(config.openaiApiKey, config.openaiModel);
    }

    return { kind: 'instant_fallback', label: 'Nami Instant Engine (OpenAI key unset)' };
  }

  if (choice === 'ollama') {
    if (await isOllamaReachable(config.ollamaBaseUrl)) {
      return buildOllamaModel(config.ollamaBaseUrl, config.ollamaModel);
    }

    return { kind: 'instant_fallback', label: 'Nami Instant Engine (Ollama offline)' };
  }

  // 'auto': DeepSeek -> OpenAI -> Local Ollama -> Instant Engine
  if (config.deepseekApiKey !== null && config.deepseekApiKey.trim() !== '') {
    return buildDeepseekModel(config.deepseekApiKey, config.deepseekModel);
  }

  if (config.openaiApiKey !== null && config.openaiApiKey.trim() !== '') {
    return buildOpenaiModel(config.openaiApiKey, config.openaiModel);
  }

  if (await isOllamaReachable(config.ollamaBaseUrl)) {
    return buildOllamaModel(config.ollamaBaseUrl, config.ollamaModel);
  }

  return { kind: 'instant_fallback', label: 'Nami Instant Engine' };
}
