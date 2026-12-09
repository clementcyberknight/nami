import type { ComponentPropsWithoutRef, ReactNode } from 'react';

export type IconProps = ComponentPropsWithoutRef<'svg'>;

export function ChevronLeftIcon({ className, ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path
        d="M12 5L7 10L12 15"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function outline(children: ReactNode) {
  return function OutlineIcon({ className, ...props }: IconProps) {
    return (
      <svg
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className={className}
        {...props}
      >
        {children}
      </svg>
    );
  };
}

export const ChatIcon = outline(
  <path d="M4.5 3.5H15.5C16.33 3.5 17 4.17 17 5V12C17 12.83 16.33 13.5 15.5 13.5H9L5.75 16.5V13.5H4.5C3.67 13.5 3 12.83 3 12V5C3 4.17 3.67 3.5 4.5 3.5Z" />,
);

export const PlusIcon = outline(<path d="M10 4.5V15.5M4.5 10H15.5" strokeWidth="1.8" />);

export const FlagIcon = outline(
  <>
    <path d="M5 17V3.5" />
    <path d="M5 4.5H14.25L12.25 8L14.25 11.5H5" />
  </>,
);

export const CalendarIcon = outline(
  <>
    <rect x="3" y="4.25" width="14" height="12.75" rx="3" />
    <path d="M3 8.5H17" />
    <path d="M6.75 2.75V5.75M13.25 2.75V5.75" />
  </>,
);

export const StatusBacklogIcon = outline(<circle cx="10" cy="10" r="6.75" strokeDasharray="1.2 3.2" />);

export const StatusTodoIcon = outline(
  <>
    <circle cx="10" cy="10" r="6.75" />
    <circle cx="10" cy="10" r="1.6" fill="currentColor" stroke="none" />
  </>,
);

export const StatusProgressIcon = outline(
  <>
    <circle cx="10" cy="10" r="6.75" />
    <path d="M10 6.25A3.75 3.75 0 0 1 10 13.75Z" fill="currentColor" stroke="none" />
  </>,
);

export const StatusReviewIcon = outline(
  <>
    <circle cx="10" cy="10" r="6.75" />
    <path d="M7.5 10.25L9.25 12L12.5 8.5" />
  </>,
);

export const RevenueIcon = outline(
  <>
    <circle cx="10" cy="10" r="7" />
    <path d="M12.25 7.6C11.85 7 11 6.6 10 6.6C8.75 6.6 7.75 7.25 7.75 8.15C7.75 10.3 12.25 9.2 12.25 11.6C12.25 12.55 11.25 13.4 10 13.4C9 13.4 8.1 12.95 7.75 12.3" />
    <path d="M10 5.5V6.6M10 13.4V14.5" />
  </>,
);

export const ReceiptIcon = outline(
  <>
    <path d="M5 2.75H15V17.25L12.5 15.75L10 17.25L7.5 15.75L5 17.25V2.75Z" />
    <path d="M7.75 7H12.25M7.75 10H12.25" />
  </>,
);

export const AverageIcon = outline(
  <>
    <path d="M3.5 13.5L7.5 9.5L10.5 12.5L16.5 6.5" />
    <path d="M3.5 16.5H16.5" />
  </>,
);

export const ItemsIcon = outline(
  <>
    <path d="M4.5 7.5H15.5L14.5 16.25C14.42 16.95 13.83 17.5 13.12 17.5H6.88C6.17 17.5 5.58 16.95 5.5 16.25L4.5 7.5Z" />
    <path d="M7.5 7.5V6C7.5 4.62 8.62 3.5 10 3.5C11.38 3.5 12.5 4.62 12.5 6V7.5" />
  </>,
);

export const DashboardIcon = outline(
  <>
    <rect x="3" y="3" width="5.75" height="5.75" rx="1.75" />
    <rect x="11.25" y="3" width="5.75" height="5.75" rx="1.75" />
    <rect x="3" y="11.25" width="5.75" height="5.75" rx="1.75" />
    <rect x="11.25" y="11.25" width="5.75" height="5.75" rx="1.75" />
  </>,
);

export const InventoryIcon = outline(
  <>
    <path d="M10 2.5L16.5 5.75V14.25L10 17.5L3.5 14.25V5.75L10 2.5Z" />
    <path d="M3.5 5.75L10 9L16.5 5.75" />
    <path d="M10 9V17.5" />
  </>,
);

export const PosIcon = outline(
  <>
    <rect x="3.5" y="2.75" width="13" height="6.5" rx="1.75" />
    <rect x="4.5" y="11.5" width="11" height="5.75" rx="1.75" />
    <path d="M7.5 14.4H7.51M10 14.4H10.01M12.5 14.4H12.51" strokeWidth="1.9" />
  </>,
);

export const SalesIcon = outline(
  <>
    <path d="M4 16.5V11.25" />
    <path d="M8 16.5V7.5" />
    <path d="M12 16.5V10" />
    <path d="M16 16.5V3.75" />
  </>,
);

export const TasksIcon = outline(
  <>
    <rect x="3" y="3" width="14" height="14" rx="3.5" />
    <path d="M6.75 10.25L9 12.5L13.25 7.75" />
  </>,
);

export const SidebarToggleIcon = outline(
  <>
    <rect x="2.75" y="3.75" width="14.5" height="12.5" rx="3" />
    <path d="M8 3.75V16.25" />
  </>,
);

export function ResetIcon({ className, ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
      {...props}
    >
      <path
        d="M4.5 8.5A6 6 0 1 1 5.75 14.25"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M4.25 4.75V8.5H8"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
