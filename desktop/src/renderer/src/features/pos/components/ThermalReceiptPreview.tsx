import type { ThermalReceiptPayload } from '@pos/shared/receipt';
import { formatTaxPercent } from '@/features/operations';
import { formatMoney } from '@/lib/format';
import {
  SINGLE_PAYMENT_METHODS,
  type PosPaymentMethod,
  type SinglePaymentMethod,
} from '../types';

const PAYMENT_LABELS: Readonly<Record<PosPaymentMethod, string>> = {
  cash: 'CASH',
  transfer: 'BANK TRANSFER',
  card: 'CARD / POS',
  store_credit: 'STORE CREDIT',
  split: 'SPLIT PAYMENT',
};

const CHANNEL_LABELS: Readonly<Record<SinglePaymentMethod, string>> = {
  cash: 'CASH',
  transfer: 'TRANSFER',
  card: 'CARD / POS',
  store_credit: 'STORE CREDIT',
};

function formatReceiptDateTime(iso: string): string {
  const parsed = new Date(iso);

  if (Number.isNaN(parsed.getTime())) return iso;

  return parsed.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export interface ThermalReceiptPreviewProps {
  readonly receipt: ThermalReceiptPayload;
}

export function ThermalReceiptPreview({ receipt }: ThermalReceiptPreviewProps) {
  return (
    <div
      aria-label={`Thermal receipt ${receipt.orderNumber}`}
      className="mx-auto flex w-full max-w-[336px] flex-col gap-3 rounded-2xl border border-border-button-default bg-background-primary-default p-4 font-mono text-caption-1-regular text-text-primary shadow-xs"
    >
      {/* Header */}
      <div className="flex flex-col items-center gap-0.5 border-b border-dashed border-separator-border pb-2.5 text-center">
        <span className="text-body-semibold tracking-wide text-text-primary uppercase">
          {receipt.businessName}
        </span>
        <span className="text-caption-2-regular text-text-tertiary">OFFICIAL SALE RECEIPT</span>
      </div>

      {/* Meta */}
      <div className="flex flex-col gap-1 border-b border-dashed border-separator-border pb-2.5 text-caption-2-regular text-text-secondary">
        <div className="flex items-center justify-between gap-2">
          <span>DATE</span>
          <span className="text-text-primary tabular-nums">
            {formatReceiptDateTime(receipt.soldAt)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span>RECEIPT</span>
          <span className="text-caption-2-semibold text-text-primary tabular-nums">
            {receipt.orderNumber}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span>CASHIER</span>
          <span className="truncate text-text-primary">{receipt.cashierName}</span>
        </div>
        {receipt.customerName !== undefined && receipt.customerName !== '' && (
          <div className="flex items-center justify-between gap-2">
            <span>CUSTOMER</span>
            <span className="truncate text-caption-2-semibold text-text-primary">
              {receipt.customerName}
            </span>
          </div>
        )}
        <div className="flex items-center justify-between gap-2">
          <span>TERMINAL</span>
          <span className="text-text-primary">POS-01</span>
        </div>
      </div>

      {/* Line items */}
      <div className="flex flex-col gap-1.5 border-b border-dashed border-separator-border pb-2.5">
        <div className="grid grid-cols-[1fr_36px_64px_68px] gap-1 text-caption-2-semibold text-text-tertiary">
          <span>ITEM</span>
          <span className="text-center">QTY</span>
          <span className="text-end">PRICE</span>
          <span className="text-end">TOTAL</span>
        </div>
        {receipt.lines.map((line) => (
          <div
            key={line.itemId}
            className="grid grid-cols-[1fr_36px_64px_68px] items-baseline gap-1 text-caption-2-regular text-text-primary tabular-nums"
          >
            <div className="min-w-0">
              <span className="block truncate">{line.name}</span>
              {line.sku !== undefined && line.sku !== '' && (
                <span className="block truncate text-[10px] text-text-tertiary">{line.sku}</span>
              )}
            </div>
            <span className="text-center">{line.quantity}</span>
            <span className="text-end text-text-secondary">
              {formatMoney(line.unitPriceCents)}
            </span>
            <span className="text-end text-caption-2-semibold">
              {formatMoney(line.lineTotalCents)}
            </span>
          </div>
        ))}
      </div>

      {/* Totals */}
      <div className="flex flex-col gap-1 border-b border-dashed border-separator-border pb-2.5 tabular-nums">
        <div className="flex items-center justify-between text-caption-2-regular text-text-secondary">
          <span>SUBTOTAL</span>
          <span>{formatMoney(receipt.subtotalCents)}</span>
        </div>
        <div className="flex items-center justify-between text-caption-2-regular text-text-secondary">
          <span>TAX ({formatTaxPercent(receipt.taxRateBps)})</span>
          <span>{formatMoney(receipt.taxCents)}</span>
        </div>
        <div className="mt-1 flex items-baseline justify-between text-body-2-semibold text-text-primary">
          <span>TOTAL</span>
          <span>{formatMoney(receipt.totalCents)}</span>
        </div>
      </div>

      {/* Payment details */}
      <div className="flex flex-col gap-1 border-b border-dashed border-separator-border pb-2.5 text-caption-2-regular text-text-secondary tabular-nums">
        <div className="flex items-center justify-between">
          <span>PAYMENT</span>
          <span className="text-caption-2-semibold text-text-primary">
            {PAYMENT_LABELS[receipt.payment]}
          </span>
        </div>
        {receipt.payment === 'split' &&
          receipt.splitBreakdown !== null &&
          SINGLE_PAYMENT_METHODS.map((channel) => {
            const cents = receipt.splitBreakdown?.[channel] ?? 0;

            if (cents <= 0) return null;

            return (
              <div key={channel} className="flex items-center justify-between ps-2">
                <span>• {CHANNEL_LABELS[channel]}</span>
                <span className="text-text-primary">{formatMoney(cents)}</span>
              </div>
            );
          })}
        <div className="flex items-center justify-between">
          <span>CHANGE</span>
          <span className="text-text-primary">$0.00</span>
        </div>
      </div>

      {/* Footer */}
      <div className="flex flex-col items-center gap-0.5 text-center text-caption-2-regular text-text-tertiary">
        <span className="text-caption-2-semibold text-text-secondary">
          THANK YOU FOR YOUR VISIT!
        </span>
        <span>Powered by Maya POS</span>
      </div>
    </div>
  );
}
