import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { ChatToolBadge } from '@pos/shared/chat';
import type { ProactiveReminderEvent } from '@pos/shared/memory';
import type { VoiceBridgeServerEvent } from '@pos/shared/voiceAgent';
import { relateMemoryDesktopClient } from '@/api/useRelateMemory';
import { voiceDesktopClient } from '@/api/useVoiceAgent';
import type { ChatThreadsContextValue } from '@/features/chat/ChatThreadsContext';
import { Pcm16PlaybackQueue } from '@/features/voice/audioEngine';
import { createRendererLogger, describeError } from '@/lib/logger';

const logger = createRendererLogger('proactive-reminders');
const VOICE_SESSION_ID = 'maya-live-voice';
const BANNER_AUTO_DISMISS_MS = 22_000;

const PROACTIVE_REMINDER_INSTRUCTIONS =
  'You are Nami (she/her), a warm female voice co-pilot for a retail store. When given a due reminder, read or speak that reminder out loud clearly, warmly, and naturally in one short friendly sentence. Never call tools and do not ask follow-up questions.';

export interface ProactiveReminderState {
  readonly proactiveSpeaking: boolean;
  readonly proactiveReminderText: string | null;
  readonly proactiveReminderBadge: ChatToolBadge | null;
  readonly dismissProactiveReminder: () => void;
}

interface EphemeralVoiceState {
  sessionId: string | null;
  ready: boolean;
  inFlight: boolean;
  pendingPrompts: string[];
}

function playGentleAttentionChime(): void {
  try {
    const ctx = new AudioContext();

    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const now = ctx.currentTime;

    const playTone = (freq: number, startOffset: number, duration: number): void => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.14, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.01);
    };

    playTone(523.25, 0, 0.11); // C5
    playTone(659.25, 0.11, 0.14); // E5

    setTimeout(() => {
      void ctx.close();
    }, 450);
  } catch (err: unknown) {
    logger.debug('Gentle attention chime skipped', describeError(err));
  }
}

function resetEphemeralVoiceState(state: EphemeralVoiceState): void {
  state.sessionId = null;
  state.ready = false;
  state.inFlight = false;
  state.pendingPrompts = [];
}

