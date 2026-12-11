import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { AgentChatStreamEvent, AiProviderId } from '@pos/shared/aiAgent';
import type { ChatToolBadge, ChatToolStep } from '@pos/shared/chat';
import { aiAgentDesktopClient } from '@/api/useAiAgent';
import type { ChatThreadsContextValue } from '@/features/chat/ChatThreadsContext';
import { createRendererLogger, describeError } from '@/lib/logger';
import { applyAgentUiAction, buildAgentAppSnapshot } from '../coreBridge';
import type { AgentAppController } from '../executor';

const logger = createRendererLogger('chat-agent-session');

interface MutableMessagePatch {
  content?: string;
  toolBadges?: readonly ChatToolBadge[];
  toolSteps?: readonly ChatToolStep[];
  reasoning?: string;
}

interface ActiveSdkChatStream {
  readonly requestId: string;
  readonly threadId: string;
  readonly assistantMessageId: string;
  accumulatedText: string;
  accumulatedReasoning: string;
  readonly steps: ChatToolStep[];
  readonly badges: ChatToolBadge[];
}

export interface UseChatAgentSessionParams {
  readonly controllerRef: RefObject<AgentAppController>;
  readonly chatThreadsRef: RefObject<ChatThreadsContextValue>;
  readonly defaultProvider: AiProviderId;
  readonly onTurnFinished?: () => void;
}

export interface ChatAgentSessionState {
  readonly isChatThinking: boolean;
  readonly thinkingLabel: string;
  readonly selectedProvider: AiProviderId;
  readonly setSelectedProvider: (provider: AiProviderId) => void;
  readonly sendChatMessage: (text: string) => Promise<void>;
  readonly stopChatTurn: () => Promise<void>;
}

