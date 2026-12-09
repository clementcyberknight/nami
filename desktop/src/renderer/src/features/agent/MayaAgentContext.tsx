import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  AiProviderId,
  AiSdkSettings,
  SaveAiSdkSettingsInput,
} from '@pos/shared/aiAgent';
import type { ChatToolBadge } from '@pos/shared/chat';
import type { MemoryBriefing, MemoryCommand, MemoryCommandResult } from '@pos/shared/memory';
import type { Result } from '@pos/shared/result';
import type { SaveVoiceAgentSettingsInput, VoiceAgentSettings } from '@pos/shared/voiceAgent';
import { useAiSdkSettings } from '@/api/useAiAgent';
import { useRelateMemory } from '@/api/useRelateMemory';
import { useVoiceAgentSettings } from '@/api/useVoiceAgent';
import { useChatThreads } from '@/features/chat/ChatThreadsContext';
import { useInventory } from '@/features/inventory';
import { useStoreOperations } from '@/features/operations';
import { usePosCart } from '@/features/pos/PosCartContext';
import { useNavigation } from '@/features/shell/NavigationContext';
import { useTasks } from '@/features/tasks/TasksContext';
import type { OrbPose } from '@/features/voice/types';
import type { ProductCandidate } from './candidates';
import type { AgentAppController } from './executor';
import { useChatAgentSession } from './hooks/useChatAgentSession';
import { useLiveVoiceSession } from './hooks/useLiveVoiceSession';
import { useProactiveReminders } from './hooks/useProactiveReminders';

export interface MayaAgentContextValue {
  readonly voiceSettings: VoiceAgentSettings;
  readonly isSettingsLoading: boolean;
  readonly saveVoiceSettings: (
    input: SaveVoiceAgentSettingsInput,
  ) => Promise<Result<VoiceAgentSettings>>;
  readonly refreshVoiceSettings: () => Promise<void>;
  readonly aiSettings: AiSdkSettings;
  readonly isAiSettingsLoading: boolean;
  readonly saveAiSettings: (input: SaveAiSdkSettingsInput) => Promise<Result<AiSdkSettings>>;
  readonly memoryBriefing: MemoryBriefing | null;
  readonly executeMemoryCommand: (command: MemoryCommand) => Promise<Result<MemoryCommandResult>>;
  readonly refreshMemoryBriefing: () => Promise<void>;
  readonly voiceActive: boolean;
  readonly voiceConnecting: boolean;
  readonly orbPose: OrbPose;
  readonly liveTranscript: string;
  readonly liveReply: string;
  readonly lastVoiceBadge: ChatToolBadge | null;
  readonly voiceError: string | null;
  readonly dismissVoiceError: () => void;
  readonly proactiveSpeaking: boolean;
  readonly proactiveReminderText: string | null;
  readonly proactiveReminderBadge: ChatToolBadge | null;
  readonly dismissProactiveReminder: () => void;
  readonly toggleVoiceSession: () => Promise<void>;
  readonly stopVoiceSession: () => Promise<void>;
  readonly isChatThinking: boolean;
  readonly thinkingLabel: string;
  readonly selectedProvider: AiProviderId;
  readonly setSelectedProvider: (provider: AiProviderId) => void;
  readonly sendChatMessage: (text: string) => Promise<void>;
  readonly stopChatTurn: () => Promise<void>;
}

const MayaAgentContext = createContext<MayaAgentContextValue | null>(null);

