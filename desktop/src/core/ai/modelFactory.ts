import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import type { AiProviderId } from "@pos/shared/aiAgent";
import { createCoreLogger, describeCoreError } from "../logger";

const logger = createCoreLogger("model-factory");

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
  | {
      readonly kind: "ai_sdk";
      readonly model: LanguageModel;
      readonly label: string;
    }
  | { readonly kind: "unconfigured"; readonly message: string };

async function isOllamaReachable(baseUrl: string): Promise<boolean> {
  const cleanRoot = baseUrl.replace(/\/v1\/?$/, "").replace(/\/$/, "");

  try {
    const res = await fetch(`${cleanRoot}/api/tags`, {
      method: "GET",
      signal: AbortSignal.timeout(650),
    });

    return res.ok;
  } catch (err: unknown) {
    logger.debug(
      "Local Ollama runtime not reachable during probe",
      describeCoreError(err),
    );

    return false;
  }
}

function buildDeepseekModel(
  apiKey: string,
  modelId: string,
): SelectedModelEngine {
  const provider = createOpenAICompatible({
    name: "deepseek",
    baseURL: "https://api.deepseek.com/v1",
    apiKey,
  });

  return {
    kind: "ai_sdk",
    model: provider.chatModel(modelId),
    label: `DeepSeek (${modelId})`,
  };
}

function buildOpenaiModel(
  apiKey: string,
  modelId: string,
): SelectedModelEngine {
  const provider = createOpenAICompatible({
    name: "openai",
    baseURL: "https://api.openai.com/v1",
    apiKey,
  });

  return {
    kind: "ai_sdk",
    model: provider.chatModel(modelId),
    label: `OpenAI (${modelId})`,
  };
}

function buildOllamaModel(
  baseUrl: string,
  modelId: string,
): SelectedModelEngine {
  const normalizedUrl = baseUrl.endsWith("/v1")
    ? baseUrl
    : `${baseUrl.replace(/\/$/, "")}/v1`;

  const provider = createOpenAICompatible({
    name: "ollama",
    baseURL: normalizedUrl,
    apiKey: "ollama",
  });

  return {
    kind: "ai_sdk",
    model: provider.chatModel(modelId),
    label: `Local Ollama (${modelId})`,
  };
}

/**
 * Selects the active Vercel AI SDK `LanguageModel` using keys configured in `.env`
 * (`DEEPSEEK_API_KEY`, `OPENAI_API_KEY`) or a running local Ollama instance.
 */
export async function resolveLanguageModel(
  config: ResolvedAiConfig,
  override?: AiProviderId,
): Promise<SelectedModelEngine> {
  const choice = override ?? config.preferredProvider;

  if (choice === "deepseek") {
    if (config.deepseekApiKey !== null && config.deepseekApiKey.trim() !== "") {
      return buildDeepseekModel(config.deepseekApiKey, config.deepseekModel);
    }

    return {
      kind: "unconfigured",
      message: "DEEPSEEK_API_KEY is not set in the project .env file.",
    };
  }

  if (choice === "openai") {
    if (config.openaiApiKey !== null && config.openaiApiKey.trim() !== "") {
      return buildOpenaiModel(config.openaiApiKey, config.openaiModel);
    }

    return {
      kind: "unconfigured",
      message: "OPENAI_API_KEY is not set in the project .env file.",
    };
  }

  if (choice === "ollama") {
    if (await isOllamaReachable(config.ollamaBaseUrl)) {
      return buildOllamaModel(config.ollamaBaseUrl, config.ollamaModel);
    }

    return {
      kind: "unconfigured",
      message: `Local Ollama is not reachable at ${config.ollamaBaseUrl}.`,
    };
  }

  // 'auto': DeepSeek (.env) -> OpenAI (.env) -> Local Ollama
  if (config.deepseekApiKey !== null && config.deepseekApiKey.trim() !== "") {
    return buildDeepseekModel(config.deepseekApiKey, config.deepseekModel);
  }

  if (config.openaiApiKey !== null && config.openaiApiKey.trim() !== "") {
    return buildOpenaiModel(config.openaiApiKey, config.openaiModel);
  }

  if (await isOllamaReachable(config.ollamaBaseUrl)) {
    return buildOllamaModel(config.ollamaBaseUrl, config.ollamaModel);
  }

  return {
    kind: "unconfigured",
    message:
      "No AI API key found in the project .env file. Add DEEPSEEK_API_KEY or OPENAI_API_KEY (or start local Ollama) and restart.",
  };
}
