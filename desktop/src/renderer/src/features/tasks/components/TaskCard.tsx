import { memo, type DragEvent, type KeyboardEvent } from 'react';
import { Chip } from '@/components/base/badges/chip';
import { CalendarIcon, FlagIcon } from '@/ui/icons';
import { cx } from '@/utils/cx';
import { PRIORITY_META } from '../columns';
import { describeDueDate } from '../dueDate';
import type { Task } from '../types';

interface TaskCardProps {
  readonly task: Task;
  readonly isDragging: boolean;
  readonly onDragStart: (id: string) => void;
  readonly onDragEnd: () => void;
  /** Alt + arrow keys move the card to the neighbouring column. */
  readonly onMove: (id: string, offset: -1 | 1) => void;
}

export const TaskCard = memo(function TaskCard({ task, isDragging, onDragStart, onDragEnd, onMove }: TaskCardProps) {
  const priority = PRIORITY_META[task.priority];
  const due = task.dueDate === null ? null : describeDueDate(task.dueDate, new Date());

  const handleDragStart = (event: DragEvent<HTMLElement>): void => {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', task.id);
    onDragStart(task.id);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (!event.altKey) return;

    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      onMove(task.id, -1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      onMove(task.id, 1);
    }
  };

  return (
    <article
      draggable
      tabIndex={0}
      data-task-id={task.id}
      aria-label={task.title}
      onDragStart={handleDragStart}
      onDragEnd={onDragEnd}
      onKeyDown={handleKeyDown}
      className={cx(
        'flex cursor-grab flex-col gap-2.5 rounded-2xl border p-3 outline-none active:cursor-grabbing',
        'transition-[background-color,box-shadow] duration-150 ease-out motion-reduce:transition-none',
        'focus-visible:ring-2 focus-visible:ring-border-focus-ring',
        isDragging
          ? 'border-transparent bg-background-tertiary-default/60 shadow-none'
          : 'border-border-button-default bg-background-primary-default shadow-card hover:shadow-sm',
      )}
    >
      <div className={cx('flex flex-col gap-0.5', isDragging && 'invisible')}>
        <h3 className="text-body-medium text-text-primary">{task.title}</h3>
        {task.description !== '' && (
          <p className="line-clamp-2 text-body-2-regular text-text-tertiary">{task.description}</p>
        )}
      </div>

      <div className={cx('flex items-center gap-1.5', isDragging && 'invisible')}>
        <Chip variant="caption" color={priority.color} role="img" aria-label={`${priority.label} priority`} title={`${priority.label} priority`}>
          <FlagIcon className="size-3.5" />
        </Chip>
        {due !== null && (
          <Chip variant="caption" color={due.isUrgent ? 'rose' : 'neutral'} className="gap-1 tabular-nums">
            <CalendarIcon className="size-3.5" />
            {due.text}
          </Chip>
        )}
      </div>
    </article>
  );
});
