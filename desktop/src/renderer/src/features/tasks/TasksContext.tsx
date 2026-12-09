import { createContext, useCallback, useContext, useMemo, useReducer, type ReactNode } from 'react';
import { type NewTaskInput, type Task, type TaskStatus } from './types';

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

export interface TasksContextValue {
  readonly tasks: readonly Task[];
  readonly tasksByStatus: TasksByStatus;
  readonly addTask: (input: NewTaskInput) => Task;
  readonly moveTask: (id: string, status: TaskStatus) => void;
}

const TasksContext = createContext<TasksContextValue | null>(null);

export function TasksProvider({ children }: { readonly children: ReactNode }) {
  const [tasks, dispatch] = useReducer(reducer, []);

  const tasksByStatus = useMemo<TasksByStatus>(() => {
    const grouped: Record<TaskStatus, Task[]> = {
      backlog: [],
      todo: [],
      in_progress: [],
      for_review: [],
    };

    for (const task of tasks) {
      grouped[task.status].push(task);
    }

    return grouped;
  }, [tasks]);

  const addTask = useCallback((input: NewTaskInput): Task => {
    const task: Task = { ...input, id: crypto.randomUUID() };
    dispatch({ type: 'add', task });

    return task;
  }, []);

  const moveTask = useCallback((id: string, status: TaskStatus): void => {
    dispatch({ type: 'move', id, status });
  }, []);

  const value = useMemo<TasksContextValue>(
    () => ({ tasks, tasksByStatus, addTask, moveTask }),
    [tasks, tasksByStatus, addTask, moveTask],
  );

  return <TasksContext.Provider value={value}>{children}</TasksContext.Provider>;
}

export function useTasks(): TasksContextValue {
  const context = useContext(TasksContext);

  if (context === null) {
    throw new Error('useTasks must be used inside a TasksProvider');
  }

  return context;
}
