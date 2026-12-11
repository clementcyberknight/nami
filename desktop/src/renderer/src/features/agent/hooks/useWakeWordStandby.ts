import { useEffect, useRef, useState } from 'react';
import type { WakeWordStatus } from '@pos/shared/wakeWord';
import { wakeWordDesktopClient } from '@/api/useWakeWord';
import { WakeWordUtteranceCapturer } from '@/features/voice/wakeWordCapturer';
import { createRendererLogger, describeError } from '@/lib/logger';

const logger = createRendererLogger('wake-word-standby');
const POST_SESSION_REARM_DELAY_MS = 1_100;

function playWakeConfirmationChime(): void {
  try {
    const ctx = new AudioContext();

    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const now = ctx.currentTime;

    const tone = (freq: number, offset: number, dur: number): void => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.15, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + dur + 0.01);
    };

    tone(587.33, 0, 0.09); // D5
    tone(880.0, 0.085, 0.13); // A5

    setTimeout(() => {
      void ctx.close();
    }, 350);
  } catch (err: unknown) {
    logger.debug('Wake confirmation chime skipped', describeError(err));
  }
}

export interface UseWakeWordStandbyParams {
  readonly wakeWordStatus: WakeWordStatus;
  readonly isVoiceConfigured: boolean;
  readonly voiceActive: boolean;
  readonly voiceConnecting: boolean;
  readonly proactiveSpeaking: boolean;
  readonly isEnrollingWakeWord: boolean;
  readonly onWakeWordDetected: () => Promise<void>;
}

export interface WakeWordStandbyState {
  readonly wakeStandbyListening: boolean;
}

export function useWakeWordStandby(params: UseWakeWordStandbyParams): WakeWordStandbyState {
  const {
    wakeWordStatus,
    isVoiceConfigured,
    voiceActive,
    voiceConnecting,
    proactiveSpeaking,
    isEnrollingWakeWord,
    onWakeWordDetected,
  } = params;

  const [micReady, setMicReady] = useState(false);
  const onDetectedRef = useRef(onWakeWordDetected);
  useEffect(() => {
    onDetectedRef.current = onWakeWordDetected;
  }, [onWakeWordDetected]);

  const shouldListen =
    wakeWordStatus.enabled &&
    wakeWordStatus.isReady &&
    isVoiceConfigured &&
    !voiceActive &&
    !voiceConnecting &&
    !proactiveSpeaking &&
    !isEnrollingWakeWord;

  useEffect(() => {
    if (!shouldListen) {
      return;
    }

    const session = { cancelled: false, triggering: false };
    const isCancelled = (): boolean => session.cancelled;
    const isTriggering = (): boolean => session.triggering;
    const capturer = new WakeWordUtteranceCapturer();

    const timer = setTimeout(() => {
      if (isCancelled()) return;

      void (async () => {
        try {
          await capturer.start({
            onUtteranceBase64: (pcm16Base64) => {
              if (isCancelled() || isTriggering()) return;

              void (async () => {
                try {
                  const res = await wakeWordDesktopClient.execute({
                    kind: 'detect_clip',
                    pcm16Base64,
                  });

                  if (
                    isCancelled() ||
                    isTriggering() ||
                    !res.ok ||
                    res.data.kind !== 'detect_result'
                  ) {
                    return;
                  }

                  if (res.data.matched) {
                    session.triggering = true;
                    setMicReady(false);
                    await capturer.stop();

                    if (isCancelled()) return;
                    playWakeConfirmationChime();
                    await onDetectedRef.current();
                  }
                } catch (err: unknown) {
                  logger.warn('Wake-word standby evaluation failed', describeError(err));
                }
              })();
            },
          });

          if (!isCancelled()) {
            setMicReady(true);
          } else {
            await capturer.stop();
          }
        } catch (err: unknown) {
          logger.warn('Wake-word standby microphone start failed', describeError(err));
          setMicReady(false);
        }
      })();
    }, POST_SESSION_REARM_DELAY_MS);

    return () => {
      session.cancelled = true;
      clearTimeout(timer);
      setMicReady(false);
      void capturer.stop();
    };
  }, [shouldListen]);

  return { wakeStandbyListening: shouldListen && micReady };
}
