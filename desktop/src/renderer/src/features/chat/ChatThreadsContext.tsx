import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  parseStoredChatThreads,
  type ChatMessage,
  type ChatThread,
  type ChatToolBadge,
  type ChatToolStep,
} from '@pos/shared/chat';
import { createRendererLogger, describeError } from '@/lib/logger';

const STORAGE_KEY = 'maya.chatThreads.v1';
const logger = createRendererLogger('chat-threads');

function loadInitialThreads(): readonly ChatThread[] {
  let raw: string | null;

  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch (err: unknown) {
    logger.warn('Failed to read chat threads from localStorage', describeError(err));

    return [];
  }

  if (raw === null || raw.trim() === '') return [];
  const parsed = parseStoredChatThreads(raw);

  if (!parsed.ok) {
    logger.warn('Stored chat threads failed validation; starting fresh', {
      code: parsed.error.code,
      reason: parsed.error.message,
    });

    return [];
  }

  return parsed.data;
}

function summarizeTitle(text: string): string {
  const cleaned = text.trim().replace(/\s+/g, ' ');

  if (cleaned.length <= 36) return cleaned || 'New chat';

  return `${cleaned.slice(0, 35).trimEnd()}…`;
}

export interface AppendMessageInput {
  readonly threadId?: string | undefined;
  readonly role: 'user' | 'assistant';
  readonly content: string;
  readonly source?: 'chat' | 'voice' | undefined;
  readonly toolBadges?: readonly ChatToolBadge[] | undefined;
  readonly toolSteps?: readonly ChatToolStep[] | undefined;
  readonly reasoning?: string | undefined;
}

export interface ChatMessagePatch {
  readonly content?: string;
  readonly toolBadges?: readonly ChatToolBadge[];
  readonly toolSteps?: readonly ChatToolStep[];
  readonly reasoning?: string;
}

export interface AppendMessageResult {
  readonly threadId: string;
  readonly messageId: string;
}

export interface ChatThreadsContextValue {
  readonly threads: readonly ChatThread[];
  readonly activeThreadId: string | null;
  readonly activeThread: ChatThread | null;
  readonly startNewChat: () => void;
  readonly selectThread: (threadId: string) => void;
  readonly ensureThread: (seedTitle?: string) => string;
  readonly appendMessage: (input: AppendMessageInput) => AppendMessageResult;
  readonly updateMessage: (
    threadId: string,
    messageId: string,
    patch: ChatMessagePatch,
  ) => void;
  readonly deleteThread: (threadId: string) => void;
}

const ChatThreadsContext = createContext<ChatThreadsContextValue | null>(null);

