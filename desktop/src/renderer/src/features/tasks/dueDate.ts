const MONTH_DAY = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric' });

function parseLocalDate(dueDate: string): Date | null {
  const [year, month, day] = dueDate.split('-').map(Number);

  if (year === undefined || month === undefined || day === undefined) return null;
  const date = new Date(year, month - 1, day);

  return Number.isNaN(date.getTime()) ? null : date;
}

export interface DueLabel {
  readonly text: string;
  /** Due today or already past. */
  readonly isUrgent: boolean;
}

export function describeDueDate(dueDate: string, now: Date): DueLabel | null {
  const due = parseLocalDate(dueDate);

  if (due === null) return null;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const isToday = due.getTime() === startOfToday.getTime();

  return {
    text: isToday ? 'Today' : MONTH_DAY.format(due),
    isUrgent: due.getTime() <= startOfToday.getTime(),
  };
}
