import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { z } from 'zod';
import { formatBpsPercent } from '@pos/shared/money';
import { useInventory } from '@/features/inventory';
import { TAX_RATE_BPS } from '@/features/pos/domain';
import type {
  PaymentMethod,
  Sale,
  SaleLineItem,
  SaleStatus,
  SplitPaymentBreakdown,
} from '@/features/sales/types';
import { useNavigation } from '@/features/shell/NavigationContext';
import { createRendererLogger, describeError } from '@/lib/logger';

const logger = createRendererLogger('operations-store');

function operationsStorageKey(isDemoSeeded: boolean): string {
  return isDemoSeeded ? 'nami.operations.seeded.v1' : 'nami.operations.live.v1';
}

const persistedSaleSchema = z.object({
  id: z.string(),
  orderNumber: z.string(),
  soldAt: z.string(),
  itemCount: z.number().int(),
  payment: z.enum(['card', 'cash', 'transfer', 'store_credit', 'split']),
  status: z.enum(['paid', 'refunded']),
  totalCents: z.number().int(),
  lines: z
    .array(
      z.object({
        itemId: z.string(),
        name: z.string(),
        unitPriceCents: z.number().int(),
        quantity: z.number().int(),
      }),
    )
    .optional(),
  splitBreakdown: z
    .object({
      cash: z.number().int(),
      transfer: z.number().int(),
      card: z.number().int(),
      store_credit: z.number().int(),
    })
    .optional(),
  customerKey: z.string().optional(),
  customerName: z.string().optional(),
  cashierName: z.string().optional(),
});

const persistedOperationsSchema = z.object({
  taxRateBps: z.number().int().min(0).max(5_000),
  activeShift: z
    .object({
      id: z.string(),
      openedAt: z.string(),
      openedBy: z.string(),
      openingCashCents: z.number().int(),
      salesIds: z.array(z.string()),
    })
    .nullable(),
  recordedSales: z.array(persistedSaleSchema),
  refundedSaleIds: z.array(z.string()),
  nextOrderSequence: z.number().int().min(1),
});

interface InitialOperationsState {
  readonly taxRateBps: number;
  readonly activeShift: ActiveShift | null;
  readonly recordedSales: readonly Sale[];
  readonly refundedSaleIds: readonly string[];
  readonly nextOrderSequence: number;
}

function loadInitialOperationsState(
  isDemoSeeded: boolean,
  ownerName: string,
): InitialOperationsState {
  try {
    const raw = window.localStorage.getItem(operationsStorageKey(isDemoSeeded));

    if (raw !== null) {
      const parsedJson: unknown = JSON.parse(raw);
      const parsed = persistedOperationsSchema.safeParse(parsedJson);

      if (parsed.success) {
        const cleanSales: Sale[] = parsed.data.recordedSales.map((s) => {
          const item: MutableSale = {
            id: s.id,
            orderNumber: s.orderNumber,
            soldAt: s.soldAt,
            itemCount: s.itemCount,
            payment: s.payment,
            status: s.status,
            totalCents: s.totalCents,
          };

          if (s.lines !== undefined) item.lines = s.lines;

          if (s.splitBreakdown !== undefined) item.splitBreakdown = s.splitBreakdown;

          if (s.customerKey !== undefined) item.customerKey = s.customerKey;

          if (s.customerName !== undefined) item.customerName = s.customerName;

          if (s.cashierName !== undefined) item.cashierName = s.cashierName;

          return item;
        });

        return {
          taxRateBps: parsed.data.taxRateBps,
          activeShift: parsed.data.activeShift,
          recordedSales: cleanSales,
          refundedSaleIds: parsed.data.refundedSaleIds,
          nextOrderSequence: parsed.data.nextOrderSequence,
        };
      }
    }
  } catch (err: unknown) {
    logger.warn('Failed reading persisted store operations state', describeError(err));
  }

  if (!isDemoSeeded) {
    return {
      taxRateBps: TAX_RATE_BPS,
      activeShift: null,
      recordedSales: [],
      refundedSaleIds: [],
      nextOrderSequence: 1001,
    };
  }

  return {
    taxRateBps: TAX_RATE_BPS,
    activeShift: {
      id: 'shift-initial',
      openedAt: new Date().toISOString(),
      openedBy: ownerName.trim() !== '' ? ownerName.trim() : 'Owner',
      openingCashCents: 20_000,
      salesIds: [],
    },
    recordedSales: [],
    refundedSaleIds: [],
    nextOrderSequence: 1049,
  };
}

