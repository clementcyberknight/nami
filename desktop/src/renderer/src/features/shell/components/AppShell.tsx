import { Suspense, useState } from 'react';
import {
  DashboardSidebar,
  type DashboardNavItem,
} from '@/components/application/dashboard/dashboard-sidebar';
import { Button } from '@/components/base/buttons/button';
import { DashboardPage, DashboardSkeleton } from '@/features/dashboard';
import { InventoryPage, InventoryProvider } from '@/features/inventory';
import {
  PosSettingsModal,
  ShiftHeaderControl,
  StoreOperationsProvider,
} from '@/features/operations';
import { PosPage, PosSkeleton } from '@/features/pos';
import { SalesPage } from '@/features/sales';
import { TasksBoard } from '@/features/tasks';
import { FloatingVoiceOrb } from '@/features/voice';
import {
  ChatIcon,
  DashboardIcon,
  InventoryIcon,
  PosIcon,
  SalesIcon,
  SettingsIcon,
  SidebarToggleIcon,
  TasksIcon,
} from '@/ui/icons';
import { TablePageSkeleton } from '@/ui/TablePageSkeleton';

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
  const [settingsOpen, setSettingsOpen] = useState(false);
  const current = NAV_ITEMS.find((item) => item.key === selected) ?? NAV_ITEMS[0];

  return (
    <InventoryProvider>
      <StoreOperationsProvider>
        <div className="flex h-screen w-full bg-background-full">
          <DashboardSidebar
            title="Maya"
            items={NAV_ITEMS}
            section={{ title: 'Chat history', items: [], emptyLabel: 'No chats yet' }}
            footerAction={{
              label: 'Settings',
              icon: SettingsIcon,
              onClick: () => {
                setSettingsOpen(true);
              },
            }}
            selected={selected}
            onSelect={setSelected}
            toggleIcon={SidebarToggleIcon}
          />

          <main className="flex min-w-0 flex-1 flex-col">
            <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-separator-border px-6">
              <h1 className="text-body-medium text-text-primary">{current?.label}</h1>
              {selected === 'pos' && (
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
            </header>
            <section className="min-h-0 flex-1 overflow-auto">
              {selected === 'dashboard' && (
                <Suspense fallback={<DashboardSkeleton />}>
                  <DashboardPage />
                </Suspense>
              )}
              {selected === 'inventory' && (
                <Suspense fallback={<TablePageSkeleton />}>
                  <InventoryPage />
                </Suspense>
              )}
              {selected === 'pos' && (
                <Suspense fallback={<PosSkeleton />}>
                  <PosPage />
                </Suspense>
              )}
              {selected === 'sales' && (
                <Suspense fallback={<TablePageSkeleton />}>
                  <SalesPage />
                </Suspense>
              )}
              {selected === 'tasks' && <TasksBoard />}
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
      </StoreOperationsProvider>
    </InventoryProvider>
  );
}
