import { useState, type ComponentType } from 'react';
import type { MemoryGuest } from '@pos/shared/memory';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { RadioGroup } from '@/components/base/radio/radio';
import { RadioCard } from '@/components/base/radio/radio-card';
import { formatTaxPercent } from '@/features/operations';
import { formatMoney } from '@/lib/format';
import {
  CardIcon,
  CashIcon,
  CheckIcon,
  MinusIcon,
  PlusIcon,
  PrinterIcon,
  SplitIcon,
  TransferIcon,
  UsersIcon,
  WalletIcon,
} from '@/ui/icons';
import { cx } from '@/utils/cx';
import { isSinglePaymentMethod } from '../domain';
import {
  SINGLE_PAYMENT_METHODS,
  type CompletedOrderReceipt,
  type LinkedSaleCustomer,
  type OrderLine,
  type OrderTotals,
  type PosPaymentMethod,
  type SinglePaymentMethod,
  type SplitPaymentBreakdown,
} from '../types';
import { CustomerLinkCard } from './CustomerLinkCard';

type IconComponent = ComponentType<{ className?: string }>;

const SINGLE_PAYMENT_META: Readonly<Record<SinglePaymentMethod, { label: string; icon: IconComponent }>> = {
  cash: { label: 'Cash', icon: CashIcon },
  transfer: { label: 'Transfer', icon: TransferIcon },
  card: { label: 'Card / POS', icon: CardIcon },
  store_credit: { label: 'Store Credit', icon: WalletIcon },
};

const ALL_PAYMENT_LABELS: Readonly<Record<PosPaymentMethod, string>> = {
  cash: 'Cash',
  transfer: 'Transfer',
  card: 'Card / POS',
  store_credit: 'Store Credit',
  split: 'Split',
};

interface OrderPanelProps {
  readonly lines: readonly OrderLine[];
  readonly totals: OrderTotals;
  readonly taxRateBps: number;
  readonly shiftOpen: boolean;
  readonly customers: readonly MemoryGuest[];
  readonly selectedCustomer: LinkedSaleCustomer | null;
  readonly isSavingCustomer: boolean;
  readonly onSelectCustomer: (customer: LinkedSaleCustomer | null) => void;
  readonly onCreateCustomer: (name: string, preferences: string) => Promise<void>;
  readonly payment: PosPaymentMethod;
  readonly splitBreakdown: SplitPaymentBreakdown | null;
  readonly lastReceipt: CompletedOrderReceipt | null;
  readonly isPrintingReceipt: boolean;
  readonly onSelectSinglePayment: (method: SinglePaymentMethod) => void;
  readonly onOpenSplitModal: () => void;
  readonly onOpenReceiptModal: () => void;
  readonly onPrintReceipt: () => void;
  readonly onStartNewSale: () => void;
  readonly onStepQuantity: (itemId: string, delta: -1 | 1) => void;
  readonly onClear: () => void;
  readonly onCharge: () => void;
}

function describeSplit(breakdown: SplitPaymentBreakdown): string {
  const parts: string[] = [];

  for (const method of SINGLE_PAYMENT_METHODS) {
    const cents = breakdown[method];

    if (cents > 0) {
      parts.push(`${SINGLE_PAYMENT_META[method].label} ${formatMoney(cents)}`);
    }
  }

  return parts.join(' • ');
}

