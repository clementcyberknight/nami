export const TASK_STATUSES = ['backlog', 'todo', 'in_progress', 'for_review'] as const;

export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ['high', 'medium', 'low'] as const;

export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export interface Task {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly status: TaskStatus;
  readonly priority: TaskPriority;
  /** `YYYY-MM-DD` from a date input, or null when there is no due date. */
  readonly dueDate: string | null;
}

export type NewTaskInput = Omit<Task, 'id'>;