interface MutableSale {
  id: string;
  orderNumber: string;
  soldAt: string;
  itemCount: number;
  payment: PaymentMethod;
  status: SaleStatus;
  totalCents: number;
  lines?: readonly SaleLineItem[];
  splitBreakdown?: SplitPaymentBreakdown;
  customerKey?: string;
  customerName?: string;
  cashierName?: string;
}

export interface ActiveShift {
  readonly id: string;
  readonly openedAt: string;
  readonly openedBy: string;
  readonly openingCashCents: number;
  readonly salesIds: readonly string[];
}

export interface RecordSaleInput {
  readonly payment: PaymentMethod;
  readonly totalCents: number;
  readonly itemCount: number;
  readonly lines: readonly SaleLineItem[];
  readonly splitBreakdown?: SplitPaymentBreakdown;
  readonly customerKey?: string;
  readonly customerName?: string;
  readonly cashierName?: string;
}

export interface ShiftSummary {
  readonly orderCount: number;
  readonly refundCount: number;
  readonly grossCents: number;
  readonly cashCents: number;
  readonly nonCashCents: number;
  readonly expectedDrawerCents: number;
}

export interface StoreOperationsContextValue {
  /** POS tax rate in basis points (e.g. 800 = 8.00%). */
  readonly taxRateBps: number;
  readonly setTaxRateBps: (bps: number) => void;
  readonly activeShift: ActiveShift | null;
  readonly openShift: (openingCashCents: number, openedBy?: string) => void;
  readonly closeShift: () => void;
  readonly shiftSummary: ShiftSummary;
  readonly recordedSales: readonly Sale[];
  readonly refundedSaleIds: ReadonlySet<string>;
  readonly recordSale: (input: RecordSaleInput) => Sale;
  readonly refundSale: (saleId: string, restock: boolean) => void;
}

const StoreOperationsContext = createContext<StoreOperationsContextValue | null>(null);

