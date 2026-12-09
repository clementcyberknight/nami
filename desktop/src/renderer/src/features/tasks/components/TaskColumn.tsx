import type { DragEvent } from 'react';
import { Button } from '@/components/base/buttons/button';
import { PlusIcon } from '@/ui/icons';
import { cx } from '@/utils/cx';
import type { ColumnDefinition } from '../columns';
import type { Task, TaskStatus } from '../types';
import { TaskCard } from './TaskCard';

interface TaskColumnProps {
  readonly column: ColumnDefinition;
  readonly tasks: readonly Task[];
  readonly draggingId: string | null;
  /** A card from another column is being dragged over this one. */
  readonly isDropTarget: boolean;
  readonly onAdd: (status: TaskStatus) => void;
  readonly onCardDragStart: (id: string) => void;
  readonly onCardDragEnd: () => void;
  readonly onCardMove: (id: string, offset: -1 | 1) => void;
  readonly onDragOverColumn: (status: TaskStatus) => void;
  readonly onDragLeaveColumn: (status: TaskStatus) => void;
  readonly onDropColumn: (status: TaskStatus) => void;
}

export function TaskColumn({
  column,
  tasks,
  draggingId,
  isDropTarget,
  onAdd,
  onCardDragStart,
  onCardDragEnd,
  onCardMove,
  onDragOverColumn,
  onDragLeaveColumn,
  onDropColumn,
}: TaskColumnProps) {
  const Icon = column.icon;

  const handleDragOver = (event: DragEvent<HTMLElement>): void => {
    if (draggingId === null) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    onDragOverColumn(column.status);
  };

  const handleDragLeave = (event: DragEvent<HTMLElement>): void => {
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    onDragLeaveColumn(column.status);
  };

  const handleDrop = (event: DragEvent<HTMLElement>): void => {
    event.preventDefault();
    onDropColumn(column.status);
  };

  return (
    <section
      aria-label={column.title}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="flex h-full min-w-[250px] flex-1 flex-col rounded-3xl bg-background-secondary-default p-2"
    >
      <header className="flex h-9 shrink-0 items-center justify-between ps-2">
        <h2 className="flex items-center gap-2 text-body-medium text-text-primary">
          <Icon className="size-4 text-foreground-icon-secondary" />
          {column.title}
          <span className="text-body-medium text-text-tertiary tabular-nums">{tasks.length}</span>
        </h2>
        <Button
          variant="ghost"
          size="small"
          iconOnly
          leadingIcon={PlusIcon}
          aria-label={`Add task to ${column.title}`}
          onClick={() => {
            onAdd(column.status);
          }}
        />
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pt-1 [scrollbar-width:none]">
        {tasks.map((task) => (
          <TaskCard
            key={task.id}
            task={task}
            isDragging={draggingId === task.id}
            onDragStart={onCardDragStart}
            onDragEnd={onCardDragEnd}
            onMove={onCardMove}
          />
        ))}
        <div
          aria-hidden="true"
          className={cx(
            'h-20 shrink-0 rounded-2xl bg-background-tertiary-default/60 transition-opacity duration-150 motion-reduce:transition-none',
            isDropTarget ? 'opacity-100' : 'hidden opacity-0',
          )}
        />
      </div>
    </section>
  );
}
