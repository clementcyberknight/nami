export type SinglePaymentMethod = 'cash' | 'transfer' | 'card' | 'store_credit';

export type PaymentMethod = SinglePaymentMethod | 'split';

export type SaleStatus = 'paid' | 'refunded';

/** Per-channel integer cent amounts when `payment === 'split'`. */
export type SplitPaymentBreakdown = Readonly<Record<SinglePaymentMethod, number>>;

export interface SaleLineItem {
  readonly itemId: string;
  readonly name: string;
  readonly quantity: number;
  readonly unitPriceCents: number;
}

/** Money is integer minor units (cents), per AGENTS.md §2.C. */
export interface Sale {
  readonly id: string;
  readonly orderNumber: string;
  /** ISO timestamp. */
  readonly soldAt: string;
  readonly itemCount: number;
  readonly payment: PaymentMethod;
  readonly status: SaleStatus;
  readonly totalCents: number;
  /** Present on live POS orders so refunds can restock inventory. */
  readonly lines?: readonly SaleLineItem[];
  /** Present when paid across multiple channels. */
  readonly splitBreakdown?: SplitPaymentBreakdown;
  /** Linked Relate customer key/name when a sale is attached to a customer. */
  readonly customerKey?: string;
  readonly customerName?: string;
  /** Cashier / staff member who was running the shift when the sale was made. */
  readonly cashierName?: string;
}
