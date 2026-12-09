import type { ReactNode } from 'react';
import { cx } from '@/utils/cx';

interface DashboardCardProps {
  readonly title: string;
  readonly action?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}

/** Card surface matching BoardUI's chart cards: secondary tray, rounded-2xl, header row. */
export function DashboardCard({ title, action, className, children }: DashboardCardProps) {
  return (
    <section className={cx('flex min-w-0 flex-col gap-3 rounded-2xl bg-background-secondary-default p-4', className)}>
      <header className="flex items-center justify-between gap-2">
        <h2 className="text-body-medium text-text-secondary">{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}
