import { z } from 'zod';

export const receiptLineSchema = z.object({
  itemId: z.string(),
  sku: z.string().optional(),
  name: z.string(),
  quantity: z.number().int().min(1),
  unitPriceCents: z.number().int().min(0),
  lineTotalCents: z.number().int().min(0),
});

export type ReceiptLine = z.infer<typeof receiptLineSchema>;

export const receiptSplitSchema = z.object({
  cash: z.number().int().min(0),
  transfer: z.number().int().min(0),
  card: z.number().int().min(0),
  store_credit: z.number().int().min(0),
});

export const thermalReceiptPayloadSchema = z.object({
  orderNumber: z.string().min(1),
  soldAt: z.string().min(1),
  businessName: z.string().min(1),
  cashierName: z.string().min(1),
  customerName: z.string().min(1).optional(),
  lines: z.array(receiptLineSchema).min(1),
  subtotalCents: z.number().int().min(0),
  taxRateBps: z.number().int().min(0),
  taxCents: z.number().int().min(0),
  totalCents: z.number().int().min(0),
  payment: z.enum(['cash', 'transfer', 'card', 'store_credit', 'split']),
  splitBreakdown: receiptSplitSchema.nullable(),
});

export type ThermalReceiptPayload = z.infer<typeof thermalReceiptPayloadSchema>;