export function ChatThreadsProvider({ children }: { readonly children: ReactNode }) {
  const [threads, setThreads] = useState<readonly ChatThread[]>(loadInitialThreads);

  const [activeThreadId, setActiveThreadId] = useState<string | null>(() => {
    const initial = loadInitialThreads();

    return initial[0]?.id ?? null;
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(threads));
    } catch (err: unknown) {
      logger.error('Failed to persist chat threads to localStorage', {
        threadCount: threads.length,
        ...describeError(err),
      });
    }
  }, [threads]);

  const activeThread = useMemo(
    () => (activeThreadId === null ? null : threads.find((thread) => thread.id === activeThreadId) ?? null),
    [threads, activeThreadId],
  );

  const startNewChat = useCallback((): void => {
    setActiveThreadId(null);
  }, []);

  const selectThread = useCallback((threadId: string): void => {
    setActiveThreadId(threadId);
  }, []);

  const ensureThread = useCallback(
    (seedTitle?: string): string => {
      if (activeThreadId !== null && threads.some((thread) => thread.id === activeThreadId)) {
        return activeThreadId;
      }

      const now = new Date().toISOString();
      const id = crypto.randomUUID();

      const created: ChatThread = {
        id,
        title: seedTitle !== undefined && seedTitle.trim() !== '' ? summarizeTitle(seedTitle) : 'New chat',
        createdAt: now,
        updatedAt: now,
        messages: [],
      };

      setThreads((current) => [created, ...current]);
      setActiveThreadId(id);

      return id;
    },
    [activeThreadId, threads],
  );

  const appendMessage = useCallback(
    (input: AppendMessageInput): AppendMessageResult => {
      const now = new Date().toISOString();
      const messageId = crypto.randomUUID();
      const targetId = input.threadId ?? activeThreadId ?? crypto.randomUUID();

      const message: ChatMessage = {
        id: messageId,
        role: input.role,
        content: input.content,
        createdAt: now,
      };

      if (input.source !== undefined) {
        message.source = input.source;
      }

      if (input.toolBadges !== undefined && input.toolBadges.length > 0) {
        message.toolBadges = [...input.toolBadges];
      }

      if (input.toolSteps !== undefined && input.toolSteps.length > 0) {
        message.toolSteps = [...input.toolSteps];
      }

      if (input.reasoning !== undefined && input.reasoning !== '') {
        message.reasoning = input.reasoning;
      }

      setThreads((current) => {
        const existing = current.find((thread) => thread.id === targetId);

        if (existing === undefined) {
          const created: ChatThread = {
            id: targetId,
            title: input.role === 'user' ? summarizeTitle(input.content) : 'Voice session',
            createdAt: now,
            updatedAt: now,
            messages: [message],
          };

          return [created, ...current];
        }

        const shouldRetitle =
          (existing.title === 'New chat' || existing.messages.length === 0) &&
          input.role === 'user' &&
          input.content.trim() !== '';

        const updated: ChatThread = {
          ...existing,
          title: shouldRetitle ? summarizeTitle(input.content) : existing.title,
          updatedAt: now,
          messages: [...existing.messages, message],
        };

        return [updated, ...current.filter((thread) => thread.id !== targetId)];
      });

      if (input.threadId === undefined) {
        setActiveThreadId(targetId);
      }

      return { threadId: targetId, messageId };
    },
    [activeThreadId],
  );

  const updateMessage = useCallback(
    (threadId: string, messageId: string, patch: ChatMessagePatch): void => {
      const now = new Date().toISOString();
      setThreads((current) =>
        current.map((thread) => {
          if (thread.id !== threadId) return thread;

          return {
            ...thread,
            updatedAt: now,
            messages: thread.messages.map((msg) => {
              if (msg.id !== messageId) return msg;
              const updatedMsg: ChatMessage = { ...msg };

              if (patch.content !== undefined) updatedMsg.content = patch.content;

              if (patch.toolBadges !== undefined) updatedMsg.toolBadges = [...patch.toolBadges];

              if (patch.toolSteps !== undefined) updatedMsg.toolSteps = [...patch.toolSteps];

              if (patch.reasoning !== undefined) updatedMsg.reasoning = patch.reasoning;

              return updatedMsg;
            }),
          };
        }),
      );
    },
    [],
  );

  const deleteThread = useCallback((threadId: string): void => {
    setThreads((current) => current.filter((thread) => thread.id !== threadId));
    setActiveThreadId((current) => (current === threadId ? null : current));
  }, []);

  const value = useMemo<ChatThreadsContextValue>(
    () => ({
      threads,
      activeThreadId,
      activeThread,
      startNewChat,
      selectThread,
      ensureThread,
      appendMessage,
      updateMessage,
      deleteThread,
    }),
    [
      threads,
      activeThreadId,
      activeThread,
      startNewChat,
      selectThread,
      ensureThread,
      appendMessage,
      updateMessage,
      deleteThread,
    ],
  );

  return <ChatThreadsContext.Provider value={value}>{children}</ChatThreadsContext.Provider>;
}

export function useChatThreads(): ChatThreadsContextValue {
  const context = useContext(ChatThreadsContext);

  if (context === null) {
    throw new Error('useChatThreads must be used inside a ChatThreadsProvider');
  }

  return context;
}
