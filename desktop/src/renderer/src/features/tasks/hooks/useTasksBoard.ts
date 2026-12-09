import { useCallback, useMemo, useReducer } from 'react';
import { TASK_STATUSES, type NewTaskInput, type Task, type TaskStatus } from '../types';

type Action =
  | { readonly type: 'add'; readonly task: Task }
  | { readonly type: 'move'; readonly id: string; readonly status: TaskStatus };

function reducer(tasks: readonly Task[], action: Action): readonly Task[] {
  switch (action.type) {
    case 'add':
      return [...tasks, action.task];
    case 'move':
      return tasks.map((task) =>
        task.id === action.id && task.status !== action.status ? { ...task, status: action.status } : task,
      );
  }
}

export type TasksByStatus = Readonly<Record<TaskStatus, readonly Task[]>>;

export interface TasksBoardState {
  readonly tasks: readonly Task[];
  readonly tasksByStatus: TasksByStatus;
  readonly addTask: (input: NewTaskInput) => void;
  readonly moveTask: (id: string, status: TaskStatus) => void;
}

/** In-memory board state. Persistence comes later, behind the typed IPC contract. */
export function useTasksBoard(): TasksBoardState {
  const [tasks, dispatch] = useReducer(reducer, []);

  const tasksByStatus = useMemo<TasksByStatus>(() => {
    const grouped: Record<TaskStatus, Task[]> = { backlog: [], todo: [], in_progress: [], for_review: [] };
    for (const task of tasks) {
      grouped[task.status].push(task);
    }
    return grouped;
  }, [tasks]);

  const addTask = useCallback((input: NewTaskInput): void => {
    dispatch({ type: 'add', task: { ...input, id: crypto.randomUUID() } });
  }, []);

  const moveTask = useCallback((id: string, status: TaskStatus): void => {
    dispatch({ type: 'move', id, status });
  }, []);

  return { tasks, tasksByStatus, addTask, moveTask };
}

export function adjacentStatus(status: TaskStatus, offset: -1 | 1): TaskStatus | null {
  const index = TASK_STATUSES.indexOf(status) + offset;
  return TASK_STATUSES[index] ?? null;
}
