import { useState } from 'react';
import type { ChatToolStep } from '@pos/shared/chat';
import { Chip } from '@/components/base/badges/chip';
import { CheckIcon, ChevronRightIcon } from '@/ui/icons';
import { cx } from '@/utils/cx';

export interface ThinkingStepsCardProps {
  readonly steps: readonly ChatToolStep[];
  readonly reasoning?: string | undefined;
  readonly isStreaming: boolean;
}

export function ThinkingStepsCard({ steps, reasoning, isStreaming }: ThinkingStepsCardProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());

  const hasReasoning = reasoning !== undefined && reasoning.trim() !== '';

  if (steps.length === 0 && !hasReasoning && !isStreaming) {
    return null;
  }

  const toggleStep = (id: string): void => {
    setExpandedIds((prev) => {
      const next = new Set(prev);

      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }

      return next;
    });
  };

  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        onClick={() => {
          setIsOpen((open) => !open);
        }}
        className="group inline-flex w-fit cursor-pointer items-center gap-2 rounded-full py-1 pe-2.5 ps-1 text-start outline-none transition-colors duration-150 hover:bg-background-secondary-default focus-visible:ring-2 focus-visible:ring-border-focus-ring"
      >
        <ChevronRightIcon
          className={cx(
            'size-3.5 text-foreground-icon-tertiary transition-transform duration-150',
            isOpen && 'rotate-90',
          )}
        />
        <span
          className={cx(
            'text-caption-1-medium',
            isStreaming ? 'animate-pulse text-text-primary' : 'text-text-secondary',
          )}
        >
          {isStreaming ? 'Thinking…' : 'Thinking Process'}
        </span>
        {steps.length > 0 && (
          <Chip variant="caption" color="neutral">
            {steps.length === 1 ? '1 tool called' : `${String(steps.length)} tools called`}
          </Chip>
        )}
      </button>

      {isOpen && (
        <div className="ms-2 flex flex-col rounded-2xl border border-separator-border bg-background-secondary-default px-3.5 py-3">
          {steps.map((step, index) => {
            const hasDetails =
              (step.summary !== undefined && step.summary !== '') ||
              (step.details !== undefined && step.details.length > 0);

            const isStepExpanded = expandedIds.has(step.toolCallId);
            const isDone = step.state === 'result';
            const showConnector = index < steps.length - 1 || hasReasoning || !isStreaming;

            return (
              <div key={step.toolCallId} className="flex gap-2.5">
                {/* Timeline rail */}
                <div className="flex flex-col items-center">
                  <span
                    className={cx(
                      'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border',
                      isDone
                        ? 'border-border-button-default bg-background-primary-default text-foreground-icon-primary'
                        : 'animate-pulse border-accent-500 bg-accent-500 text-text-on-accent',
                    )}
                  >
                    {isDone ? (
                      <CheckIcon className="size-2.5" />
                    ) : (
                      <span className="size-1.5 rounded-full bg-background-primary-default" />
                    )}
                  </span>
                  {showConnector && <span className="my-1 w-px flex-1 bg-separator-border" />}
                </div>

                {/* Step body */}
                <div className="flex min-w-0 flex-1 flex-col pb-2.5">
                  <div className="flex items-center gap-2">
                    {hasDetails ? (
                      <button
                        type="button"
                        onClick={() => {
                          toggleStep(step.toolCallId);
                        }}
                        className="inline-flex cursor-pointer items-center gap-1 text-start text-caption-1-medium text-text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                      >
                        <span>{step.label}</span>
                        <ChevronRightIcon
                          className={cx(
                            'size-3 text-foreground-icon-tertiary transition-transform duration-150',
                            isStepExpanded && 'rotate-90',
                          )}
                        />
                      </button>
                    ) : (
                      <span className="text-caption-1-medium text-text-primary">{step.label}</span>
                    )}
                  </div>

                  {step.summary !== undefined && step.summary !== '' && (
                    <span className="mt-0.5 text-caption-2-regular text-text-secondary">
                      {step.summary}
                    </span>
                  )}

                  {isStepExpanded && step.details !== undefined && step.details.length > 0 && (
                    <ul className="mt-1.5 flex flex-col gap-0.5 rounded-xl border border-separator-border bg-background-primary-default px-2.5 py-2">
                      {step.details.map((line) => (
                        <li
                          key={line}
                          className="text-caption-2-regular text-text-secondary tabular-nums"
                        >
                          {line}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            );
          })}

          {hasReasoning && (
            <div className="flex gap-2.5">
              <div className="flex flex-col items-center">
                <span className="mt-1 size-2.5 shrink-0 rounded-full bg-border-button-default" />
                {!isStreaming && <span className="my-1 w-px flex-1 bg-separator-border" />}
              </div>
              <div className="flex min-w-0 flex-1 flex-col pb-2.5">
                <span className="text-caption-1-medium text-text-primary">
                  Reasoning &amp; Synthesis
                </span>
                <p className="mt-0.5 whitespace-pre-wrap text-caption-2-regular text-text-secondary">
                  {reasoning}
                </p>
              </div>
            </div>
          )}

          {!isStreaming && (
            <div className="flex items-center gap-2.5">
              <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-status-lime-background text-status-lime-text">
                <CheckIcon className="size-2.5" />
              </span>
              <span className="text-caption-1-medium text-text-secondary">Done</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
