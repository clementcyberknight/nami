import { z } from 'zod';
import { memoryTopicSchema, type MemoryTopic } from '@pos/shared/memory';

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

export function inferMemoryTopic(text: string): MemoryTopic {
  const lower = text.toLowerCase();

  if (/\b(?:supplier|vendor|delivery|invoice|farm|roaster)\b/.test(lower)) return 'Suppliers';

  if (/\b(?:guest|vip|allergy|allergic|intoleran|booth|table|customer)\b/.test(lower)) return 'VIP';

  if (/\b(?:kitchen|prep|grill|cooler|oven|espresso|gasket|par|recipe)\b/.test(lower)) {
    return 'Kitchen';
  }

  if (/\b(?:prefer|briefing|report|style|owner)\b/.test(lower)) return 'OwnerPreferences';

  if (/\b(?:stock|reorder|inventory|expiry)\b/.test(lower)) return 'Inventory';

  if (/\b(?:comp|policy|floor|cashier|receipt|front)\b/.test(lower)) return 'FrontOfHouse';

  if (/\b(?:health|permit|inspection|temperature\s+log|compliance)\b/.test(lower)) {
    return 'Compliance';
  }

  return 'BusinessProfile';
}

export function deriveFactSlot(topic: MemoryTopic, factText: string): string {
  const lower = factText.toLowerCase();

  if (/\bprimary\b.*\b(?:dairy|milk|bakery|distributor|supplier)\b/.test(lower)) {
    return 'supplier/primary-dairy';
  }

  if (/\bprimary\b.*\b(?:beef|chicken|protein)\b/.test(lower)) {
    return 'supplier/primary-protein';
  }

  if (/\b(?:briefing|closing\s+report)\b/.test(lower)) {
    return 'owner/closing-report-style';
  }

  if (/\b(?:return|exchange|store\s+credit)\b.*\b(?:policy|limit|\$\d+)\b/.test(lower)) {
    return 'policy/return-exchange';
  }

  if (/\bcomp\b.*\b(?:policy|limit|\$\d+)\b/.test(lower)) {
    return 'policy/service-recovery-comp';
  }

  const words = lower
    .replace(/[^a-z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(
      (w) =>
        w.length > 2 &&
        !['the', 'that', 'our', 'for', 'and', 'with', 'are', 'from', 'now', 'always'].includes(w),
    )
    .slice(0, 4);

  const slug = words.length > 0 ? words.join('-') : 'general';

  return `${topic.toLowerCase()}/${slug}`;
}

/**
 * Offline deterministic memory extractor used when no external LLM runtime is configured
 * (`AGENTS.md §2.A` 100% local/offline fallback) or if structured LLM extraction fails.
 */
export function extractDeterministicMemories(userText: string): ExtractedMemoryBatch {
  const trimmed = userText.trim();
  const facts: ExtractedMemoryBatch['facts'] = [];
  const guests: ExtractedMemoryBatch['guests'] = [];
  const notes: ExtractedMemoryBatch['notes'] = [];
  const reminders: ExtractedMemoryBatch['reminders'] = [];

  const remMatch =
    /\bremind\s+(?:me|us|staff|kitchen)\s+(?:(tomorrow[^,.]*?|tonight[^,.]*?|at\s+[\d:apm\s]+|in\s+\d+\s+\w+|next\s+shift)\s+)?to\s+([^.!?]+)/i.exec(
      trimmed,
    );

  if (remMatch?.[2] !== undefined) {
    const remText = remMatch[2].trim();
    const due = remMatch[1]?.trim();
    reminders.push({
      text: remText,
      topic: inferMemoryTopic(remText),
      dueText: due !== undefined && due !== '' ? due : 'Next shift',
      priority: /\b(?:urgent|asap|high|critical)\b/i.test(trimmed) ? 'high' : 'medium',
    });
  }

  const guestColonMatch =
    /\b(?:[Ss]ave|[Aa]dd|[Uu]pdate)?\s*(?:VIP\s+|vip\s+|[Rr]egular\s+)?[Gg]uest\s+([A-Z][a-z]+(?:\s+[A-Z][a-z'-]+){0,2})\s*[:,-]\s*([^.!?]+)/.exec(
      trimmed,
    );

  const guestNaturalMatch =
    /\b(?:VIP\s+|vip\s+|[Rr]egular\s+)?(?:[Gg]uest|[Cc]ustomer)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z'-]+){0,2})\s+(?:is\s+|has\s+|loves\s+|prefers\s+|always\s+orders\s+)([^.!?]+)/.exec(
      trimmed,
    );

  const chosenGuest = guestColonMatch ?? guestNaturalMatch;

  if (chosenGuest?.[1] !== undefined && chosenGuest[2] !== undefined) {
    const clause = trimmed.slice(chosenGuest.index);

    const hasAllergy = /\b(?:allerg|intoleran|celiac|gluten|peanut|shellfish|sesame|dairy|nut)\b/i.test(
      clause,
    );

    const hasPref = /\b(?:prefer|booth|table|loves|likes|orders|no\s+ice|on\s+the\s+side)\b/i.test(
      clause,
    );

    const guestDraft: ExtractedMemoryBatch['guests'][number] = {
      name: chosenGuest[1].trim(),
      vipTier: /\bowner\s+circle\b/i.test(trimmed)
        ? 'owner_circle'
        : /\bvip\b/i.test(trimmed)
          ? 'vip'
          : 'regular',
    };

    if (hasAllergy) guestDraft.allergies = chosenGuest[2].trim();

    if (hasPref || !hasAllergy) guestDraft.preferences = chosenGuest[2].trim();

    guests.push(guestDraft);
  }

  const noteMatch =
    /\b(?:shift\s+note|handoff\s+note)\s*:?\s*([^.!?]+)/i.exec(trimmed) ??
    (/\b(?:shorted|leaking|broken|gasket|compressor|temperature\s+dropped)\b/i.test(trimmed) &&
    reminders.length === 0 &&
    guests.length === 0
      ? [trimmed, trimmed]
      : null);

  if (noteMatch?.[1] !== undefined) {
    const nText = noteMatch[1].trim();
    notes.push({
      text: nText,
      topic: inferMemoryTopic(nText),
      severity: /\b(?:urgent|broken|leaking|critical)\b/i.test(nText)
        ? 'urgent'
        : /\b(?:shorted|warn|late|drop)\b/i.test(nText)
          ? 'warning'
          : 'info',
    });
  }

  const explicitFactMatch =
    /\b(?:remember|memorize|keep\s+in\s+mind|don'?t\s+forget)(?:\s+that)?\s*:?\s+([^.!?]+)/i.exec(
      trimmed,
    );

  const implicitFactMatch =
    explicitFactMatch ??
    (guests.length === 0 && reminders.length === 0 && notes.length === 0
      ? /\b((?:i\s+prefer|from\s+now\s+on|our\s+(?:policy|rule|target|margin|primary\s+supplier|closing|opening|par)|we\s+switched\s+(?:our\s+)?supplier)[^.!?]+)/i.exec(
          trimmed,
        )
      : null);

  if (implicitFactMatch?.[1] !== undefined) {
    const fText = implicitFactMatch[1].trim();

    if (fText.length >= 8) {
      const topic = inferMemoryTopic(fText);
      facts.push({
        slot: deriveFactSlot(topic, fText),
        text: fText,
        topic,
      });
    }
  }

  return { facts, guests, suppliers: [], notes, reminders };
}
