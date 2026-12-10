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

export const SettingsIcon = outline(
  <>
    <circle cx="10" cy="10" r="2.5" />
    <path d="M8.5 3.1L8.15 4.8A5.4 5.4 0 0 0 6.55 5.45L4.95 4.75L3.35 6.35L4.05 7.95A5.4 5.4 0 0 0 3.4 9.55L1.7 9.9V12.1L3.4 12.45A5.4 5.4 0 0 0 4.05 14.05L3.35 15.65L4.95 17.25L6.55 16.55A5.4 5.4 0 0 0 8.15 17.2L8.5 18.9H11.5L11.85 17.2A5.4 5.4 0 0 0 13.45 16.55L15.05 17.25L16.65 15.65L15.95 14.05A5.4 5.4 0 0 0 16.6 12.45L18.3 12.1V9.9L16.6 9.55A5.4 5.4 0 0 0 15.95 7.95L16.65 6.35L15.05 4.75L13.45 5.45A5.4 5.4 0 0 0 11.85 4.8L11.5 3.1H8.5Z" transform="scale(0.84) translate(1.9 1)" />
  </>,
);

export const LockIcon = outline(
  <>
    <rect x="4.5" y="9" width="11" height="8" rx="2.25" />
    <path d="M7 9V6.5A3 3 0 0 1 13 6.5V9" />
  </>,
);

export const UnlockIcon = outline(
  <>
    <rect x="4.5" y="9" width="11" height="8" rx="2.25" />
    <path d="M7 9V6.5A3 3 0 0 1 12.6 5" />
  </>,
);

export const RefundIcon = outline(
  <>
    <path d="M4.5 8.5H12.5A3.5 3.5 0 0 1 12.5 15.5H8" />
    <path d="M7.5 5.5L4.5 8.5L7.5 11.5" />
  </>,
);

export const MinusIcon = outline(<path d="M5 10H15" strokeWidth="1.8" />);

export const CheckIcon = outline(<path d="M4.5 10.5L8.25 14.25L15.5 6.5" strokeWidth="1.8" />);

export const ImageIcon = outline(
  <>
    <rect x="3" y="3.75" width="14" height="12.5" rx="2.75" />
    <circle cx="7.25" cy="7.75" r="1.35" />
    <path d="M3.5 14L8.25 9.75L11.5 12.75L13.75 10.75L16.5 13.5" />
  </>,
);

export const BarcodeIcon = outline(
  <>
    <path d="M3.5 5V15M6.25 5V15M8.5 5V15M11.5 5V15M14 5V15M16.5 5V15" />
  </>,
);

export const TransferIcon = outline(
  <>
    <path d="M4 7.25H15.5M12.5 4.25L15.5 7.25L12.5 10.25" />
    <path d="M16 12.75H4.5M7.5 9.75L4.5 12.75L7.5 15.75" />
  </>,
);

export const WalletIcon = outline(
  <>
    <rect x="2.75" y="4.75" width="14.5" height="10.5" rx="2.5" />
    <path d="M13 10H17.25" />
    <circle cx="13.25" cy="10" r="0.85" fill="currentColor" stroke="none" />
  </>,
);

