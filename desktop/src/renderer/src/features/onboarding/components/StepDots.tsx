import { cx } from '@/utils/cx';

interface StepDotsProps {
  readonly total: number;
  readonly current: number;
}

/** Pagination dots: the active step is a wider pill. */
export function StepDots({ total, current }: StepDotsProps) {
  return (
    <div
      role="progressbar"
      aria-label="Onboarding progress"
      aria-valuemin={1}
      aria-valuemax={total}
      aria-valuenow={current}
      className="fixed bottom-4 left-1/2 flex -translate-x-1/2 items-center gap-1"
    >
      {Array.from({ length: total }, (_, index) => (
        <span
          key={index}
          className={cx(
            'h-[5px] rounded-full transition-[width,background-color] duration-200 ease-out motion-reduce:transition-none',
            index + 1 === current ? 'w-4 bg-text-primary' : 'w-[5px] bg-border-button-default',
          )}
        />
      ))}
    </div>
  );
}
