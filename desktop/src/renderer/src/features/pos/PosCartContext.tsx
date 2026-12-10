import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { multiplyMinor, sumMinor } from '@pos/shared/money';
import { aiAgentDesktopClient } from '@/api/useAiAgent';
import type { InventoryItem } from '@/features/inventory';
import { useStoreOperations } from '@/features/operations';
import type { Sale, SaleLineItem } from '@/features/sales/types';
import { useNavigation } from '@/features/shell/NavigationContext';
import { createRendererLogger, describeError } from '@/lib/logger';
import {
  addProductQuantityToLines,
  addProductToLines,
  calculateOrderTotals,
  setProductQuantityInLines,
  stepLineQuantity,
} from './domain';
import type {
  CompletedOrderReceipt,
  LinkedSaleCustomer,
  OrderLine,
  OrderTotals,
  PosPaymentMethod,
  SinglePaymentMethod,
  SplitPaymentBreakdown,
} from './types';

interface MutableRecordSaleInput {
  payment: PosPaymentMethod;
  totalCents: number;
  itemCount: number;
  lines: readonly SaleLineItem[];
  splitBreakdown?: SplitPaymentBreakdown;
  customerKey?: string;
  customerName?: string;
  cashierName?: string;
}

interface MutableReceiptLine {
  itemId: string;
  sku?: string;
  name: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
}

const logger = createRendererLogger('pos-cart');

export type ChargeOrderResult =
  | { readonly ok: true; readonly sale: Sale; readonly receipt: CompletedOrderReceipt }
  | { readonly ok: false; readonly reason: string };

export interface PosCartContextValue {
  readonly lines: readonly OrderLine[];
  readonly totals: OrderTotals;
  readonly selectedCustomer: LinkedSaleCustomer | null;
  readonly selectCustomer: (customer: LinkedSaleCustomer | null) => void;
  readonly payment: PosPaymentMethod;
  readonly paymentMethodConfirmed: boolean;
  readonly checkoutConfirmed: boolean;
  readonly splitBreakdown: SplitPaymentBreakdown | null;
  readonly splitModalOpen: boolean;
  readonly lastReceipt: CompletedOrderReceipt | null;
  readonly receiptModalOpen: boolean;
  readonly isPrintingReceipt: boolean;
  readonly printError: string | null;
  readonly selectProduct: (item: InventoryItem) => void;
  readonly addQuantity: (item: InventoryItem, quantity: number) => void;
  readonly setItemQuantity: (item: InventoryItem, quantity: number) => void;
  readonly stepQuantity: (itemId: string, delta: -1 | 1) => void;
  readonly removeLine: (itemId: string) => void;
  readonly clearCart: () => void;
  readonly selectSinglePayment: (method: SinglePaymentMethod) => void;
  readonly confirmSplit: (breakdown: SplitPaymentBreakdown) => void;
  readonly setSplitModalOpen: (open: boolean) => void;
  readonly setReceiptModalOpen: (open: boolean) => void;
  readonly setCheckoutConfirmed: (confirmed: boolean) => void;
  readonly dismissReceipt: () => void;
  readonly startNewSale: () => void;
  readonly printLastReceipt: () => Promise<boolean>;
  readonly chargeOrder: () => ChargeOrderResult;
}

const PosCartContext = createContext<PosCartContextValue | null>(null);

function isValidSplitForTotal(
  breakdown: SplitPaymentBreakdown | null,
  totalCents: number,
): boolean {
  if (breakdown === null || totalCents <= 0) return false;
  const values = [breakdown.cash, breakdown.transfer, breakdown.card, breakdown.store_credit];
  const activeChannels = values.filter((amount) => amount > 0).length;

  return activeChannels >= 2 && sumMinor(values) === totalCents;
}