export const SplitIcon = outline(
  <>
    <path d="M4 10H9.5L13.5 5.5H16.5" />
    <path d="M9.5 10L13.5 14.5H16.5" />
    <path d="M14.5 3.75L16.5 5.5L14.5 7.25" />
    <path d="M14.5 12.75L16.5 14.5L14.5 16.25" />
  </>,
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

export const SearchIcon = outline(
  <>
    <circle cx="9" cy="9" r="5.25" />
    <path d="M13 13L16.5 16.5" />
  </>,
);

export const AlertIcon = outline(
  <>
    <path d="M10 3.25L17.25 16H2.75L10 3.25Z" />
    <path d="M10 8.25V11.25" />
    <path d="M10 13.6H10.01" strokeWidth="2" />
  </>,
);

export const EmptyBoxIcon = outline(
  <>
    <path d="M3.5 7L10 3.5L16.5 7V13.5L10 17L3.5 13.5V7Z" />
    <path d="M7 9.25L13 12.75M13 9.25L7 12.75" />
  </>,
);

export const CardIcon = outline(
  <>
    <rect x="2.75" y="4.75" width="14.5" height="10.5" rx="2.5" />
    <path d="M2.75 8.25H17.25" />
    <path d="M5.75 12.25H8.25" />
  </>,
);

export const CashIcon = outline(
  <>
    <rect x="2.75" y="5.25" width="14.5" height="9.5" rx="2" />
    <circle cx="10" cy="10" r="2" />
    <path d="M5.5 8V12M14.5 8V12" />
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

export const MicIcon = outline(
  <>
    <rect x="7.25" y="2.75" width="5.5" height="8.75" rx="2.75" />
    <path d="M4.75 9.25A5.25 5.25 0 0 0 15.25 9.25" />
    <path d="M10 14.5V17.25M7.25 17.25H12.75" />
  </>,
);

export const MicOffIcon = outline(
  <>
    <rect x="7.25" y="2.75" width="5.5" height="8.75" rx="2.75" />
    <path d="M4.75 9.25A5.25 5.25 0 0 0 15.25 9.25" />
    <path d="M10 14.5V17.25M7.25 17.25H12.75" />
    <path d="M3.5 3.5L16.5 16.5" />
  </>,
);

export const SendIcon = outline(
  <>
    <path d="M10 15.75V4.25" strokeWidth="1.8" />
    <path d="M5.5 8.75L10 4.25L14.5 8.75" strokeWidth="1.8" />
  </>,
);

export const StopIcon = outline(
  <rect x="5.75" y="5.75" width="8.5" height="8.5" rx="1.75" fill="currentColor" stroke="none" />,
);

export const SparkleIcon = outline(
  <>
    <path d="M10 2.75L11.6 7.4L16.25 9L11.6 10.6L10 15.25L8.4 10.6L3.75 9L8.4 7.4L10 2.75Z" />
    <path d="M15.5 14V16.5M14.25 15.25H16.75" />
  </>,
);

export const TrashIcon = outline(
  <>
    <path d="M4.5 5.75H15.5" />
    <path d="M7.75 5.75V4.25C7.75 3.7 8.2 3.25 8.75 3.25H11.25C11.8 3.25 12.25 3.7 12.25 4.25V5.75" />
    <path d="M6 5.75L6.65 15.6C6.7 16.25 7.25 16.75 7.9 16.75H12.1C12.75 16.75 13.3 16.25 13.35 15.6L14 5.75" />
  </>,
);

export const PrinterIcon = outline(
  <>
    <path d="M6 6.5V3.5H14V6.5" />
    <path d="M5.75 13.5H4.25C3.56 13.5 3 12.94 3 12.25V8C3 7.17 3.67 6.5 4.5 6.5H15.5C16.33 6.5 17 7.17 17 8V12.25C17 12.94 16.44 13.5 15.75 13.5H14.25" />
    <rect x="6" y="11.25" width="8" height="5.5" rx="1" />
    <circle cx="14.25" cy="8.85" r="0.7" fill="currentColor" stroke="none" />
  </>,
);

export const ChevronRightIcon = outline(<path d="M7.75 5.25L12.5 10L7.75 14.75" strokeWidth="1.7" />);

export const ChevronDownIcon = outline(<path d="M5.25 7.75L10 12.5L14.75 7.75" strokeWidth="1.7" />);

export const ChartIcon = outline(
  <>
    <rect x="3.5" y="10" width="3" height="6.5" rx="0.8" />
    <rect x="8.5" y="6.25" width="3" height="10.25" rx="0.8" />
    <rect x="13.5" y="3.5" width="3" height="13" rx="0.8" />
  </>,
);

export const HistoryIcon = outline(
  <>
    <path d="M4.25 7.5A6.25 6.25 0 1 1 5.1 13.85" />
    <path d="M3.75 4V7.75H7.5" />
    <path d="M10 6.5V10.25L12.5 11.75" />
  </>,
);

export const UsersIcon = outline(
  <>
    <circle cx="8.25" cy="7" r="2.75" />
    <path d="M3.5 15.75C3.5 13.4 5.6 11.75 8.25 11.75C10.9 11.75 13 13.4 13 15.75" />
    <path d="M13.25 5.25A2.25 2.25 0 0 1 13.25 9.25" />
    <path d="M14.25 12C15.85 12.45 17 13.8 17 15.75" />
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
