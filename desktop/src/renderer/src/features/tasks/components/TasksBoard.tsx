import { useCallback, useRef, useState } from 'react';
import { Button } from '@/components/base/buttons/button';
import { PlusIcon } from '@/ui/icons';
import { COLUMNS } from '../columns';
import { adjacentStatus, useTasksBoard } from '../hooks/useTasksBoard';
import type { TaskStatus } from '../types';
import { NewTaskModal } from './NewTaskModal';
import { TaskColumn } from './TaskColumn';

export function TasksBoard() {
  const { tasks, tasksByStatus, addTask, moveTask } = useTasksBoard();
  const boardRef = useRef<HTMLDivElement>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overStatus, setOverStatus] = useState<TaskStatus | null>(null);
  const [newTaskStatus, setNewTaskStatus] = useState<TaskStatus | null>(null);

  const draggingStatus = tasks.find((task) => task.id === draggingId)?.status ?? null;

  const handleCardDragStart = useCallback((id: string): void => {
    // Deferred so the browser snapshots the card before it turns into a placeholder.
    window.setTimeout(() => {
      setDraggingId(id);
    }, 0);
  }, []);

  const handleCardDragEnd = useCallback((): void => {
    setDraggingId(null);
    setOverStatus(null);
  }, []);

  const handleDragLeaveColumn = useCallback((status: TaskStatus): void => {
    setOverStatus((current) => (current === status ? null : current));
  }, []);

  const handleDropColumn = useCallback(
    (status: TaskStatus): void => {
      if (draggingId !== null) moveTask(draggingId, status);
      setDraggingId(null);
      setOverStatus(null);
    },
    [draggingId, moveTask],
  );

  const handleCardMove = useCallback(
    (id: string, offset: -1 | 1): void => {
      const task = tasks.find((candidate) => candidate.id === id);
      if (task === undefined) return;
      const next = adjacentStatus(task.status, offset);
      if (next === null) return;
      moveTask(id, next);
      // The card remounts in its new column, so hand focus back to it.
      window.requestAnimationFrame(() => {
        boardRef.current?.querySelector<HTMLElement>(`[data-task-id="${id}"]`)?.focus();
      });
    },
    [tasks, moveTask],
  );

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center px-6 py-4">
        <Button
          size="small"
          leadingIcon={PlusIcon}
          onClick={() => {
            setNewTaskStatus('backlog');
          }}
        >
          New task
        </Button>
      </div>

      <div ref={boardRef} className="flex min-h-0 flex-1 gap-3 overflow-x-auto px-6 pb-6">
        {COLUMNS.map((column) => (
          <TaskColumn
            key={column.status}
            column={column}
            tasks={tasksByStatus[column.status]}
            draggingId={draggingId}
            isDropTarget={overStatus === column.status && draggingStatus !== column.status}
            onAdd={setNewTaskStatus}
            onCardDragStart={handleCardDragStart}
            onCardDragEnd={handleCardDragEnd}
            onCardMove={handleCardMove}
            onDragOverColumn={setOverStatus}
            onDragLeaveColumn={handleDragLeaveColumn}
            onDropColumn={handleDropColumn}
          />
        ))}
      </div>

      <NewTaskModal
        status={newTaskStatus}
        onClose={() => {
          setNewTaskStatus(null);
        }}
        onCreate={addTask}
      />
    </div>
  );
}
