import { Suspense, useMemo } from 'react';
import type { OnboardingProfile } from '@pos/shared/onboarding';
import {
  DashboardSidebar,
  type DashboardNavItem,
} from '@/components/application/dashboard/dashboard-sidebar';
import { Button } from '@/components/base/buttons/button';
import { MayaAgentProvider } from '@/features/agent';
import {
  ChatPage,
  ChatSkeleton,
  ChatThreadsProvider,
  useChatThreads,
} from '@/features/chat';
import { DashboardPage, DashboardSkeleton } from '@/features/dashboard';
import { InventoryPage, InventoryProvider } from '@/features/inventory';
import {
  PosSettingsModal,
  ShiftHeaderControl,
  StoreOperationsProvider,
} from '@/features/operations';
import { PosCartProvider, PosPage, PosSkeleton } from '@/features/pos';
import { SalesPage } from '@/features/sales';
import { TasksBoard, TasksProvider } from '@/features/tasks';
import { FloatingVoiceOrb } from '@/features/voice';
import {
  ChatIcon,
  DashboardIcon,
  InventoryIcon,
  PlusIcon,
  PosIcon,
  SalesIcon,
  SettingsIcon,
  SidebarToggleIcon,
  TasksIcon,
  TrashIcon,
} from '@/ui/icons';
import { TablePageSkeleton } from '@/ui/TablePageSkeleton';
import {
  isAppPage,
  NavigationProvider,
  useNavigation,
} from '../NavigationContext';

const NAV_ITEMS: readonly DashboardNavItem[] = [
  { key: 'chat', label: 'Chat', icon: ChatIcon },
  { key: 'dashboard', label: 'Dashboard', icon: DashboardIcon },
  { key: 'inventory', label: 'Inventory', icon: InventoryIcon },
  { key: 'pos', label: 'POS', icon: PosIcon },
  { key: 'sales', label: 'Sales', icon: SalesIcon },
  { key: 'tasks', label: 'Tasks', icon: TasksIcon },
];

const THREAD_PREFIX = 'thread:';

function AppShellWorkspace() {
  const { activePage, setActivePage, settingsOpen, setSettingsOpen } = useNavigation();

  const { threads, activeThreadId, activeThread, startNewChat, selectThread, deleteThread } =
    useChatThreads();

  const current = NAV_ITEMS.find((item) => item.key === activePage) ?? NAV_ITEMS[0];

  const chatHistoryItems = useMemo<readonly DashboardNavItem[]>(
    () =>
      threads.map((thread) => ({
        key: `${THREAD_PREFIX}${thread.id}`,
        label: thread.title,
        icon: ChatIcon,
      })),
    [threads],
  );

  const sidebarSelectedKey =
    activePage === 'chat' && activeThreadId !== null
      ? `${THREAD_PREFIX}${activeThreadId}`
      : activePage;

  const handleSidebarSelect = (key: string): void => {
    if (key.startsWith(THREAD_PREFIX)) {
      const threadId = key.slice(THREAD_PREFIX.length);
      selectThread(threadId);
      setActivePage('chat');

      return;
    }

    if (isAppPage(key)) {
      setActivePage(key);
    }
  };

  return (
    <div className="flex h-screen w-full bg-background-full">
      <DashboardSidebar
        title="Nami"
        items={NAV_ITEMS}
        section={{
          title: 'Chat history',
          items: chatHistoryItems,
          emptyLabel: 'No chats yet',
        }}
        footerAction={{
          label: 'Settings',
          icon: SettingsIcon,
          onClick: () => {
            setSettingsOpen(true);
          },
        }}
        selected={sidebarSelectedKey}
        onSelect={handleSidebarSelect}
        toggleIcon={SidebarToggleIcon}
      />

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-separator-border px-6">
          <h1 className="truncate text-body-medium text-text-primary">
            {activePage === 'chat' && activeThread !== null
              ? activeThread.title
              : current?.label}
          </h1>

          {activePage === 'pos' && (
            <div className="flex items-center gap-2.5">
              <ShiftHeaderControl />
              <Button
                variant="secondary"
                size="small"
                iconOnly
                leadingIcon={SettingsIcon}
                aria-label="POS settings"
                onClick={() => {
                  setSettingsOpen(true);
                }}
              />
            </div>
          )}

          {activePage === 'chat' && (
            <div className="flex items-center gap-2">
              {activeThread !== null && (
                <Button
                  variant="ghost"
                  size="small"
                  iconOnly
                  leadingIcon={TrashIcon}
                  aria-label="Delete current chat"
                  onClick={() => {
                    deleteThread(activeThread.id);
                  }}
                />
              )}
              <Button
                variant="secondary"
                size="small"
                leadingIcon={PlusIcon}
                onClick={startNewChat}
              >
                New chat
              </Button>
            </div>
          )}
        </header>

        <section className="min-h-0 flex-1 overflow-auto">
          {activePage === 'chat' && (
            <Suspense fallback={<ChatSkeleton />}>
              <ChatPage />
            </Suspense>
          )}
          {activePage === 'dashboard' && (
            <Suspense fallback={<DashboardSkeleton />}>
              <DashboardPage />
            </Suspense>
          )}
          {activePage === 'inventory' && (
            <Suspense fallback={<TablePageSkeleton />}>
              <InventoryPage />
            </Suspense>
          )}
          {activePage === 'pos' && (
            <Suspense fallback={<PosSkeleton />}>
              <PosPage />
            </Suspense>
          )}
          {activePage === 'sales' && (
            <Suspense fallback={<TablePageSkeleton />}>
              <SalesPage />
            </Suspense>
          )}
          {activePage === 'tasks' && <TasksBoard />}
        </section>
      </main>

      <PosSettingsModal
        isOpen={settingsOpen}
        onClose={() => {
          setSettingsOpen(false);
        }}
      />
      <FloatingVoiceOrb />
    </div>
  );
}

export interface AppShellProps {
  readonly profile?: OnboardingProfile;
  readonly isDemoSeeded?: boolean;
}

export function AppShell({ profile, isDemoSeeded = false }: AppShellProps) {
  return (
    <NavigationProvider
      isDemoSeeded={isDemoSeeded}
      {...(profile !== undefined
        ? { businessName: profile.businessName, ownerName: profile.ownerName }
        : {})}
    >
      <InventoryProvider>
        <StoreOperationsProvider>
          <PosCartProvider>
            <TasksProvider>
              <ChatThreadsProvider>
                <MayaAgentProvider>
                  <AppShellWorkspace />
                </MayaAgentProvider>
              </ChatThreadsProvider>
            </TasksProvider>
          </PosCartProvider>
        </StoreOperationsProvider>
      </InventoryProvider>
    </NavigationProvider>
  );
}
