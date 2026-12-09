import { useCallback, useEffect, useState } from 'react';
import type { Result } from '@pos/shared/result';
import type {
  SaveVoiceAgentSettingsInput,
  VoiceAgentSettings,
  VoiceBridgeServerEvent,
  VoiceSessionAppendAudioInput,
  VoiceSessionInterruptInput,
  VoiceSessionSendTextInput,
  VoiceSessionStartInput,
  VoiceSessionStopInput,
  VoiceSessionSubmitToolOutputInput,
  VoiceSessionUpdateContextInput,
} from '@pos/shared/voiceAgent';
import { createRendererLogger, describeError } from '@/lib/logger';

const logger = createRendererLogger('voice-api');

const DEFAULT_SETTINGS: VoiceAgentSettings = {
  voice: 'jenna',
  providerType: 'zoom',
  providerModel: 'gemma-4',
  hasCustomKey: false,
  hasEnvKey: false,
  hasProviderKey: false,
  isConfigured: false,
  maskedKey: null,
};

export const voiceDesktopClient = {
  getSettings: (): Promise<Result<VoiceAgentSettings>> => window.posDesktop.getVoiceAgentSettings(),
  saveSettings: (input: SaveVoiceAgentSettingsInput): Promise<Result<VoiceAgentSettings>> =>
    window.posDesktop.saveVoiceAgentSettings(input),
  startSession: (input: VoiceSessionStartInput): Promise<Result<boolean>> =>
    window.posDesktop.startVoiceSession(input),
  stopSession: (input: VoiceSessionStopInput): Promise<Result<boolean>> =>
    window.posDesktop.stopVoiceSession(input),
  appendAudio: (input: VoiceSessionAppendAudioInput): Promise<Result<boolean>> =>
    window.posDesktop.appendVoiceAudio(input),
  sendTextTurn: (input: VoiceSessionSendTextInput): Promise<Result<boolean>> =>
    window.posDesktop.sendVoiceTextTurn(input),
  submitToolOutput: (input: VoiceSessionSubmitToolOutputInput): Promise<Result<boolean>> =>
    window.posDesktop.submitVoiceToolOutput(input),
  interruptSession: (input: VoiceSessionInterruptInput): Promise<Result<boolean>> =>
    window.posDesktop.interruptVoiceSession(input),
  updateContext: (input: VoiceSessionUpdateContextInput): Promise<Result<boolean>> =>
    window.posDesktop.updateVoiceSessionContext(input),
  subscribeEvents: (listener: (event: VoiceBridgeServerEvent) => void): (() => void) =>
    window.posDesktop.onVoiceAgentEvent(listener),
};

export interface UseVoiceAgentSettingsResult {
  readonly settings: VoiceAgentSettings;
  readonly isLoading: boolean;
  readonly loadError: string | null;
  readonly saveSettings: (input: SaveVoiceAgentSettingsInput) => Promise<Result<VoiceAgentSettings>>;
  readonly refreshSettings: () => Promise<void>;
}

export function useVoiceAgentSettings(): UseVoiceAgentSettingsResult {
  const [settings, setSettings] = useState<VoiceAgentSettings>(DEFAULT_SETTINGS);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const refreshSettings = useCallback(async (): Promise<void> => {
    try {
      const res = await voiceDesktopClient.getSettings();

      if (res.ok) {
        setSettings(res.data);
        setLoadError(null);
      } else {
        setLoadError(res.error.message);
        logger.warn('Voice settings request returned error', {
          code: res.error.code,
          reason: res.error.message,
        });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unable to load voice settings';
      setLoadError(message);
      logger.error('Failed to refresh voice settings', describeError(err));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    voiceDesktopClient
      .getSettings()
      .then((res) => {
        if (!active) return;

        if (res.ok) {
          setSettings(res.data);
          setLoadError(null);
        } else {
          setLoadError(res.error.message);
          logger.warn('Initial voice settings load returned error', {
            code: res.error.code,
            reason: res.error.message,
          });
        }

        setIsLoading(false);
      })
      .catch((cause: unknown) => {
        logger.error('Failed to load initial voice settings', describeError(cause));

        if (active) {
          setLoadError(cause instanceof Error ? cause.message : 'Unable to load voice settings');
          setIsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const saveSettings = useCallback(
    async (input: SaveVoiceAgentSettingsInput): Promise<Result<VoiceAgentSettings>> => {
      const res = await voiceDesktopClient.saveSettings(input);

      if (res.ok) {
        setSettings(res.data);
      } else {
        logger.warn('Failed to save voice settings', {
          code: res.error.code,
          reason: res.error.message,
        });
      }

      return res;
    },
    [],
  );

  return { settings, isLoading, loadError, saveSettings, refreshSettings };
}
