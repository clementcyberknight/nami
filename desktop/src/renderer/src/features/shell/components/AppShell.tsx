import { Suspense, useState } from 'react';
import {
  DashboardSidebar,
  type DashboardNavItem,
} from '@/components/application/dashboard/dashboard-sidebar';
import {
  ChatIcon,
  DashboardIcon,
  InventoryIcon,
  PosIcon,
  SalesIcon,
  SidebarToggleIcon,
  TasksIcon,
} from '@/ui/icons';
import { TasksBoard } from '@/features/tasks';
import { DashboardPage, DashboardSkeleton } from '@/features/dashboard';
import { FloatingVoiceOrb } from '@/features/voice';

const NAV_ITEMS: readonly DashboardNavItem[] = [
  { key: 'chat', label: 'Chat', icon: ChatIcon },
  { key: 'dashboard', label: 'Dashboard', icon: DashboardIcon },
  { key: 'inventory', label: 'Inventory', icon: InventoryIcon },
  { key: 'pos', label: 'POS', icon: PosIcon },
  { key: 'sales', label: 'Sales', icon: SalesIcon },
  { key: 'tasks', label: 'Tasks', icon: TasksIcon },
];

export function AppShell() {
  const [selected, setSelected] = useState<string>('dashboard');
  const current = NAV_ITEMS.find((item) => item.key === selected) ?? NAV_ITEMS[0];

  return (
    <div className="flex h-screen w-full bg-background-full">
      <DashboardSidebar
        title="Maya"
        items={NAV_ITEMS}
        section={{ title: 'Chat history', items: [], emptyLabel: 'No chats yet' }}
        selected={selected}
        onSelect={setSelected}
        toggleIcon={SidebarToggleIcon}
      />

      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center border-b border-separator-border px-6">
          <h1 className="text-body-medium text-text-primary">{current?.label}</h1>
        </header>
        <section className="min-h-0 flex-1 overflow-auto">
          {selected === 'dashboard' && (
            <Suspense fallback={<DashboardSkeleton />}>
              <DashboardPage />
            </Suspense>
          )}
          {selected === 'tasks' && <TasksBoard />}
        </section>
      </main>
      <FloatingVoiceOrb />
    </div>
  );
}
