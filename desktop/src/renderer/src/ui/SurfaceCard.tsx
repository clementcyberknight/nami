import type { ReactNode } from 'react';
import { cx } from '@/utils/cx';

interface SurfaceCardProps {
  readonly title: string;
  readonly action?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
}

/** White card surface with a hairline border and a title row, shared by every page. */
export function SurfaceCard({ title, action, className, children }: SurfaceCardProps) {
  return (
    <section className={cx('flex min-w-0 flex-col gap-3 rounded-2xl border border-border-button-default bg-background-primary-default p-4', className)}>
      <header className="flex items-center justify-between gap-2">
        <h2 className="text-body-medium text-text-secondary">{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}
