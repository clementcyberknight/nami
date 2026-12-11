import { useCallback, useEffect, useState } from 'react';
import type { Result } from '@pos/shared/result';
import {
  MAX_WAKE_WORD_SAMPLES,
  MIN_WAKE_WORD_SAMPLES,
  type WakeWordCommand,
  type WakeWordCommandResult,
  type WakeWordSensitivity,
  type WakeWordStatus,
} from '@pos/shared/wakeWord';
import { createRendererLogger, describeError } from '@/lib/logger';

const logger = createRendererLogger('wake-word-api');

const DEFAULT_WAKE_WORD_STATUS: WakeWordStatus = {
  enabled: false,
  sensitivity: 'balanced',
  sampleCount: 0,
  minSamplesRequired: MIN_WAKE_WORD_SAMPLES,
  maxSamplesAllowed: MAX_WAKE_WORD_SAMPLES,
  isReady: false,
  samples: [],
};

export const wakeWordDesktopClient = {
  execute: (command: WakeWordCommand): Promise<Result<WakeWordCommandResult>> =>
    window.posDesktop.executeWakeWordCommand(command),
};

export interface EnrollWakeWordSampleOutcome {
  readonly ok: boolean;
  readonly accepted: boolean;
  readonly reason: string | null;
  readonly status: WakeWordStatus;
}

export interface UseWakeWordResult {
  readonly wakeWordStatus: WakeWordStatus;
  readonly isWakeWordLoading: boolean;
  readonly isEnrollingWakeWord: boolean;
  readonly setIsEnrollingWakeWord: (enrolling: boolean) => void;
  readonly refreshWakeWordStatus: () => Promise<void>;
  readonly enrollWakeWordSample: (
    pcm16Base64: string,
    speakerLabel?: string,
  ) => Promise<EnrollWakeWordSampleOutcome>;
  readonly removeLastWakeWordSample: () => Promise<WakeWordStatus>;
  readonly clearWakeWordSamples: () => Promise<WakeWordStatus>;
  readonly updateWakeWordSettings: (input: {
    readonly enabled?: boolean;
    readonly sensitivity?: WakeWordSensitivity;
  }) => Promise<WakeWordStatus>;
}

export function useWakeWord(): UseWakeWordResult {
  const [wakeWordStatus, setWakeWordStatus] = useState<WakeWordStatus>(DEFAULT_WAKE_WORD_STATUS);
  const [isWakeWordLoading, setIsWakeWordLoading] = useState(true);
  const [isEnrollingWakeWord, setIsEnrollingWakeWord] = useState(false);

  const refreshWakeWordStatus = useCallback(async (): Promise<void> => {
    try {
      const res = await wakeWordDesktopClient.execute({ kind: 'get_status' });

      if (res.ok && res.data.kind === 'status') {
        setWakeWordStatus(res.data.status);
      }
    } catch (err: unknown) {
      logger.warn('Failed refreshing wake-word status', describeError(err));
    } finally {
      setIsWakeWordLoading(false);
    }
  }, []);

  useEffect(() => {
    const lifecycle = { active: true };

    void (async () => {
      try {
        const res = await wakeWordDesktopClient.execute({ kind: 'get_status' });

        if (!lifecycle.active) return;

        if (res.ok && res.data.kind === 'status') {
          setWakeWordStatus(res.data.status);
        }

        setIsWakeWordLoading(false);
      } catch (err: unknown) {
        logger.warn('Failed loading initial wake-word status', describeError(err));

        if (lifecycle.active) setIsWakeWordLoading(false);
      }
    })();

    return () => {
      lifecycle.active = false;
    };
  }, []);

  const enrollWakeWordSample = useCallback(
    async (pcm16Base64: string, speakerLabel?: string): Promise<EnrollWakeWordSampleOutcome> => {
      const command: Extract<WakeWordCommand, { kind: 'enroll_sample' }> =
        speakerLabel !== undefined && speakerLabel.trim() !== ''
          ? { kind: 'enroll_sample', pcm16Base64, speakerLabel: speakerLabel.trim() }
          : { kind: 'enroll_sample', pcm16Base64 };

      const res = await wakeWordDesktopClient.execute(command);

      if (!res.ok) {
        return {
          ok: false,
          accepted: false,
          reason: res.error.message,
          status: wakeWordStatus,
        };
      }

      if (res.data.kind === 'enroll_result') {
        setWakeWordStatus(res.data.status);

        return {
          ok: true,
          accepted: res.data.accepted,
          reason: res.data.reason,
          status: res.data.status,
        };
      }

      return {
        ok: false,
        accepted: false,
        reason: 'Unexpected wake-word engine response',
        status: wakeWordStatus,
      };
    },
    [wakeWordStatus],
  );

  const removeLastWakeWordSample = useCallback(async (): Promise<WakeWordStatus> => {
    const res = await wakeWordDesktopClient.execute({ kind: 'remove_last_sample' });

    if (res.ok && res.data.kind === 'status') {
      setWakeWordStatus(res.data.status);

      return res.data.status;
    }

    return wakeWordStatus;
  }, [wakeWordStatus]);

  const clearWakeWordSamples = useCallback(async (): Promise<WakeWordStatus> => {
    const res = await wakeWordDesktopClient.execute({ kind: 'clear_samples' });

    if (res.ok && res.data.kind === 'status') {
      setWakeWordStatus(res.data.status);

      return res.data.status;
    }

    return wakeWordStatus;
  }, [wakeWordStatus]);

  const updateWakeWordSettings = useCallback(
    async (input: {
      readonly enabled?: boolean;
      readonly sensitivity?: WakeWordSensitivity;
    }): Promise<WakeWordStatus> => {
      const command: Extract<WakeWordCommand, { kind: 'update_settings' }> = {
        kind: 'update_settings',
      };

      if (input.enabled !== undefined) command.enabled = input.enabled;

      if (input.sensitivity !== undefined) command.sensitivity = input.sensitivity;

      const res = await wakeWordDesktopClient.execute(command);

      if (res.ok && res.data.kind === 'status') {
        setWakeWordStatus(res.data.status);

        return res.data.status;
      }

      return wakeWordStatus;
    },
    [wakeWordStatus],
  );

  return {
    wakeWordStatus,
    isWakeWordLoading,
    isEnrollingWakeWord,
    setIsEnrollingWakeWord,
    refreshWakeWordStatus,
    enrollWakeWordSample,
    removeLastWakeWordSample,
    clearWakeWordSamples,
    updateWakeWordSettings,
  };
}