export function useProactiveReminders(params: {
  readonly chatThreadsRef: RefObject<ChatThreadsContextValue>;
  readonly voiceActive: boolean;
  readonly onReminderTriggered: () => void;
}): ProactiveReminderState {
  const { chatThreadsRef, voiceActive, onReminderTriggered } = params;
  const [proactiveSpeaking, setProactiveSpeaking] = useState(false);
  const [proactiveReminderText, setProactiveReminderText] = useState<string | null>(null);
  const [proactiveReminderBadge, setProactiveReminderBadge] = useState<ChatToolBadge | null>(null);

  const voiceActiveRef = useRef(voiceActive);
  useEffect(() => {
    voiceActiveRef.current = voiceActive;
  }, [voiceActive]);

  const onReminderTriggeredRef = useRef(onReminderTriggered);
  useEffect(() => {
    onReminderTriggeredRef.current = onReminderTriggered;
  }, [onReminderTriggered]);

  const autoDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playbackRef = useRef<Pcm16PlaybackQueue | null>(null);

  const ephemeralRef = useRef<EphemeralVoiceState>({
    sessionId: null,
    ready: false,
    inFlight: false,
    pendingPrompts: [],
  });

  const stopEphemeralVoice = useCallback((): void => {
    const state = ephemeralRef.current;
    const activeSid = state.sessionId;
    resetEphemeralVoiceState(state);

    if (activeSid !== null) {
      void voiceDesktopClient.stopSession({ sessionId: activeSid });
    }

    playbackRef.current?.stopAndGetPlayedMs();
    setProactiveSpeaking(false);
  }, []);

  const dismissProactiveReminder = useCallback((): void => {
    if (autoDismissTimerRef.current !== null) {
      clearTimeout(autoDismissTimerRef.current);
      autoDismissTimerRef.current = null;
    }

    stopEphemeralVoice();
    setProactiveReminderText(null);
    setProactiveReminderBadge(null);
  }, [stopEphemeralVoice]);

  useEffect(() => {
    const ensurePlayback = (): Pcm16PlaybackQueue => {
      playbackRef.current ??= new Pcm16PlaybackQueue((speaking) => {
        setProactiveSpeaking(speaking);
      });

      return playbackRef.current;
    };

    const flushNextEphemeralPrompt = async (sessionId: string): Promise<void> => {
      const state = ephemeralRef.current;

      if (state.sessionId !== sessionId || !state.ready || state.inFlight) {
        return;
      }

      const nextPrompt = state.pendingPrompts.shift();

      if (nextPrompt === undefined) {
        resetEphemeralVoiceState(state);
        await voiceDesktopClient.stopSession({ sessionId });

        return;
      }

      state.inFlight = true;

      try {
        const res = await voiceDesktopClient.sendTextTurn({
          sessionId,
          text: `Speak this due reminder out loud clearly in one warm, friendly sentence right now: "${nextPrompt}"`,
        });

        if ((!res.ok || !res.data) && state.sessionId === sessionId) {
          resetEphemeralVoiceState(state);
          await voiceDesktopClient.stopSession({ sessionId });
        }
      } catch (err: unknown) {
        logger.warn('Failed sending proactive reminder text turn', describeError(err));

        if (state.sessionId === sessionId) {
          resetEphemeralVoiceState(state);
          await voiceDesktopClient.stopSession({ sessionId });
        }
      }
    };

    const speakViaEphemeralZoomSession = async (spokenPrompt: string): Promise<void> => {
      playGentleAttentionChime();
      ensurePlayback();

      const state = ephemeralRef.current;
      state.pendingPrompts.push(spokenPrompt);

      if (state.sessionId !== null) {
        await flushNextEphemeralPrompt(state.sessionId);

        return;
      }

      const sessionId = `nami-reminder-${crypto.randomUUID()}`;
      state.sessionId = sessionId;
      state.ready = false;
      state.inFlight = false;

      try {
        const res = await voiceDesktopClient.startSession({
          sessionId,
          mode: 'text',
          instructions: PROACTIVE_REMINDER_INSTRUCTIONS,
          vocabularyPhrases: ['Nami'],
          tools: [],
        });

        if ((!res.ok || !res.data) && state.sessionId === sessionId) {
          resetEphemeralVoiceState(state);
        }
      } catch (err: unknown) {
        logger.warn('Failed starting proactive Zoom voice session', describeError(err));

        if (state.sessionId === sessionId) {
          resetEphemeralVoiceState(state);
        }
      }
    };

    const handleVoiceEvent = (event: VoiceBridgeServerEvent): void => {
      const state = ephemeralRef.current;

      if (state.sessionId === null || event.sessionId !== state.sessionId) {
        return;
      }

      if (event.kind === 'session_ready') {
        state.ready = true;
        void flushNextEphemeralPrompt(event.sessionId);

        return;
      }

      if (event.kind === 'audio_delta') {
        ensurePlayback().enqueuePcm16Base64(event.itemId, event.deltaBase64);

        return;
      }

      if (event.kind === 'response_done') {
        state.inFlight = false;
        void flushNextEphemeralPrompt(event.sessionId);

        return;
      }

      if (event.kind === 'error') {
        logger.warn('Proactive Zoom voice error', {
          errorType: event.errorType,
          message: event.message,
        });

        if (event.fatal) {
          const sid = event.sessionId;
          resetEphemeralVoiceState(state);
          void voiceDesktopClient.stopSession({ sessionId: sid });
        }

        return;
      }

      if (event.kind === 'closed') {
        resetEphemeralVoiceState(state);
      }
    };

    const handleDueReminder = (event: ProactiveReminderEvent): void => {
      const badge: ChatToolBadge = {
        id: crypto.randomUUID(),
        label: `Relate · Reminder (${event.reminder.dueText})`,
        tone: 'amber',
      };

      setProactiveReminderText(event.spokenPrompt);
      setProactiveReminderBadge(badge);

      chatThreadsRef.current.appendMessage({
        role: 'assistant',
        content: event.spokenPrompt,
        source: 'voice',
        toolBadges: [badge],
      });

      onReminderTriggeredRef.current();

      if (autoDismissTimerRef.current !== null) {
        clearTimeout(autoDismissTimerRef.current);
      }

      autoDismissTimerRef.current = setTimeout(() => {
        autoDismissTimerRef.current = null;
        setProactiveReminderText(null);
        setProactiveReminderBadge(null);
      }, BANNER_AUTO_DISMISS_MS);

      if (voiceActiveRef.current) {
        void (async () => {
          try {
            const res = await voiceDesktopClient.sendTextTurn({
              sessionId: VOICE_SESSION_ID,
              text: `[PROACTIVE DUE REMINDER FROM RELATE MEMORY] Speak this reminder out loud naturally in one warm sentence right now: "${event.spokenPrompt}"`,
            });

            if (!res.ok || !res.data) {
              await speakViaEphemeralZoomSession(event.spokenPrompt);
            }
          } catch {
            await speakViaEphemeralZoomSession(event.spokenPrompt);
          }
        })();

        return;
      }

      void speakViaEphemeralZoomSession(event.spokenPrompt);
    };

    const unsubscribeVoice = voiceDesktopClient.subscribeEvents(handleVoiceEvent);
    const unsubscribeReminders = relateMemoryDesktopClient.subscribeDueReminders(handleDueReminder);

    return () => {
      unsubscribeVoice();
      unsubscribeReminders();

      if (autoDismissTimerRef.current !== null) {
        clearTimeout(autoDismissTimerRef.current);
        autoDismissTimerRef.current = null;
      }

      stopEphemeralVoice();

      if (playbackRef.current !== null) {
        void playbackRef.current.dispose();
        playbackRef.current = null;
      }
    };
  }, [chatThreadsRef, stopEphemeralVoice]);

  return {
    proactiveSpeaking,
    proactiveReminderText,
    proactiveReminderBadge,
    dismissProactiveReminder,
  };
}
