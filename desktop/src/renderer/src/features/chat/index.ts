import { lazy } from 'react';

export { ChatThreadsProvider, useChatThreads } from './ChatThreadsContext';

export { ChatSkeleton } from './components/ChatSkeleton';

export type { ChatMessage, ChatThread, ChatToolBadge } from './types';

export const ChatPage = lazy(async () => {
  const module = await import('./components/ChatPage');

  return { default: module.ChatPage };
});
