import { useCallback, useEffect, useRef, useState } from 'react';
import {
  MAX_WAKE_WORD_SAMPLES,
  MIN_WAKE_WORD_SAMPLES,
  type WakeWordStatus,
} from '@pos/shared/wakeWord';
import { useWakeWord, type EnrollWakeWordSampleOutcome } from '@/api/useWakeWord';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import { createRendererLogger, describeError } from '@/lib/logger';
import { MicIcon, StopIcon } from '@/ui/icons';
import { cx } from '@/utils/cx';
import { WakeWordUtteranceCapturer } from '../wakeWordCapturer';
import { VoiceOrb } from './VoiceOrb';

const logger = createRendererLogger('wake-word-enrollment');

const SAMPLE_HINTS: readonly string[] = [
  'In your normal speaking voice',
  'Slightly louder, like a busy counter',
  'From arm’s length away',
  'At a natural, brisk pace',
  'Relaxed and casual',
  'Clear and steady — or pass to staff',
  'From across the counter',
  'One more to unlock hands-free mode',
  'Optional — pass to a teammate or vary tone',
  'Optional — another staff voice or distance',
  'Optional — natural counter tone',
  'Optional — teammate or quick pace',
  'Optional — step back slightly',
  'Optional — calm speaking voice',
  'Final optional voice slot',
];

export interface WakeWordEnrollmentControllerOverrides {
  readonly status: WakeWordStatus;
  readonly enrollSample: (
    pcm16Base64: string,
    speakerLabel?: string,
  ) => Promise<EnrollWakeWordSampleOutcome>;
  readonly removeLastSample: () => Promise<WakeWordStatus>;
  readonly clearSamples: () => Promise<WakeWordStatus>;
  readonly onRecordingActiveChange?: (active: boolean) => void;
}

export interface WakeWordEnrollmentPanelProps {
  readonly defaultSpeakerName?: string;
  readonly variant?: 'onboarding' | 'card';
  readonly controller?: WakeWordEnrollmentControllerOverrides;
  readonly onStatusChange?: (status: WakeWordStatus) => void;
}

