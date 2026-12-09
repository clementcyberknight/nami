import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { ChatToolBadge } from '@pos/shared/chat';
import type { VoiceBridgeServerEvent } from '@pos/shared/voiceAgent';
import { voiceDesktopClient } from '@/api/useVoiceAgent';
import type { ChatThreadsContextValue } from '@/features/chat/ChatThreadsContext';
import { Pcm16PlaybackQueue, PcmMicStreamer } from '@/features/voice/audioEngine';
import type { OrbPose } from '@/features/voice/types';
import type { ProductCandidate } from '../candidates';
import { executeAgentTool, type AgentAppController } from '../executor';
import { buildMayaAgentInstructions, buildMayaVocabularyPhrases } from '../prompt';
import { MAYA_AGENT_TOOLS } from '../tools';

const VOICE_SESSION_ID = 'maya-live-voice';

export interface UseLiveVoiceSessionParams {
  readonly controllerRef: RefObject<AgentAppController>;
  readonly pendingCandidatesRef: RefObject<readonly ProductCandidate[]>;
  readonly chatThreadsRef: RefObject<ChatThreadsContextValue>;
  readonly isConfiguredFallback: boolean;
}

export interface LiveVoiceSessionState {
  readonly voiceActive: boolean;
  readonly voiceConnecting: boolean;
  readonly orbPose: OrbPose;
  readonly liveTranscript: string;
  readonly liveReply: string;
  readonly lastVoiceBadge: ChatToolBadge | null;
  readonly voiceError: string | null;
  readonly dismissVoiceError: () => void;
  readonly toggleVoiceSession: () => Promise<void>;
  readonly stopVoiceSession: () => Promise<void>;
}

