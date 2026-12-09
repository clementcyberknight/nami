import { useCallback, useEffect, useState } from 'react';
import type {
  AgentCancelChatInput,
  AgentChatStreamEvent,
  AgentRunChatInput,
  AiSdkSettings,
  SaveAiSdkSettingsInput,
} from '@pos/shared/aiAgent';
import type { ThermalReceiptPayload } from '@pos/shared/receipt';
import type { Result } from '@pos/shared/result';
import { createRendererLogger, describeError } from '@/lib/logger';

const logger = createRendererLogger('ai-agent-api');

const DEFAULT_AI_SETTINGS: AiSdkSettings = {
  preferredProvider: 'auto',
  ollamaBaseUrl: 'http://127.0.0.1:11434/v1',
  ollamaModel: 'qwen2.5:3b',
  deepseekModel: 'deepseek-chat',
  openaiModel: 'gpt-4o-mini',
  hasDeepseekKey: false,
  hasOpenaiKey: false,
  maskedDeepseekKey: null,
  maskedOpenaiKey: null,
};

export const aiAgentDesktopClient = {
  printThermalReceipt: (input: ThermalReceiptPayload): Promise<Result<boolean>> =>
    window.posDesktop.printThermalReceipt(input),
  getSettings: (): Promise<Result<AiSdkSettings>> => window.posDesktop.getAiSdkSettings(),
  saveSettings: (input: SaveAiSdkSettingsInput): Promise<Result<AiSdkSettings>> =>
    window.posDesktop.saveAiSdkSettings(input),
  runChatTurn: (input: AgentRunChatInput): Promise<Result<boolean>> =>
    window.posDesktop.runAgentChatTurn(input),
  cancelChatTurn: (input: AgentCancelChatInput): Promise<Result<boolean>> =>
    window.posDesktop.cancelAgentChatTurn(input),
  subscribeChatEvents: (listener: (event: AgentChatStreamEvent) => void): (() => void) =>
    window.posDesktop.onAgentChatEvent(listener),
};

export interface UseAiSdkSettingsResult {
  readonly aiSettings: AiSdkSettings;
  readonly isAiSettingsLoading: boolean;
  readonly saveAiSettings: (input: SaveAiSdkSettingsInput) => Promise<Result<AiSdkSettings>>;
}

export function useAiSdkSettings(): UseAiSdkSettingsResult {
  const [aiSettings, setAiSettings] = useState<AiSdkSettings>(DEFAULT_AI_SETTINGS);
  const [isAiSettingsLoading, setIsAiSettingsLoading] = useState(true);

  useEffect(() => {
    let active = true;
    aiAgentDesktopClient
      .getSettings()
      .then((res) => {
        if (!active) return;

        if (res.ok) {
          setAiSettings(res.data);
        } else {
          logger.warn('AI SDK settings load returned error', {
            code: res.error.code,
            reason: res.error.message,
          });
        }

        setIsAiSettingsLoading(false);
      })
      .catch((cause: unknown) => {
        logger.error('Failed to load AI SDK settings', describeError(cause));

        if (active) setIsAiSettingsLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const saveAiSettings = useCallback(
    async (input: SaveAiSdkSettingsInput): Promise<Result<AiSdkSettings>> => {
      const res = await aiAgentDesktopClient.saveSettings(input);

      if (res.ok) {
        setAiSettings(res.data);
      } else {
        logger.warn('Failed to save AI SDK settings', {
          code: res.error.code,
          reason: res.error.message,
        });
      }

      return res;
    },
    [],
  );

  return { aiSettings, isAiSettingsLoading, saveAiSettings };
}
