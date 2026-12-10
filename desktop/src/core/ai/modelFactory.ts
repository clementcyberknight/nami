import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';
import type { AiProviderId, ResolvedAiConfig } from '@pos/shared/aiAgent';

export type { ResolvedAiConfig };

export type SelectedModelEngine =
  | { readonly kind: 'ai_sdk'; readonly model: LanguageModel; readonly label: string }
  | { readonly kind: 'unconfigured'; readonly message: string };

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

/**
 * Selects the active Vercel AI SDK `LanguageModel` strictly from `.env` API keys
 * (`DEEPSEEK_API_KEY`, `OPENAI_API_KEY`). Returns `unconfigured` when missing.
 */
export function resolveLanguageModel(
  config: ResolvedAiConfig,
  override?: AiProviderId,
): SelectedModelEngine {
  const choice = override ?? config.preferredProvider;
  const deepseekKey = config.deepseekApiKey?.trim() ?? '';
  const openaiKey = config.openaiApiKey?.trim() ?? '';

  if (choice === 'deepseek') {
    return deepseekKey !== ''
      ? buildDeepseekModel(deepseekKey, config.deepseekModel)
      : {
          kind: 'unconfigured',
          message: 'Chat AI is unavailable because DEEPSEEK_API_KEY is not set in .env.',
        };
  }

  if (choice === 'openai') {
    return openaiKey !== ''
      ? buildOpenaiModel(openaiKey, config.openaiModel)
      : {
          kind: 'unconfigured',
          message: 'Chat AI is unavailable because OPENAI_API_KEY is not set in .env.',
        };
  }

  if (deepseekKey !== '') {
    return buildDeepseekModel(deepseekKey, config.deepseekModel);
  }

  if (openaiKey !== '') {
    return buildOpenaiModel(openaiKey, config.openaiModel);
  }

  return {
    kind: 'unconfigured',
    message:
      'Chat AI is unavailable because no API key (DEEPSEEK_API_KEY or OPENAI_API_KEY) is set in .env.',
  };
}