export function useChatAgentSession({
  controllerRef,
  chatThreadsRef,
  defaultProvider,
  onTurnFinished,
}: UseChatAgentSessionParams): ChatAgentSessionState {
  const [isChatThinking, setIsChatThinking] = useState(false);
  const [thinkingLabel, setThinkingLabel] = useState('Thinking');
  const [providerOverride, setProviderOverride] = useState<AiProviderId | null>(null);
  const selectedProvider: AiProviderId = providerOverride ?? defaultProvider;

  const setSelectedProvider = useCallback((next: AiProviderId): void => {
    setProviderOverride(next);
  }, []);

  const onTurnFinishedRef = useRef(onTurnFinished);
  useEffect(() => {
    onTurnFinishedRef.current = onTurnFinished;
  }, [onTurnFinished]);

  const activeStreamRef = useRef<ActiveSdkChatStream | null>(null);

  useEffect(() => {
    const handleStreamEvent = (event: AgentChatStreamEvent): void => {
      const stream = activeStreamRef.current;

      if (stream?.requestId !== event.requestId) return;

      switch (event.kind) {
        case 'turn_started':
          setThinkingLabel('Thinking');

          return;

        case 'tool_step': {
          const existingIdx = stream.steps.findIndex(
            (item) => item.toolCallId === event.step.toolCallId,
          );

          if (existingIdx >= 0) {
            stream.steps[existingIdx] = event.step;
          } else {
            stream.steps.push(event.step);
          }

          if (event.badge !== undefined) {
            stream.badges.push(event.badge);
          }

          setThinkingLabel(event.step.label);
          chatThreadsRef.current.updateMessage(stream.threadId, stream.assistantMessageId, {
            toolSteps: stream.steps,
            toolBadges: stream.badges,
          });

          return;
        }

        case 'ui_action':
          applyAgentUiAction(controllerRef.current, event.action);

          return;

        case 'reasoning_delta':
          stream.accumulatedReasoning = `${stream.accumulatedReasoning}${event.delta}`;
          chatThreadsRef.current.updateMessage(stream.threadId, stream.assistantMessageId, {
            reasoning: stream.accumulatedReasoning,
          });

          return;

        case 'text_delta':
          stream.accumulatedText = `${stream.accumulatedText}${event.delta}`;
          chatThreadsRef.current.updateMessage(stream.threadId, stream.assistantMessageId, {
            content: stream.accumulatedText,
            toolSteps: stream.steps,
            toolBadges: stream.badges,
          });

          return;

        case 'turn_completed': {
          const finalContent =
            event.fullText.trim() !== ''
              ? event.fullText
              : stream.accumulatedText.trim() !== ''
                ? stream.accumulatedText
                : 'Completed.';

          const finalPatch: MutableMessagePatch = {
            content: finalContent,
            toolSteps: stream.steps,
            toolBadges: stream.badges,
          };

          if (stream.accumulatedReasoning !== '') {
            finalPatch.reasoning = stream.accumulatedReasoning;
          }

          chatThreadsRef.current.updateMessage(
            stream.threadId,
            stream.assistantMessageId,
            finalPatch,
          );
          activeStreamRef.current = null;
          setIsChatThinking(false);
          setThinkingLabel('Thinking');
          onTurnFinishedRef.current?.();

          return;
        }

        case 'turn_error':
          logger.warn('Personal AI Agent stream ended with error', {
            requestId: event.requestId,
            reason: event.message,
          });
          chatThreadsRef.current.updateMessage(stream.threadId, stream.assistantMessageId, {
            content:
              stream.accumulatedText.trim() !== ''
                ? stream.accumulatedText
                : `Unable to complete that request: ${event.message}`,
            toolSteps: stream.steps,
            toolBadges: stream.badges,
          });
          activeStreamRef.current = null;
          setIsChatThinking(false);
          setThinkingLabel('Thinking');

          return;
      }
    };

    const unsubscribe = aiAgentDesktopClient.subscribeChatEvents(handleStreamEvent);

    return () => {
      unsubscribe();
    };
  }, [chatThreadsRef, controllerRef]);

  const stopChatTurn = useCallback(async (): Promise<void> => {
    const stream = activeStreamRef.current;

    if (stream === null) return;
    const { requestId, threadId, assistantMessageId, accumulatedText, steps, badges } = stream;
    activeStreamRef.current = null;
    setIsChatThinking(false);
    setThinkingLabel('Thinking');

    if (accumulatedText.trim() === '') {
      chatThreadsRef.current.updateMessage(threadId, assistantMessageId, {
        content: 'Stopped.',
        toolSteps: steps,
        toolBadges: badges,
      });
    }

    try {
      const res = await aiAgentDesktopClient.cancelChatTurn({ requestId });

      if (!res.ok) {
        logger.warn('Cancel chat turn returned error', {
          requestId,
          code: res.error.code,
          reason: res.error.message,
        });
      }
    } catch (err: unknown) {
      logger.error('Failed to cancel AI SDK chat turn', describeError(err));
    }
  }, [chatThreadsRef]);

  const sendChatMessage = useCallback(
    async (rawText: string): Promise<void> => {
      const clean = rawText.trim();

      if (!clean || isChatThinking) return;

      const priorMessages = (chatThreadsRef.current.activeThread?.messages ?? [])
        .filter((msg) => msg.content.trim() !== '')
        .slice(-36)
        .map((msg) => ({
          role: msg.role,
          content: msg.content,
        }));

      const userEntry = chatThreadsRef.current.appendMessage({
        role: 'user',
        content: clean,
        source: 'chat',
      });

      const assistantEntry = chatThreadsRef.current.appendMessage({
        threadId: userEntry.threadId,
        role: 'assistant',
        content: '',
        source: 'chat',
      });

      const requestId = crypto.randomUUID();
      activeStreamRef.current = {
        requestId,
        threadId: userEntry.threadId,
        assistantMessageId: assistantEntry.messageId,
        accumulatedText: '',
        accumulatedReasoning: '',
        steps: [],
        badges: [],
      };

      setIsChatThinking(true);
      setThinkingLabel('Thinking');

      try {
        const snapshot = buildAgentAppSnapshot(controllerRef.current);

        const startRes = await aiAgentDesktopClient.runChatTurn({
          requestId,
          providerOverride: selectedProvider,
          prompt: clean,
          history: priorMessages,
          snapshot,
        });

        if (!startRes.ok) {
          logger.warn('Failed to start AI SDK chat turn', {
            requestId,
            code: startRes.error.code,
            reason: startRes.error.message,
          });
          activeStreamRef.current = null;
          chatThreadsRef.current.updateMessage(userEntry.threadId, assistantEntry.messageId, {
            content: `Could not reach Nami core: ${startRes.error.message}`,
          });
          setIsChatThinking(false);
          setThinkingLabel('Thinking');
        }
      } catch (err: unknown) {
        logger.error('Unexpected error dispatching AI SDK chat turn', describeError(err));
        activeStreamRef.current = null;
        chatThreadsRef.current.updateMessage(userEntry.threadId, assistantEntry.messageId, {
          content: 'An unexpected error occurred while starting Nami.',
        });
        setIsChatThinking(false);
        setThinkingLabel('Thinking');
      }
    },
    [chatThreadsRef, controllerRef, isChatThinking, selectedProvider],
  );

  return {
    isChatThinking,
    thinkingLabel,
    selectedProvider,
    setSelectedProvider,
    sendChatMessage,
    stopChatTurn,
  };
}