export function StoreOperationsProvider({ children }: { readonly children: ReactNode }) {
  const { deductStock, restoreStock } = useInventory();
  const { ownerName, isDemoSeeded } = useNavigation();
  const [initialState] = useState(() => loadInitialOperationsState(isDemoSeeded, ownerName));
  const [taxRateBps, setTaxRateBps] = useState<number>(initialState.taxRateBps);
  const [activeShift, setActiveShift] = useState<ActiveShift | null>(initialState.activeShift);
  const [recordedSales, setRecordedSales] = useState<readonly Sale[]>(initialState.recordedSales);

  const [refundedSaleIds, setRefundedSaleIds] = useState<ReadonlySet<string>>(
    () => new Set(initialState.refundedSaleIds),
  );

  const nextOrderSequence = useRef(initialState.nextOrderSequence);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        operationsStorageKey(isDemoSeeded),
        JSON.stringify({
          taxRateBps,
          activeShift,
          recordedSales,
          refundedSaleIds: Array.from(refundedSaleIds),
          nextOrderSequence: nextOrderSequence.current,
        }),
      );
    } catch (err: unknown) {
      logger.warn('Failed saving store operations state', describeError(err));
    }
  }, [isDemoSeeded, taxRateBps, activeShift, recordedSales, refundedSaleIds]);

  const openShift = useCallback(
    (openingCashCents: number, openedBy?: string): void => {
      const normalizedName =
        openedBy !== undefined && openedBy.trim() !== ''
          ? openedBy.trim()
          : ownerName.trim() !== ''
            ? ownerName.trim()
            : 'Owner';

      setActiveShift({
        id: crypto.randomUUID(),
        openedAt: new Date().toISOString(),
        openedBy: normalizedName,
        openingCashCents,
        salesIds: [],
      });
    },
    [ownerName],
  );

  const closeShift = useCallback((): void => {
    setActiveShift(null);
  }, []);

  const recordSale = useCallback(
    (input: RecordSaleInput): Sale => {
      const orderNumber = `#${String(nextOrderSequence.current)}`;
      nextOrderSequence.current += 1;

      const sale: MutableSale = {
        id: crypto.randomUUID(),
        orderNumber,
        soldAt: new Date().toISOString(),
        itemCount: input.itemCount,
        payment: input.payment,
        status: 'paid',
        totalCents: input.totalCents,
        lines: input.lines,
      };

      if (input.splitBreakdown !== undefined) {
        sale.splitBreakdown = input.splitBreakdown;
      }

      if (input.customerKey !== undefined && input.customerKey !== '') {
        sale.customerKey = input.customerKey;
      }

      if (input.customerName !== undefined && input.customerName !== '') {
        sale.customerName = input.customerName;
      }

      const resolvedCashier =
        input.cashierName !== undefined && input.cashierName.trim() !== ''
          ? input.cashierName.trim()
          : (activeShift?.openedBy ?? (ownerName.trim() !== '' ? ownerName.trim() : 'Owner'));

      sale.cashierName = resolvedCashier;

      deductStock(input.lines.map((line) => ({ itemId: line.itemId, quantity: line.quantity })));
      setRecordedSales((current) => [sale, ...current]);
      setActiveShift((current) =>
        current === null ? null : { ...current, salesIds: [...current.salesIds, sale.id] },
      );

      return sale;
    },
    [activeShift?.openedBy, deductStock, ownerName],
  );

  const refundSale = useCallback(
    (saleId: string, restock: boolean): void => {
      setRefundedSaleIds((current) => {
        if (current.has(saleId)) return current;
        const next = new Set(current);
        next.add(saleId);

        return next;
      });

      if (!restock) return;
      const target = recordedSales.find((sale) => sale.id === saleId);

      if (target?.lines !== undefined && target.lines.length > 0) {
        restoreStock(target.lines.map((line) => ({ itemId: line.itemId, quantity: line.quantity })));
      }
    },
    [recordedSales, restoreStock],
  );

  const shiftSummary = useMemo<ShiftSummary>(() => {
    if (activeShift === null) {
      return {
        orderCount: 0,
        refundCount: 0,
        grossCents: 0,
        cashCents: 0,
        nonCashCents: 0,
        expectedDrawerCents: 0,
      };
    }

    const idSet = new Set(activeShift.salesIds);
    const shiftSales = recordedSales.filter((sale) => idSet.has(sale.id));
    let grossCents = 0;
    let cashCents = 0;
    let nonCashCents = 0;
    let refundCount = 0;

    for (const sale of shiftSales) {
      if (refundedSaleIds.has(sale.id) || sale.status === 'refunded') {
        refundCount += 1;
        continue;
      }

      grossCents += sale.totalCents;

      if (sale.payment === 'split' && sale.splitBreakdown !== undefined) {
        cashCents += sale.splitBreakdown.cash;
        nonCashCents += sale.totalCents - sale.splitBreakdown.cash;
      } else if (sale.payment === 'cash') {
        cashCents += sale.totalCents;
      } else {
        nonCashCents += sale.totalCents;
      }
    }

    return {
      orderCount: shiftSales.length,
      refundCount,
      grossCents,
      cashCents,
      nonCashCents,
      expectedDrawerCents: activeShift.openingCashCents + cashCents,
    };
  }, [activeShift, recordedSales, refundedSaleIds]);

  const value = useMemo<StoreOperationsContextValue>(
    () => ({
      taxRateBps,
      setTaxRateBps,
      activeShift,
      openShift,
      closeShift,
      shiftSummary,
      recordedSales,
      refundedSaleIds,
      recordSale,
      refundSale,
    }),
    [
      taxRateBps,
      activeShift,
      openShift,
      closeShift,
      shiftSummary,
      recordedSales,
      refundedSaleIds,
      recordSale,
      refundSale,
    ],
  );

  return <StoreOperationsContext.Provider value={value}>{children}</StoreOperationsContext.Provider>;
}

export function useStoreOperations(): StoreOperationsContextValue {
  const context = useContext(StoreOperationsContext);

  if (context === null) {
    throw new Error('useStoreOperations must be used inside a StoreOperationsProvider');
  }

  return context;
}

/** Formats basis points as a clean percentage string (e.g. 800 -> "8%", 825 -> "8.25%"). */
export const formatTaxPercent = formatBpsPercent;