export function WakeWordEnrollmentPanel({
  defaultSpeakerName = 'Owner',
  variant = 'onboarding',
  controller,
  onStatusChange,
}: WakeWordEnrollmentPanelProps) {
  const standalone = useWakeWord();

  const status = controller?.status ?? standalone.wakeWordStatus;
  const enrollSample = controller?.enrollSample ?? standalone.enrollWakeWordSample;
  const removeLastSample = controller?.removeLastSample ?? standalone.removeLastWakeWordSample;
  const clearSamples = controller?.clearSamples ?? standalone.clearWakeWordSamples;

  const [speakerName, setSpeakerName] = useState(
    defaultSpeakerName.trim() !== '' ? defaultSpeakerName.trim() : 'Owner',
  );

  const [editingSpeaker, setEditingSpeaker] = useState(false);
  const [micListening, setMicListening] = useState(false);
  const [speechDetected, setSpeechDetected] = useState(false);
  const [processingSample, setProcessingSample] = useState(false);
  const [warningText, setWarningText] = useState<string | null>(null);

  const capturerRef = useRef<WakeWordUtteranceCapturer | null>(null);
  const speakerNameRef = useRef(speakerName);
  useEffect(() => {
    speakerNameRef.current = speakerName;
  }, [speakerName]);

  const enrollSampleRef = useRef(enrollSample);
  useEffect(() => {
    enrollSampleRef.current = enrollSample;
  }, [enrollSample]);

  const onStatusChangeRef = useRef(onStatusChange);
  useEffect(() => {
    onStatusChangeRef.current = onStatusChange;
  }, [onStatusChange]);

  const onRecordingActiveChangeRef = useRef(controller?.onRecordingActiveChange);
  useEffect(() => {
    onRecordingActiveChangeRef.current = controller?.onRecordingActiveChange;
  }, [controller?.onRecordingActiveChange]);

  const stopRecording = useCallback(async (): Promise<void> => {
    setMicListening(false);
    setSpeechDetected(false);
    onRecordingActiveChangeRef.current?.(false);

    if (capturerRef.current !== null) {
      const active = capturerRef.current;
      capturerRef.current = null;
      await active.stop();
    }
  }, []);

  useEffect(() => {
    return () => {
      onRecordingActiveChangeRef.current?.(false);

      if (capturerRef.current !== null) {
        void capturerRef.current.stop();
        capturerRef.current = null;
      }
    };
  }, []);

  const startRecording = useCallback(async (): Promise<void> => {
    if (status.sampleCount >= MAX_WAKE_WORD_SAMPLES) {
      return;
    }

    await stopRecording();
    const capturer = new WakeWordUtteranceCapturer();
    capturerRef.current = capturer;
    setWarningText(null);

    try {
      onRecordingActiveChangeRef.current?.(true);
      await capturer.start({
        onSpeechActivityChange: (speaking) => {
          setSpeechDetected(speaking);
        },
        onUtteranceBase64: (pcm16Base64) => {
          setProcessingSample(true);
          capturer.pauseForMs(480);

          void (async () => {
            try {
              const label =
                speakerNameRef.current.trim() !== '' ? speakerNameRef.current.trim() : 'Owner';

              const outcome = await enrollSampleRef.current(pcm16Base64, label);
              onStatusChangeRef.current?.(outcome.status);

              if (outcome.accepted) {
                setWarningText(null);

                if (outcome.status.sampleCount >= MAX_WAKE_WORD_SAMPLES) {
                  await stopRecording();
                }
              } else {
                setWarningText(
                  outcome.reason ?? 'Didn’t catch that clearly — say "Hey Nami" again.',
                );
              }
            } catch (err: unknown) {
              logger.warn('Wake-word sample enrollment failed', describeError(err));
              setWarningText('Could not process audio — try saying "Hey Nami" again.');
            } finally {
              setProcessingSample(false);
            }
          })();
        },
      });
      setMicListening(true);
    } catch (err: unknown) {
      logger.warn('Microphone start failed during wake-word enrollment', describeError(err));
      onRecordingActiveChangeRef.current?.(false);
      setMicListening(false);
      setWarningText('Microphone unavailable — check system permission and try again.');
    }
  }, [status.sampleCount, stopRecording]);

  const toggleRecording = (): void => {
    if (micListening) {
      void stopRecording();
    } else {
      void startRecording();
    }
  };

  const isFull = status.sampleCount >= MAX_WAKE_WORD_SAMPLES;
  const orbSize = variant === 'onboarding' ? 68 : 52;

  const orbPose = processingSample
    ? 'thinking'
    : speechDetected || micListening
      ? 'listening'
      : 'idle';

  const headline = isFull
    ? 'All 15 voice samples saved'
    : micListening
      ? 'Say “Hey Nami”'
      : status.sampleCount === 0
        ? 'Tap to start recording'
        : 'Paused — tap to continue';

  const subtitle =
    warningText ??
    (isFull
      ? 'Hands-free wake word is ready for your counter'
      : micListening
        ? (SAMPLE_HINTS[status.sampleCount] ?? 'Speak clearly toward the mic')
        : 'Record 8 takes (up to 15 with your staff)');

  const activeSpeakerDisplay = speakerName.trim() !== '' ? speakerName.trim() : 'Owner';

  return (
    <div
      className={cx(
        'flex flex-col items-center text-center',
        variant === 'card'
          ? 'gap-4 rounded-2xl bg-background-secondary-default p-4 shadow-xs'
          : 'gap-5 py-1',
      )}
    >
      {/* Centered interactive Orb */}
      <button
        type="button"
        disabled={isFull}
        aria-label={micListening ? 'Pause microphone' : 'Start recording Hey Nami'}
        onClick={toggleRecording}
        className="group relative flex cursor-pointer items-center justify-center rounded-full p-1 outline-none transition-transform duration-150 ease-out active:scale-[0.96] focus-visible:ring-2 focus-visible:ring-border-focus-ring disabled:cursor-default"
      >
        <VoiceOrb pose={orbPose} size={orbSize} />
      </button>

      {/* Single clean prompt + calm subtitle */}
      <div className="flex flex-col gap-1">
        <p className="text-body-semibold text-text-primary">{headline}</p>
        <p
          className={cx(
            'min-h-5 text-caption-1-regular',
            warningText !== null ? 'text-text-error-primary' : 'text-text-secondary',
          )}
        >
          {subtitle}
        </p>
      </div>

      {/* Minimal 15-capsule progress bar with subtle visual split after #8 */}
      <div className="flex w-full flex-col gap-2">
        <div
          role="progressbar"
          aria-label="Wake word samples recorded"
          aria-valuemin={0}
          aria-valuemax={MAX_WAKE_WORD_SAMPLES}
          aria-valuenow={status.sampleCount}
          className="flex w-full items-center gap-1"
        >
          {Array.from({ length: MAX_WAKE_WORD_SAMPLES }, (_, idx) => {
            const filled = idx < status.sampleCount;
            const isCurrent = idx === status.sampleCount && micListening;
            const isBonusStart = idx === MIN_WAKE_WORD_SAMPLES;

            return (
              <span
                key={idx}
                className={cx(
                  'h-1.5 flex-1 rounded-full transition-colors duration-150',
                  isBonusStart && 'ms-1.5',
                  filled
                    ? idx < MIN_WAKE_WORD_SAMPLES
                      ? 'bg-text-primary'
                      : 'bg-emerald-500'
                    : isCurrent
                      ? 'animate-pulse bg-text-tertiary'
                      : 'bg-border-button-default',
                )}
              />
            );
          })}
        </div>

        <div className="flex items-center justify-between text-caption-2-regular text-text-tertiary tabular-nums">
          <span>
            {status.sampleCount < MIN_WAKE_WORD_SAMPLES
              ? `${String(status.sampleCount)} of ${String(MIN_WAKE_WORD_SAMPLES)} required`
              : `${String(status.sampleCount)} of ${String(MAX_WAKE_WORD_SAMPLES)} · Ready`}
          </span>

          {!editingSpeaker ? (
            <button
              type="button"
              onClick={() => {
                setEditingSpeaker(true);
              }}
              className="cursor-pointer rounded-sm px-1 py-0.5 text-caption-2-medium text-text-secondary transition-colors duration-150 hover:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
            >
              Voice: <span className="text-text-primary">{activeSpeakerDisplay}</span> · Edit
            </button>
          ) : null}
        </div>
      </div>

      {/* Collapsible speaker tag editor (hidden unless clicked) */}
      {editingSpeaker && (
        <div className="flex w-full items-center gap-2">
          <div className="min-w-0 flex-1 text-start">
            <Input
              aria-label="Speaker name"
              placeholder="Owner or teammate name"
              value={speakerName}
              onChange={setSpeakerName}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  setEditingSpeaker(false);
                }
              }}
              autoFocus
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            size="small"
            onClick={() => {
              setEditingSpeaker(false);
            }}
          >
            Done
          </Button>
        </div>
      )}

      {/* Primary Mic CTA + quiet Undo/Reset */}
      <div className="flex w-full items-center justify-center gap-2">
        {!isFull && (
          <Button
            type="button"
            variant={micListening ? 'secondary' : 'primary'}
            size="small"
            leadingIcon={micListening ? StopIcon : MicIcon}
            onClick={toggleRecording}
            className="rounded-lg px-3.5"
          >
            {micListening
              ? 'Pause mic'
              : status.sampleCount === 0
                ? 'Start recording'
                : 'Resume recording'}
          </Button>
        )}

        {status.sampleCount > 0 && (
          <>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                void removeLastSample().then((next) => {
                  onStatusChangeRef.current?.(next);
                  setWarningText(null);
                });
              }}
            >
              Undo
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => {
                void clearSamples().then((next) => {
                  onStatusChangeRef.current?.(next);
                  setWarningText(null);
                });
              }}
            >
              Reset
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
