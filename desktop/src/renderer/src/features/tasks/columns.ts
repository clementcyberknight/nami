import type { ComponentType } from 'react';
import type { ChipColor } from '@/components/base/badges/chip';
import {
  StatusBacklogIcon,
  StatusProgressIcon,
  StatusReviewIcon,
  StatusTodoIcon,
} from '@/ui/icons';
import { TASK_STATUSES, type TaskPriority, type TaskStatus } from './types';

type IconComponent = ComponentType<{ className?: string }>;

export interface ColumnDefinition {
  readonly status: TaskStatus;
  readonly title: string;
  readonly icon: IconComponent;
}

export const COLUMNS: readonly ColumnDefinition[] = [
  { status: 'backlog', title: 'Backlog', icon: StatusBacklogIcon },
  { status: 'todo', title: 'To Do', icon: StatusTodoIcon },
  { status: 'in_progress', title: 'In Progress', icon: StatusProgressIcon },
  { status: 'for_review', title: 'For Review', icon: StatusReviewIcon },
];

export const PRIORITY_META: Readonly<Record<TaskPriority, { label: string; color: ChipColor }>> = {
  high: { label: 'High', color: 'rose' },
  medium: { label: 'Medium', color: 'orange' },
  low: { label: 'Low', color: 'lime' },
};

export function adjacentStatus(status: TaskStatus, offset: -1 | 1): TaskStatus | null {
  const index = TASK_STATUSES.indexOf(status) + offset;

  return TASK_STATUSES[index] ?? null;
}