export function PosCartProvider({ children }: { readonly children: ReactNode }) {
  const { businessName, ownerName } = useNavigation();
  const { taxRateBps, activeShift, recordSale } = useStoreOperations();
  const [lines, setLines] = useState<readonly OrderLine[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<LinkedSaleCustomer | null>(null);
  const [payment, setPayment] = useState<PosPaymentMethod>('cash');
  const [paymentMethodConfirmed, setPaymentMethodConfirmed] = useState(false);
  const [checkoutConfirmed, setCheckoutConfirmed] = useState(false);
  const [rawSplitBreakdown, setRawSplitBreakdown] = useState<SplitPaymentBreakdown | null>(null);
  const [splitModalOpen, setSplitModalOpen] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<CompletedOrderReceipt | null>(null);
  const [receiptModalOpen, setReceiptModalOpen] = useState(false);
  const [isPrintingReceipt, setIsPrintingReceipt] = useState(false);
  const [printError, setPrintError] = useState<string | null>(null);

  const totals = useMemo(() => calculateOrderTotals(lines, taxRateBps), [lines, taxRateBps]);

  const splitBreakdown = useMemo<SplitPaymentBreakdown | null>(() => {
    if (rawSplitBreakdown === null) return null;

    const allocated = sumMinor([
      rawSplitBreakdown.cash,
      rawSplitBreakdown.transfer,
      rawSplitBreakdown.card,
      rawSplitBreakdown.store_credit,
    ]);

    return allocated === totals.totalCents ? rawSplitBreakdown : null;
  }, [rawSplitBreakdown, totals.totalCents]);

  const selectProduct = useCallback((item: InventoryItem): void => {
    setLastReceipt(null);
    setReceiptModalOpen(false);
    setPrintError(null);
    setCheckoutConfirmed(false);
    setLines((current) => addProductToLines(current, item));
  }, []);

  const addQuantity = useCallback((item: InventoryItem, quantity: number): void => {
    setLastReceipt(null);
    setReceiptModalOpen(false);
    setPrintError(null);
    setCheckoutConfirmed(false);
    setLines((current) => addProductQuantityToLines(current, item, quantity));
  }, []);

  const setItemQuantity = useCallback((item: InventoryItem, quantity: number): void => {
    setLastReceipt(null);
    setReceiptModalOpen(false);
    setPrintError(null);
    setCheckoutConfirmed(false);
    setLines((current) => setProductQuantityInLines(current, item, quantity));
  }, []);

  const stepQuantity = useCallback((itemId: string, delta: -1 | 1): void => {
    setCheckoutConfirmed(false);
    setLines((current) => stepLineQuantity(current, itemId, delta));
  }, []);

  const removeLine = useCallback((itemId: string): void => {
    setCheckoutConfirmed(false);
    setLines((current) => current.filter((line) => line.itemId !== itemId));
  }, []);

  const selectCustomer = useCallback((customer: LinkedSaleCustomer | null): void => {
    setSelectedCustomer(customer);
  }, []);

  const clearCart = useCallback((): void => {
    setLines([]);
    setSelectedCustomer(null);
    setRawSplitBreakdown(null);
    setCheckoutConfirmed(false);
    setPaymentMethodConfirmed(false);
    setPayment((current) => (current === 'split' ? 'cash' : current));
  }, []);

  const selectSinglePayment = useCallback((method: SinglePaymentMethod): void => {
    setPayment(method);
    setRawSplitBreakdown(null);
    setPaymentMethodConfirmed(true);
  }, []);

  const confirmSplit = useCallback((breakdown: SplitPaymentBreakdown): void => {
    setRawSplitBreakdown(breakdown);
    setPayment('split');
    setPaymentMethodConfirmed(true);
  }, []);

  const dismissReceipt = useCallback((): void => {
    setReceiptModalOpen(false);
    setPrintError(null);
    setLastReceipt(null);
  }, []);

  const startNewSale = useCallback((): void => {
    setReceiptModalOpen(false);
    setPrintError(null);
    setLastReceipt(null);
    setLines([]);
    setSelectedCustomer(null);
    setRawSplitBreakdown(null);
    setCheckoutConfirmed(false);
    setPaymentMethodConfirmed(false);
    setPayment('cash');
  }, []);

  const printLastReceipt = useCallback(async (): Promise<boolean> => {
    if (lastReceipt === null) {
      setPrintError('No completed sale receipt is available to print.');

      return false;
    }

    setIsPrintingReceipt(true);
    setPrintError(null);

    try {
      const res = await aiAgentDesktopClient.printThermalReceipt(lastReceipt);
      setIsPrintingReceipt(false);

      if (!res.ok) {
        logger.warn('Thermal receipt print request returned error', {
          orderNumber: lastReceipt.orderNumber,
          code: res.error.code,
          reason: res.error.message,
        });
        setPrintError(res.error.message);

        return false;
      }

      return true;
    } catch (err: unknown) {
      const details = describeError(err);
      logger.error('Failed to print thermal receipt', details);
      setIsPrintingReceipt(false);
      setPrintError('Could not open thermal receipt printer.');

      return false;
    }
  }, [lastReceipt]);

  const chargeOrder = useCallback((): ChargeOrderResult => {
    if (lines.length === 0) {
      return { ok: false, reason: 'The cart is empty. Add at least one item before charging.' };
    }

    if (activeShift === null) {
      return { ok: false, reason: 'No shift is open. Open a shift before taking payment.' };
    }

    const chargedTotals = calculateOrderTotals(lines, taxRateBps);

    if (payment === 'split' && !isValidSplitForTotal(splitBreakdown, chargedTotals.totalCents)) {
      return {
        ok: false,
        reason:
          'Split payment must include at least two payment channels that add up to the exact order total.',
      };
    }

    const receiptLines = lines.map((line) => {
      const entry: MutableReceiptLine = {
        itemId: line.itemId,
        name: line.name,
        quantity: line.quantity,
        unitPriceCents: line.unitPriceCents,
        lineTotalCents: multiplyMinor(line.unitPriceCents, line.quantity),
      };

      if (line.sku !== undefined && line.sku !== '') {
        entry.sku = line.sku;
      }

      return entry;
    });

    const cashierName =
      activeShift.openedBy.trim() !== '' ? activeShift.openedBy.trim() : ownerName;

    const recordSaleInput: MutableRecordSaleInput = {
      payment,
      totalCents: chargedTotals.totalCents,
      itemCount: chargedTotals.itemCount,
      cashierName,
      lines: receiptLines.map((line) => ({
        itemId: line.itemId,
        name: line.name,
        quantity: line.quantity,
        unitPriceCents: line.unitPriceCents,
      })),
    };

    if (payment === 'split' && splitBreakdown !== null) {
      recordSaleInput.splitBreakdown = splitBreakdown;
    }

    if (selectedCustomer !== null) {
      recordSaleInput.customerKey = selectedCustomer.key;
      recordSaleInput.customerName = selectedCustomer.name;
    }

    const sale = recordSale(recordSaleInput);

    const receipt: CompletedOrderReceipt =
      selectedCustomer !== null
        ? {
            orderNumber: sale.orderNumber,
            soldAt: sale.soldAt,
            businessName,
            cashierName,
            customerName: selectedCustomer.name,
            lines: receiptLines,
            subtotalCents: chargedTotals.subtotalCents,
            taxRateBps,
            taxCents: chargedTotals.taxCents,
            totalCents: sale.totalCents,
            payment,
            splitBreakdown: payment === 'split' ? splitBreakdown : null,
          }
        : {
            orderNumber: sale.orderNumber,
            soldAt: sale.soldAt,
            businessName,
            cashierName,
            lines: receiptLines,
            subtotalCents: chargedTotals.subtotalCents,
            taxRateBps,
            taxCents: chargedTotals.taxCents,
            totalCents: sale.totalCents,
            payment,
            splitBreakdown: payment === 'split' ? splitBreakdown : null,
          };

    setLines([]);
    setSelectedCustomer(null);
    setRawSplitBreakdown(null);
    setCheckoutConfirmed(false);
    setPaymentMethodConfirmed(false);
    setPayment('cash');
    setPrintError(null);
    setLastReceipt(receipt);
    setReceiptModalOpen(true);

    return { ok: true, sale, receipt };
  }, [
    lines,
    activeShift,
    taxRateBps,
    payment,
    splitBreakdown,
    selectedCustomer,
    recordSale,
    businessName,
    ownerName,
  ]);

  const value = useMemo<PosCartContextValue>(
    () => ({
      lines,
      totals,
      selectedCustomer,
      selectCustomer,
      payment,
      paymentMethodConfirmed,
      checkoutConfirmed,
      splitBreakdown,
      splitModalOpen,
      lastReceipt,
      receiptModalOpen,
      isPrintingReceipt,
      printError,
      selectProduct,
      addQuantity,
      setItemQuantity,
      stepQuantity,
      removeLine,
      clearCart,
      selectSinglePayment,
      confirmSplit,
      setSplitModalOpen,
      setReceiptModalOpen,
      setCheckoutConfirmed,
      dismissReceipt,
      startNewSale,
      printLastReceipt,
      chargeOrder,
    }),
    [
      lines,
      totals,
      selectedCustomer,
      selectCustomer,
      payment,
      paymentMethodConfirmed,
      checkoutConfirmed,
      splitBreakdown,
      splitModalOpen,
      lastReceipt,
      receiptModalOpen,
      isPrintingReceipt,
      printError,
      selectProduct,
      addQuantity,
      setItemQuantity,
      stepQuantity,
      removeLine,
      clearCart,
      selectSinglePayment,
      confirmSplit,
      dismissReceipt,
      startNewSale,
      printLastReceipt,
      chargeOrder,
    ],
  );

  return <PosCartContext.Provider value={value}>{children}</PosCartContext.Provider>;
}

export function usePosCart(): PosCartContextValue {
  const context = useContext(PosCartContext);

  if (context === null) {
    throw new Error('usePosCart must be used inside a PosCartProvider');
  }

  return context;
}
