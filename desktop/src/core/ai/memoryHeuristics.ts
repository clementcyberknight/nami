import { z } from 'zod';
import { memoryTopicSchema } from '@pos/shared/memory';

export const extractedMemoryBatchSchema = z.object({
  facts: z
    .array(
      z.object({
        slot: z
          .string()
          .min(1)
          .max(120)
          .describe(
            'Stable lowercase category/key slug so updated facts supersede older ones, e.g. "owner/closing-report-style", "supplier/primary-dairy", "policy/return-exchange", "inventory/milk-restock-par".',
          ),
        text: z.string().min(1).max(600),
        topic: memoryTopicSchema,
      }),
    )
    .max(4),
  guests: z
    .array(
      z.object({
        name: z.string().min(1).max(120),
        allergies: z.string().max(400).optional(),
        preferences: z.string().max(400).optional(),
        vipTier: z.enum(['regular', 'vip', 'owner_circle']).optional(),
        recoveryContext: z.string().max(400).optional(),
      }),
    )
    .max(3),
  suppliers: z
    .array(
      z.object({
        name: z.string().min(1).max(120),
        category: z.string().min(1).max(100),
        contact: z.string().max(160).optional(),
        schedule: z.string().max(240).optional(),
        notes: z.string().max(400).optional(),
      }),
    )
    .max(2),
  notes: z
    .array(
      z.object({
        text: z.string().min(1).max(600),
        topic: memoryTopicSchema,
        severity: z.enum(['info', 'warning', 'urgent']),
      }),
    )
    .max(2),
  reminders: z
    .array(
      z.object({
        text: z.string().min(1).max(400),
        topic: memoryTopicSchema,
        dueText: z.string().max(120).optional(),
        priority: z.enum(['high', 'medium', 'low']).optional(),
      }),
    )
    .max(2),
});

export type ExtractedMemoryBatch = z.infer<typeof extractedMemoryBatchSchema>;

const MEMORABLE_SIGNAL_PATTERN =
  /\b(?:remember|memorize|keep\s+in\s+mind|don'?t\s+forget|from\s+now\s+on|always|never|i\s+prefer|my\s+preference|our\s+(?:policy|rule|target|margin|supplier|vendor|distributor|closing|opening|par|hours|return|exchange)|primary\s+supplier|switched\s+(?:our\s+)?supplier|allergic|allergy|intoleran|celiac|vip|regular\s+(?:guest|customer|shopper)|guest\s+[a-z]|customer\s+[a-z]|booth\s*#?\d|table\s*#?\d|aisle\s*#?\d|remind\s+(?:me|us|staff|team|kitchen)|shift\s+note|handoff\s+note|shorted|broken|leaking|gasket|cooler|freezer|scanner|compressor)\b/i;

const PURE_QUERY_OR_POS_COMMAND_PATTERN =
  /^(?:what|who|when|where|how\s+much|how\s+many|show|open|go\s+to|switch\s+to|navigate|summarize|explain|chart|plot|print|reprint|clear\s+cart|next\s+sale|sell\s+\d|add\s+\d|refund\s+#?\d)/i;

/**
 * Fast pre-filter so routine POS/navigation/chart queries incur zero extraction overhead.
 */
export function containsMemorableSignal(userText: string): boolean {
  const trimmed = userText.trim();

  if (trimmed.length < 12) return false;

  if (
    PURE_QUERY_OR_POS_COMMAND_PATTERN.test(trimmed) &&
    !/\b(?:remember|allergic|allergy|prefer|remind|shift\s+note|policy|switched\s+supplier)\b/i.test(
      trimmed,
    )
  ) {
    return false;
  }

  return MEMORABLE_SIGNAL_PATTERN.test(trimmed);
}