export function MayaAgentProvider({ children }: { readonly children: ReactNode }) {
  const navigation = useNavigation();
  const inventory = useInventory();
  const operations = useStoreOperations();
  const posCart = usePosCart();
  const tasks = useTasks();
  const chatThreads = useChatThreads();

  const {
    settings: voiceSettings,
    isLoading: isSettingsLoading,
    saveSettings: saveVoiceSettings,
    refreshSettings: refreshVoiceSettings,
  } = useVoiceAgentSettings();

  const { aiSettings, isAiSettingsLoading, saveAiSettings } = useAiSdkSettings();
  const { memoryBriefing, executeMemoryCommand, refreshMemoryBriefing } = useRelateMemory();

  const memoryBriefingRef = useRef<MemoryBriefing | null>(memoryBriefing);
  useEffect(() => {
    memoryBriefingRef.current = memoryBriefing;
  }, [memoryBriefing]);

  const [pendingCandidates, setPendingCandidates] = useState<readonly ProductCandidate[]>([]);
  const pendingCandidatesRef = useRef<readonly ProductCandidate[]>(pendingCandidates);

  const setCandidatesBoth = useCallback((next: readonly ProductCandidate[]): void => {
    pendingCandidatesRef.current = next;
    setPendingCandidates(next);
  }, []);

  const controllerRef = useRef<AgentAppController>({
    navigation,
    inventory,
    operations,
    posCart,
    tasks,
    pendingCandidates,
    setPendingCandidates: setCandidatesBoth,
    memoryBriefing,
  });

  useEffect(() => {
    controllerRef.current = {
      navigation,
      inventory,
      operations,
      posCart,
      tasks,
      pendingCandidates,
      setPendingCandidates: setCandidatesBoth,
      memoryBriefing,
    };
  }, [
    navigation,
    inventory,
    operations,
    posCart,
    tasks,
    pendingCandidates,
    setCandidatesBoth,
    memoryBriefing,
  ]);

  const chatThreadsRef = useRef(chatThreads);
  useEffect(() => {
    chatThreadsRef.current = chatThreads;
  }, [chatThreads]);

  const voice = useLiveVoiceSession({
    controllerRef,
    pendingCandidatesRef,
    chatThreadsRef,
    memoryBriefingRef,
    executeMemoryCommand,
    isConfiguredFallback: voiceSettings.isConfigured,
  });

  const chat = useChatAgentSession({
    controllerRef,
    chatThreadsRef,
    defaultProvider: aiSettings.preferredProvider,
    onTurnFinished: () => {
      void refreshMemoryBriefing();
    },
  });

  const proactive = useProactiveReminders({
    chatThreadsRef,
    voiceActive: voice.voiceActive,
    onReminderTriggered: () => {
      void refreshMemoryBriefing();
    },
  });

  const effectiveOrbPose: OrbPose =
    !voice.voiceActive && proactive.proactiveSpeaking ? 'speaking' : voice.orbPose;

  const toggleOrInterruptVoice = useCallback(async (): Promise<void> => {
    if (!voice.voiceActive && proactive.proactiveSpeaking) {
      proactive.dismissProactiveReminder();

      return;
    }

    proactive.dismissProactiveReminder();
    await voice.toggleVoiceSession();
  }, [proactive, voice]);

  const value = useMemo<MayaAgentContextValue>(
    () => ({
      voiceSettings,
      isSettingsLoading,
      saveVoiceSettings,
      refreshVoiceSettings,
      aiSettings,
      isAiSettingsLoading,
      saveAiSettings,
      memoryBriefing,
      executeMemoryCommand,
      refreshMemoryBriefing,
      ...voice,
      orbPose: effectiveOrbPose,
      toggleVoiceSession: toggleOrInterruptVoice,
      ...proactive,
      ...chat,
    }),
    [
      voiceSettings,
      isSettingsLoading,
      saveVoiceSettings,
      refreshVoiceSettings,
      aiSettings,
      isAiSettingsLoading,
      saveAiSettings,
      memoryBriefing,
      executeMemoryCommand,
      refreshMemoryBriefing,
      voice,
      effectiveOrbPose,
      toggleOrInterruptVoice,
      proactive,
      chat,
    ],
  );

  return <MayaAgentContext.Provider value={value}>{children}</MayaAgentContext.Provider>;
}

export function useMayaAgent(): MayaAgentContextValue {
  const context = useContext(MayaAgentContext);

  if (context === null) {
    throw new Error('useMayaAgent must be used inside a MayaAgentProvider');
  }

  return context;
}
