import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { Timeframe } from '@/lib/timeframe';

export const APP_PAGES = ['chat', 'dashboard', 'inventory', 'pos', 'sales', 'tasks'] as const;

export type AppPage = (typeof APP_PAGES)[number];

export const SALES_PAYMENT_FILTERS = ['all', 'card', 'cash', 'transfer', 'store_credit', 'split'] as const;

export type SalesPaymentFilter = (typeof SALES_PAYMENT_FILTERS)[number];

export function isAppPage(value: string): value is AppPage {
  return APP_PAGES.some((page) => page === value);
}

export function isSalesPaymentFilter(
  value: string | number | null | undefined,
): value is SalesPaymentFilter {
  return SALES_PAYMENT_FILTERS.some((filter) => filter === value);
}

export interface NavigationContextValue {
  readonly businessName: string;
  readonly ownerName: string;
  readonly isDemoSeeded: boolean;
  readonly activePage: AppPage;
  readonly setActivePage: (page: AppPage) => void;
  readonly settingsOpen: boolean;
  readonly setSettingsOpen: (open: boolean) => void;
  readonly dashboardTimeframe: Timeframe;
  readonly setDashboardTimeframe: (timeframe: Timeframe) => void;
  readonly salesTimeframe: Timeframe;
  readonly setSalesTimeframe: (timeframe: Timeframe) => void;
  readonly salesPaymentFilter: SalesPaymentFilter;
  readonly setSalesPaymentFilter: (filter: SalesPaymentFilter) => void;
  readonly salesSearchQuery: string;
  readonly setSalesSearchQuery: (query: string) => void;
  readonly inventorySearchQuery: string;
  readonly setInventorySearchQuery: (query: string) => void;
  readonly posSearchQuery: string;
  readonly setPosSearchQuery: (query: string) => void;
  readonly posCategory: string;
  readonly setPosCategory: (category: string) => void;
}

const NavigationContext = createContext<NavigationContextValue | null>(null);

export interface NavigationProviderProps {
  readonly businessName?: string;
  readonly ownerName?: string;
  readonly isDemoSeeded?: boolean;
  readonly children: ReactNode;
}

export function NavigationProvider({
  businessName = 'Nami Market',
  ownerName = 'Operator',
  isDemoSeeded = false,
  children,
}: NavigationProviderProps) {
  const [activePage, setActivePageState] = useState<AppPage>('dashboard');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [dashboardTimeframe, setDashboardTimeframe] = useState<Timeframe>('today');
  const [salesTimeframe, setSalesTimeframe] = useState<Timeframe>('today');
  const [salesPaymentFilter, setSalesPaymentFilter] = useState<SalesPaymentFilter>('all');
  const [salesSearchQuery, setSalesSearchQuery] = useState('');
  const [inventorySearchQuery, setInventorySearchQuery] = useState('');
  const [posSearchQuery, setPosSearchQuery] = useState('');
  const [posCategory, setPosCategory] = useState('all');

  const setActivePage = useCallback((page: AppPage): void => {
    setActivePageState(page);
  }, []);

  const value = useMemo<NavigationContextValue>(
    () => ({
      businessName,
      ownerName,
      isDemoSeeded,
      activePage,
      setActivePage,
      settingsOpen,
      setSettingsOpen,
      dashboardTimeframe,
      setDashboardTimeframe,
      salesTimeframe,
      setSalesTimeframe,
      salesPaymentFilter,
      setSalesPaymentFilter,
      salesSearchQuery,
      setSalesSearchQuery,
      inventorySearchQuery,
      setInventorySearchQuery,
      posSearchQuery,
      setPosSearchQuery,
      posCategory,
      setPosCategory,
    }),
    [
      businessName,
      ownerName,
      isDemoSeeded,
      activePage,
      setActivePage,
      settingsOpen,
      dashboardTimeframe,
      salesTimeframe,
      salesPaymentFilter,
      salesSearchQuery,
      inventorySearchQuery,
      posSearchQuery,
      posCategory,
    ],
  );

  return <NavigationContext.Provider value={value}>{children}</NavigationContext.Provider>;
}

export function useNavigation(): NavigationContextValue {
  const context = useContext(NavigationContext);

  if (context === null) {
    throw new Error('useNavigation must be used inside a NavigationProvider');
  }

  return context;
}
