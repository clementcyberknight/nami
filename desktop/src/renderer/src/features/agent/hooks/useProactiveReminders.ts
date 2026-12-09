import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { ChatToolBadge } from '@pos/shared/chat';
import type { ProactiveReminderEvent } from '@pos/shared/memory';
import { relateMemoryDesktopClient } from '@/api/useRelateMemory';
import { voiceDesktopClient } from '@/api/useVoiceAgent';
import type { ChatThreadsContextValue } from '@/features/chat/ChatThreadsContext';
import { createRendererLogger, describeError } from '@/lib/logger';

const logger = createRendererLogger('proactive-reminders');
const VOICE_SESSION_ID = 'maya-live-voice';

export interface ProactiveReminderState {
  readonly proactiveSpeaking: boolean;
  readonly proactiveReminderText: string | null;
  readonly proactiveReminderBadge: ChatToolBadge | null;
  readonly dismissProactiveReminder: () => void;
}

function playGentleAttentionChime(): void {
  try {
    const ctx = new AudioContext();
    const now = ctx.currentTime;

    const playTone = (freq: number, startOffset: number, duration: number): void => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.045, now + startOffset + 0.02);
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

function pickEnglishSpeechVoice(synth: SpeechSynthesis): SpeechSynthesisVoice | null {
  const voices = synth.getVoices();

  if (voices.length === 0) return null;

  const preferred = voices.find(
    (v) =>
      v.lang.toLowerCase().startsWith('en') &&
      /\b(?:aria|jenny|samantha|natural|google|zira|female)\b/i.test(v.name),
  );

  if (preferred !== undefined) return preferred;

  return voices.find((v) => v.lang.toLowerCase().startsWith('en')) ?? voices[0] ?? null;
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

  const autoDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopLocalSpeech = useCallback((): void => {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }

    setProactiveSpeaking(false);
  }, []);

  const dismissProactiveReminder = useCallback((): void => {
    if (autoDismissTimerRef.current !== null) {
      clearTimeout(autoDismissTimerRef.current);
      autoDismissTimerRef.current = null;
    }

    stopLocalSpeech();
    setProactiveReminderText(null);
    setProactiveReminderBadge(null);
  }, [stopLocalSpeech]);

  useEffect(() => {
    // Warm up OS voices list asynchronously if supported
    if ('speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
    }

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

      onReminderTriggered();

      if (autoDismissTimerRef.current !== null) {
        clearTimeout(autoDismissTimerRef.current);
      }

      autoDismissTimerRef.current = setTimeout(() => {
        autoDismissTimerRef.current = null;
        setProactiveSpeaking(false);
        setProactiveReminderText(null);
      }, 16_000);

      // If a Live Zoom Voice WebSocket session is open, ask Maya's live voice to speak it
      if (voiceActiveRef.current) {
        void voiceDesktopClient.sendTextTurn({
          sessionId: VOICE_SESSION_ID,
          text: `[PROACTIVE DUE REMINDER FROM RELATE MEMORY] Speak this reminder out loud naturally in one warm sentence right now: "${event.spokenPrompt}"`,
        });

        return;
      }

      // Hands-free zero-click offline/local speech synthesis while animating the FloatingVoiceOrb
      playGentleAttentionChime();

      if (!('speechSynthesis' in window)) {
        return;
      }

      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(event.spokenPrompt);
        const chosenVoice = pickEnglishSpeechVoice(window.speechSynthesis);

        if (chosenVoice !== null) {
          utterance.voice = chosenVoice;
        }

        utterance.rate = 1.0;
        utterance.pitch = 1.02;
        utterance.onstart = () => {
          setProactiveSpeaking(true);
        };

        utterance.onend = () => {
          setProactiveSpeaking(false);
        };

        utterance.onerror = () => {
          setProactiveSpeaking(false);
        };

        setProactiveSpeaking(true);
        window.speechSynthesis.speak(utterance);
      } catch (err: unknown) {
        setProactiveSpeaking(false);
        logger.warn('Local proactive reminder speech synthesis failed', describeError(err));
      }
    };

    const unsubscribe = relateMemoryDesktopClient.subscribeDueReminders(handleDueReminder);

    return () => {
      unsubscribe();

      if (autoDismissTimerRef.current !== null) {
        clearTimeout(autoDismissTimerRef.current);
      }

      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [chatThreadsRef, onReminderTriggered]);

  return {
    proactiveSpeaking,
    proactiveReminderText,
    proactiveReminderBadge,
    dismissProactiveReminder,
  };
}