export function useLiveVoiceSession({
  controllerRef,
  pendingCandidatesRef,
  chatThreadsRef,
  isConfiguredFallback,
}: UseLiveVoiceSessionParams): LiveVoiceSessionState {
  const [voiceActive, setVoiceActive] = useState(false);
  const [voiceConnecting, setVoiceConnecting] = useState(false);
  const [orbPose, setOrbPose] = useState<OrbPose>('idle');
  const [liveTranscript, setLiveTranscript] = useState('');
  const [liveReply, setLiveReply] = useState('');
  const [lastVoiceBadge, setLastVoiceBadge] = useState<ChatToolBadge | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const micStreamerRef = useRef<PcmMicStreamer | null>(null);
  const playbackRef = useRef<Pcm16PlaybackQueue | null>(null);
  const voiceActiveRef = useRef(false);
  const agentSpeakingRef = useRef(false);
  const voiceThreadIdRef = useRef<string | null>(null);
  const activeVoiceReplyRef = useRef<{
    threadId: string;
    messageId: string;
    text: string;
    badges: ChatToolBadge[];
  } | null>(null);

  const ensurePlayback = useCallback((): Pcm16PlaybackQueue => {
    playbackRef.current ??= new Pcm16PlaybackQueue((speaking) => {
      agentSpeakingRef.current = speaking;
      micStreamerRef.current?.setAgentSpeaking(speaking);
      if (speaking) {
        setOrbPose('speaking');
      } else if (voiceActiveRef.current) {
        setOrbPose('listening');
      } else {
        setOrbPose('idle');
      }
    });
    return playbackRef.current;
  }, []);

  const syncContext = useCallback((): void => {
    const ctrl = controllerRef.current;
    const phrases = buildMayaVocabularyPhrases(ctrl.inventory.items.map((item) => item.name));
    const instructions = buildMayaAgentInstructions(ctrl, 'voice', pendingCandidatesRef.current);
    void voiceDesktopClient.updateContext({
      sessionId: VOICE_SESSION_ID,
      instructions,
      vocabularyPhrases: phrases,
      tools: [...MAYA_AGENT_TOOLS],
    });
  }, [controllerRef, pendingCandidatesRef]);

  const interruptVoiceOutput = useCallback((): void => {
    const playedMs = playbackRef.current?.stopAndGetPlayedMs() ?? 0;
    void voiceDesktopClient.interruptSession({
      sessionId: VOICE_SESSION_ID,
      audioEndMs: playedMs,
    });
    if (voiceActiveRef.current) {
      setOrbPose('listening');
    }
  }, []);

  const stopVoiceSession = useCallback(async (): Promise<void> => {
    voiceActiveRef.current = false;
    setVoiceActive(false);
    setVoiceConnecting(false);
    setOrbPose('idle');
    activeVoiceReplyRef.current = null;
    await micStreamerRef.current?.stop();
    playbackRef.current?.stopAndGetPlayedMs();
    await voiceDesktopClient.stopSession({ sessionId: VOICE_SESSION_ID });
  }, []);

  useEffect(() => {
    const handleEvent = (event: VoiceBridgeServerEvent): void => {
      if (event.sessionId !== VOICE_SESSION_ID) return;

      switch (event.kind) {
        case 'session_ready':
          setVoiceConnecting(false);
          setOrbPose('listening');
          return;

        case 'speech_started':
          if (agentSpeakingRef.current) {
            interruptVoiceOutput();
          } else {
            setOrbPose('listening');
          }
          setLiveReply('');
          return;

        case 'speech_stopped':
          setOrbPose('thinking');
          return;

        case 'user_transcript': {
          setLiveTranscript(event.transcript);
          setOrbPose('thinking');
          const appended = chatThreadsRef.current.appendMessage({
            ...(voiceThreadIdRef.current !== null ? { threadId: voiceThreadIdRef.current } : {}),
            role: 'user',
            content: event.transcript,
            source: 'voice',
          });
          voiceThreadIdRef.current = appended.threadId;
          activeVoiceReplyRef.current = null;
          return;
        }

        case 'response_started':
          if (!agentSpeakingRef.current) setOrbPose('thinking');
          return;

        case 'audio_delta':
          ensurePlayback().enqueuePcm16Base64(event.itemId, event.deltaBase64);
          return;

        case 'agent_transcript_delta': {
          setLiveReply((prev) => `${prev}${event.delta}`);
          const currentReply = activeVoiceReplyRef.current;
          if (currentReply === null) {
            const appended = chatThreadsRef.current.appendMessage({
              ...(voiceThreadIdRef.current !== null ? { threadId: voiceThreadIdRef.current } : {}),
              role: 'assistant',
              content: event.delta,
              source: 'voice',
            });
            voiceThreadIdRef.current = appended.threadId;
            activeVoiceReplyRef.current = {
              threadId: appended.threadId,
              messageId: appended.messageId,
              text: event.delta,
              badges: [],
            };
          } else {
            currentReply.text = `${currentReply.text}${event.delta}`;
            chatThreadsRef.current.updateMessage(currentReply.threadId, currentReply.messageId, {
              content: currentReply.text,
              toolBadges: currentReply.badges,
            });
          }
          return;
        }

        case 'function_call': {
          setOrbPose('thinking');
          const result = executeAgentTool(controllerRef.current, event.name, event.argumentsJson);
          if (result.badge !== undefined) {
            setLastVoiceBadge(result.badge);
            const currentReply = activeVoiceReplyRef.current;
            if (currentReply !== null) {
              currentReply.badges.push(result.badge);
              chatThreadsRef.current.updateMessage(currentReply.threadId, currentReply.messageId, {
                toolBadges: currentReply.badges,
              });
            } else {
              const appended = chatThreadsRef.current.appendMessage({
                ...(voiceThreadIdRef.current !== null ? { threadId: voiceThreadIdRef.current } : {}),
                role: 'assistant',
                content: result.message,
                source: 'voice',
                toolBadges: [result.badge],
              });
              voiceThreadIdRef.current = appended.threadId;
              activeVoiceReplyRef.current = {
                threadId: appended.threadId,
                messageId: appended.messageId,
                text: '',
                badges: [result.badge],
              };
            }
          }
          void voiceDesktopClient.submitToolOutput({
            sessionId: VOICE_SESSION_ID,
            callId: event.callId,
            output: JSON.stringify({ ok: result.ok, message: result.message, ...result.payload }),
          });
          syncContext();
          return;
        }

        case 'response_done':
          activeVoiceReplyRef.current = null;
          if (!agentSpeakingRef.current && voiceActiveRef.current) setOrbPose('listening');
          return;

        case 'error':
          setVoiceError(event.message);
          if (event.fatal) void stopVoiceSession();
          return;

        case 'closed':
          if (voiceActiveRef.current) {
            voiceActiveRef.current = false;
            setVoiceActive(false);
            setVoiceConnecting(false);
            setOrbPose('idle');
            void micStreamerRef.current?.stop();
            playbackRef.current?.stopAndGetPlayedMs();
          }
          return;

        case 'audio_done':
          return;
      }
    };

    const unsubscribe = voiceDesktopClient.subscribeEvents(handleEvent);
    return () => {
      unsubscribe();
    };
  }, [chatThreadsRef, controllerRef, ensurePlayback, interruptVoiceOutput, stopVoiceSession, syncContext]);

  useEffect(() => {
    return () => {
      void micStreamerRef.current?.stop();
      void playbackRef.current?.dispose();
      void voiceDesktopClient.stopSession({ sessionId: VOICE_SESSION_ID });
    };
  }, []);

  const toggleVoiceSession = useCallback(async (): Promise<void> => {
    setVoiceError(null);

    if (voiceActiveRef.current) {
      if (agentSpeakingRef.current) {
        interruptVoiceOutput();
        return;
      }
      await stopVoiceSession();
      return;
    }

    const latestSettingsRes = await voiceDesktopClient.getSettings();
    const configured = latestSettingsRes.ok ? latestSettingsRes.data.isConfigured : isConfiguredFallback;
    if (!configured) {
      setVoiceError('Add your ZOOM_API_KEY in Settings to start live voice.');
      return;
    }

    setVoiceConnecting(true);
    setLiveTranscript('');
    setLiveReply('');
    setLastVoiceBadge(null);
    setOrbPose('thinking');

    const ctrl = controllerRef.current;
    const phrases = buildMayaVocabularyPhrases(ctrl.inventory.items.map((item) => item.name));
    const instructions = buildMayaAgentInstructions(ctrl, 'voice', pendingCandidatesRef.current);

    const startRes = await voiceDesktopClient.startSession({
      sessionId: VOICE_SESSION_ID,
      mode: 'voice',
      instructions,
      vocabularyPhrases: phrases,
      tools: [...MAYA_AGENT_TOOLS],
    });

    if (!startRes.ok || !startRes.data) {
      setVoiceConnecting(false);
      setOrbPose('idle');
      setVoiceError(
        startRes.ok ? 'ZOOM_API_KEY is missing. Configure it in Settings.' : startRes.error.message,
      );
      return;
    }

    try {
      micStreamerRef.current ??= new PcmMicStreamer();
      ensurePlayback();
      voiceActiveRef.current = true;
      setVoiceActive(true);

      await micStreamerRef.current.start({
        onAudioChunkBase64: (audioBase64) => {
          if (!voiceActiveRef.current) return;
          void voiceDesktopClient.appendAudio({ sessionId: VOICE_SESSION_ID, audioBase64 });
        },
        onLocalBargeIn: () => {
          if (agentSpeakingRef.current) interruptVoiceOutput();
        },
      });
    } catch (err: unknown) {
      await stopVoiceSession();
      setVoiceError(
        err instanceof Error
          ? err.message
          : 'Microphone access was blocked. Allow microphone permission to use voice.',
      );
    }
  }, [
    controllerRef,
    ensurePlayback,
    interruptVoiceOutput,
    isConfiguredFallback,
    pendingCandidatesRef,
    stopVoiceSession,
  ]);

  const dismissVoiceError = useCallback((): void => {
    setVoiceError(null);
  }, []);

  return {
    voiceActive,
    voiceConnecting,
    orbPose,
    liveTranscript,
    liveReply,
    lastVoiceBadge,
    voiceError,
    dismissVoiceError,
    toggleVoiceSession,
    stopVoiceSession,
  };
}