export function OrderPanel({
  lines,
  totals,
  taxRateBps,
  shiftOpen,
  customers,
  selectedCustomer,
  isSavingCustomer,
  onSelectCustomer,
  onCreateCustomer,
  payment,
  splitBreakdown,
  lastReceipt,
  isPrintingReceipt,
  onSelectSinglePayment,
  onOpenSplitModal,
  onOpenReceiptModal,
  onPrintReceipt,
  onStartNewSale,
  onStepQuantity,
  onClear,
  onCharge,
}: OrderPanelProps) {
  const [customerOpen, setCustomerOpen] = useState(false);
  const isEmpty = lines.length === 0;
  const isSplit = payment === 'split';

  const splitAllocatedTotal =
    splitBreakdown === null
      ? 0
      : splitBreakdown.cash + splitBreakdown.transfer + splitBreakdown.card + splitBreakdown.store_credit;

  const splitMatchesOrder = isSplit && splitBreakdown !== null && splitAllocatedTotal === totals.totalCents;

  return (
    <aside
      aria-label="Current order"
      className="flex h-full w-full shrink-0 flex-col border-t border-separator-border bg-background-primary-default lg:w-[372px] lg:border-s lg:border-t-0 xl:w-[396px]"
    >
      {/* Header */}
      <header className="flex h-13 shrink-0 items-center justify-between border-b border-separator-border px-4">
        <div className="flex items-center gap-2">
          <h2 className="text-body-semibold text-text-primary">Order</h2>
          <Chip variant="caption" color="neutral" className="tabular-nums">
            {totals.itemCount}
          </Chip>
        </div>
        <div className="flex items-center gap-1.5">
          {!isEmpty && (
            <Button variant="ghost" size="xs" onClick={onClear}>
              Clear
            </Button>
          )}
          <Button
            type="button"
            variant={customerOpen || selectedCustomer !== null ? 'secondary' : 'ghost'}
            size="xs"
            iconOnly
            leadingIcon={UsersIcon}
            aria-label={
              selectedCustomer !== null
                ? `Customer: ${selectedCustomer.name}`
                : 'Link customer to sale'
            }
            aria-expanded={customerOpen}
            onClick={() => {
              setCustomerOpen((open) => !open);
            }}
          />
        </div>
      </header>

      {/* Collapsible customer link backed by Relate memory graph */}
      {(customerOpen || selectedCustomer !== null) && (
        <CustomerLinkCard
          expanded={customerOpen}
          customers={customers}
          selectedCustomer={selectedCustomer}
          isSavingCustomer={isSavingCustomer}
          onSelectCustomer={(customer) => {
            onSelectCustomer(customer);
            setCustomerOpen(false);
          }}
          onCreateCustomer={async (name, preferences) => {
            await onCreateCustomer(name, preferences);
            setCustomerOpen(false);
          }}
        />
      )}

      {/* Recent charge receipt card with Print / View / Next Sale actions */}
      {lastReceipt !== null && isEmpty && (
        <div
          role="status"
          className="mx-4 mt-3 flex flex-col gap-2.5 rounded-2xl border border-separator-border bg-background-secondary-default p-3"
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-col">
              <span className="text-caption-1-semibold text-text-primary tabular-nums">
                Sale {lastReceipt.orderNumber} completed
              </span>
              <span className="text-caption-2-regular text-text-secondary">
                Paid via {ALL_PAYMENT_LABELS[lastReceipt.payment]}
              </span>
            </div>
            <span className="text-body-2-semibold text-text-primary tabular-nums">
              {formatMoney(lastReceipt.totalCents)}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              variant="secondary"
              size="xs"
              leadingIcon={PrinterIcon}
              disabled={isPrintingReceipt}
              onClick={onPrintReceipt}
              className="flex-1 justify-center"
            >
              {isPrintingReceipt ? 'Printing…' : 'Print'}
            </Button>
            <Button
              variant="secondary"
              size="xs"
              onClick={onOpenReceiptModal}
              className="flex-1 justify-center"
            >
              Receipt
            </Button>
            <Button
              variant="primary"
              size="xs"
              leadingIcon={PlusIcon}
              onClick={onStartNewSale}
              className="flex-1 justify-center"
            >
              Next Sale
            </Button>
          </div>
        </div>
      )}

      {/* Line items */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {isEmpty ? (
          <div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
            <p className="text-body-medium text-text-secondary">No items in order</p>
            <p className="mt-0.5 text-caption-1-regular text-text-tertiary">
              Select a product from the catalog to begin
            </p>
          </div>
        ) : (
          <ul className="flex flex-col divide-y divide-separator-border">
            {lines.map((line) => (
              <li key={line.itemId} className="flex items-center justify-between gap-3 py-3 first:pt-1 last:pb-1">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-body-2-medium text-text-primary">{line.name}</span>
                  <span className="text-caption-1-regular text-text-tertiary tabular-nums">
                    {formatMoney(line.unitPriceCents)} each
                  </span>
                </div>

                {/* Quantity stepper */}
                <div className="flex shrink-0 items-center gap-1 rounded-lg bg-background-secondary-default p-0.5">
                  <button
                    type="button"
                    aria-label={`Decrease ${line.name}`}
                    onClick={() => {
                      onStepQuantity(line.itemId, -1);
                    }}
                    className="flex size-7 cursor-pointer items-center justify-center rounded-md text-foreground-icon-secondary outline-none transition-colors duration-150 hover:bg-background-primary-default hover:text-foreground-icon-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                  >
                    <MinusIcon className="size-3.5" />
                  </button>
                  <span className="min-w-6 text-center text-body-2-medium text-text-primary tabular-nums">
                    {line.quantity}
                  </span>
                  <button
                    type="button"
                    aria-label={`Increase ${line.name}`}
                    disabled={line.quantity >= line.maxStock}
                    onClick={() => {
                      onStepQuantity(line.itemId, 1);
                    }}
                    className="flex size-7 cursor-pointer items-center justify-center rounded-md text-foreground-icon-secondary outline-none transition-colors duration-150 hover:bg-background-primary-default hover:text-foreground-icon-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <PlusIcon className="size-3.5" />
                  </button>
                </div>

                <span className="w-18 shrink-0 text-end text-body-2-semibold text-text-primary tabular-nums">
                  {formatMoney(line.unitPriceCents * line.quantity)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Payment method + totals + charge CTA */}
      <footer className="flex shrink-0 flex-col gap-3.5 border-t border-separator-border p-4">
        <div className="flex flex-col gap-2">
          <span className="text-caption-2-semibold tracking-wider text-text-tertiary uppercase">
            Payment method
          </span>

          {/* 2x2 single payment channels */}
          <RadioGroup
            aria-label="Payment method"
            value={isSplit ? '' : payment}
            onChange={(raw) => {
              if (isSinglePaymentMethod(raw)) onSelectSinglePayment(raw);
            }}
            className="grid grid-cols-2 gap-2"
          >
            {SINGLE_PAYMENT_METHODS.map((method) => {
              const { label, icon: Icon } = SINGLE_PAYMENT_META[method];

              return (
                <RadioCard
                  key={method}
                  value={method}
                  title={
                    <span className="flex items-center gap-2">
                      <Icon className="size-4 shrink-0 text-foreground-icon-secondary" />
                      <span className="text-body-2-medium text-text-primary">{label}</span>
                    </span>
                  }
                  className={(state) =>
                    cx(
                      'py-2 pe-3 ps-3',
                      state.isSelected && 'border-accent-500 bg-background-secondary-default',
                    )
                  }
                />
              );
            })}
          </RadioGroup>

          {/* Full-width Split Payment row */}
          <button
            type="button"
            onClick={onOpenSplitModal}
            className={cx(
              'flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-2lg border px-3 py-2 text-start outline-none',
              'transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-border-focus-ring',
              isSplit
                ? 'border-accent-500 bg-background-secondary-default'
                : 'border-border-button-default bg-background-primary-default hover:bg-background-primary-hover',
            )}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-status-lime-background text-status-lime-text">
                <SplitIcon className="size-4" />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-body-2-medium text-text-primary">Split Payment</span>
                <span className="truncate text-caption-2-regular text-text-tertiary">
                  {splitBreakdown !== null && splitMatchesOrder
                    ? describeSplit(splitBreakdown)
                    : isSplit
                      ? 'Order total changed — reconfigure split'
                      : 'Pay with multiple payment methods'}
                </span>
              </span>
            </span>
            <Chip variant="caption" color={splitMatchesOrder ? 'lime' : 'neutral'}>
              {splitMatchesOrder ? 'Edit' : 'Configure'}
            </Chip>
          </button>
        </div>

        <dl className="flex flex-col gap-1.5 border-t border-separator-border pt-3">
          <div className="flex items-center justify-between text-caption-1-regular text-text-secondary">
            <dt>Subtotal</dt>
            <dd className="tabular-nums">{formatMoney(totals.subtotalCents)}</dd>
          </div>
          <div className="flex items-center justify-between text-caption-1-regular text-text-secondary">
            <dt>Tax ({formatTaxPercent(taxRateBps)})</dt>
            <dd className="tabular-nums">{formatMoney(totals.taxCents)}</dd>
          </div>
          <div className="mt-1 flex items-baseline justify-between">
            <dt className="text-body-medium text-text-primary">Total</dt>
            <dd className="font-display text-title-2-semibold text-text-primary tabular-nums">
              {formatMoney(totals.totalCents)}
            </dd>
          </div>
        </dl>

        <Button
          variant="primary"
          disabled={isEmpty || !shiftOpen || (isSplit && !splitMatchesOrder)}
          leadingIcon={CheckIcon}
          onClick={onCharge}
          className="h-10 w-full justify-center rounded-xl"
        >
          {!shiftOpen
            ? 'Open shift to charge'
            : isSplit && !splitMatchesOrder
              ? 'Configure split to charge'
              : isEmpty
                ? 'Charge $0.00'
                : `Charge ${formatMoney(totals.totalCents)}`}
        </Button>
      </footer>
    </aside>
  );
}
