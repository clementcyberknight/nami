import { createContext, useCallback, useContext, useMemo, useReducer, type ReactNode } from 'react';
import type { MemoryReminder } from '@pos/shared/memory';
import { type NewTaskInput, type Task, type TaskStatus } from './types';

const REMINDER_TASK_PREFIX = 'reminder-';

type Action =
  | { readonly type: 'add'; readonly task: Task }
  | { readonly type: 'move'; readonly id: string; readonly status: TaskStatus }
  | { readonly type: 'sync_reminders'; readonly reminders: readonly MemoryReminder[] };

function toReminderTaskId(reminderId: string): string {
  return `${REMINDER_TASK_PREFIX}${reminderId}`;
}

function toIsoDatePart(iso: string | null | undefined): string | null {
  if (iso === null || iso === undefined) return null;
  const match = /^\d{4}-\d{2}-\d{2}/.exec(iso.trim());

  return match !== null ? match[0] : null;
}

function buildReminderTaskDescription(reminder: MemoryReminder): string {
  const parts = [`Reminder · ${reminder.topic}`];
  const due = reminder.dueText.trim();

  if (due !== '') {
    parts.push(`Due: ${due}`);
  }

  const assignee = reminder.assignedTo.trim();

  if (assignee !== '') {
    parts.push(`Assigned: ${assignee}`);
  }

  return parts.join(' · ');
}

function syncReminderTasksInList(
  tasks: readonly Task[],
  reminders: readonly MemoryReminder[],
): readonly Task[] {
  const openRemindersByTaskId = new Map<string, MemoryReminder>();

  for (const reminder of reminders) {
    if (reminder.status === 'open') {
      openRemindersByTaskId.set(toReminderTaskId(reminder.id), reminder);
    }
  }

  const nextTasks: Task[] = [];
  const seenTaskIds = new Set<string>();
  const manualTitles = new Set<string>();

  for (const task of tasks) {
    if (!task.id.startsWith(REMINDER_TASK_PREFIX)) {
      nextTasks.push(task);
      seenTaskIds.add(task.id);
      manualTitles.add(task.title.trim().toLowerCase());
      continue;
    }

    const matchingReminder = openRemindersByTaskId.get(task.id);

    if (matchingReminder !== undefined) {
      nextTasks.push({
        ...task,
        title: matchingReminder.text,
        description: buildReminderTaskDescription(matchingReminder),
        priority: matchingReminder.priority,
        dueDate: toIsoDatePart(matchingReminder.dueAtIso),
      });
      seenTaskIds.add(task.id);
    }
  }

  for (const [taskId, reminder] of openRemindersByTaskId.entries()) {
    if (seenTaskIds.has(taskId)) continue;

    if (manualTitles.has(reminder.text.trim().toLowerCase())) continue;

    nextTasks.push({
      id: taskId,
      title: reminder.text,
      description: buildReminderTaskDescription(reminder),
      status: 'todo',
      priority: reminder.priority,
      dueDate: toIsoDatePart(reminder.dueAtIso),
    });
  }

  return nextTasks;
}

function reducer(tasks: readonly Task[], action: Action): readonly Task[] {
  switch (action.type) {
    case 'add':
      return [...tasks, action.task];
    case 'move':
      return tasks.map((task) =>
        task.id === action.id && task.status !== action.status
          ? { ...task, status: action.status }
          : task,
      );
    case 'sync_reminders':
      return syncReminderTasksInList(tasks, action.reminders);
  }
}

export type TasksByStatus = Readonly<Record<TaskStatus, readonly Task[]>>;

export interface TasksContextValue {
  readonly tasks: readonly Task[];
  readonly tasksByStatus: TasksByStatus;
  readonly addTask: (input: NewTaskInput) => Task;
  readonly moveTask: (id: string, status: TaskStatus) => void;
  readonly syncReminderTasks: (reminders: readonly MemoryReminder[]) => void;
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

  const syncReminderTasks = useCallback((reminders: readonly MemoryReminder[]): void => {
    dispatch({ type: 'sync_reminders', reminders });
  }, []);

  const value = useMemo<TasksContextValue>(
    () => ({ tasks, tasksByStatus, addTask, moveTask, syncReminderTasks }),
    [tasks, tasksByStatus, addTask, moveTask, syncReminderTasks],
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
