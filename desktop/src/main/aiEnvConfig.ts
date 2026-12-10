import type { ResolvedAiConfig } from '@pos/shared/aiAgent';

function nonEmptyEnv(raw: string | undefined): string | null {
  const trimmed = raw?.trim() ?? '';

  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Resolves AI Chat provider credentials exclusively from the project `.env` environment.
 */
export function resolveAiEnvConfig(): ResolvedAiConfig {
  return {
    preferredProvider: 'auto',
    deepseekModel: nonEmptyEnv(process.env.DEEPSEEK_MODEL) ?? 'deepseek-chat',
    openaiModel: nonEmptyEnv(process.env.OPENAI_MODEL) ?? 'gpt-4o-mini',
    deepseekApiKey: nonEmptyEnv(process.env.DEEPSEEK_API_KEY),
    openaiApiKey: nonEmptyEnv(process.env.OPENAI_API_KEY),
  };
}
