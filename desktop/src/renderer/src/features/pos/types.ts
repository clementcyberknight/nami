import type { SinglePaymentMethod, SplitPaymentBreakdown } from '@/features/sales/types';

export const SINGLE_PAYMENT_METHODS: readonly SinglePaymentMethod[] = [
  'cash',
  'transfer',
  'card',
  'store_credit',
];

export const POS_PAYMENT_METHODS = ['cash', 'transfer', 'card', 'store_credit', 'split'] as const;
export type PosPaymentMethod = (typeof POS_PAYMENT_METHODS)[number];

export type { SinglePaymentMethod, SplitPaymentBreakdown };

export interface OrderLine {
  readonly itemId: string;
  readonly name: string;
  readonly unitPriceCents: number;
  readonly quantity: number;
  readonly maxStock: number;
}

export interface OrderTotals {
  readonly itemCount: number;
  readonly subtotalCents: number;
  readonly taxCents: number;
  readonly totalCents: number;
}

export interface CompletedOrderReceipt {
  readonly orderNumber: string;
  readonly totalCents: number;
  readonly payment: PosPaymentMethod;
}
