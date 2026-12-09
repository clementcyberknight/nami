import {
  Output,
  createSummaryMessage,
  extractSummary,
  generateText,
  pruneMessages,
  splitMessages,
  type LanguageModel,
  type ModelMessage,
} from 'ai';
import { z } from 'zod';
import {
  memoryTopicSchema,
  type MemoryCommandResult,
  type MemoryFact,
  type MemoryGuest,
  type MemoryNote,
  type MemoryReminder,
  type MemorySupplier,
  type MemoryTopic,
} from '@pos/shared/memory';
import { createCoreLogger, describeCoreError } from '../logger';
import type { RelateMemoryClient } from '../memory/relateClient';
import { resolveLanguageModel, type ResolvedAiConfig } from './modelFactory';

const logger = createCoreLogger('memory-manager');

const DEFAULT_KEEP_RECENT_EXCHANGES = 12;
const STEP_TOKEN_COMPACTION_THRESHOLD = 12_000;
const MAX_SUMMARY_LINE_CHARS = 180;
const MAX_SUMMARY_LINES = 14;

/**
 * Estimates rough token count (~4 chars/token) for fast in-loop compaction triggers.
 */
export function estimateMessagesTokens(messages: readonly ModelMessage[]): number {
  let chars = 0;
  for (const msg of messages) {
    if (typeof msg.content === 'string') {
      chars += msg.content.length;
    } else {
      chars += JSON.stringify(msg.content).length;
    }
  }
  return Math.ceil(chars / 4);
}

function summarizeMessageText(msg: ModelMessage): string | null {
  if (msg.role !== 'user' && msg.role !== 'assistant') return null;
  let raw = '';
  if (typeof msg.content === 'string') {
    raw = msg.content;
  } else {
    for (const part of msg.content) {
      if (part.type === 'text') {
        raw += `${raw !== '' ? ' ' : ''}${part.text}`;
      }
    }
  }
  const singleLine = raw.replace(/\s+/g, ' ').trim();
  if (singleLine === '') return null;
  const clipped =
    singleLine.length > MAX_SUMMARY_LINE_CHARS
      ? `${singleLine.slice(0, MAX_SUMMARY_LINE_CHARS - 1)}…`
      : singleLine;
  const speaker = msg.role === 'user' ? 'Owner' : 'Maya';
  return `- ${speaker}: ${clipped}`;
}

/**
 * AI SDK 7 Conversation Memory & Context Window Compactor (`pruneMessages`, `splitMessages`,
 * `extractSummary`, `createSummaryMessage`).
 *
 * 1. Prunes stale reasoning blocks and tool-call payloads older than the last 3 messages.
 * 2. Splits conversation history along atomic tool-call exchange boundaries, keeping the most
 *    recent exchanges verbatim while folding older turns into a marked `createSummaryMessage`.
 */
export function compactConversationMessages(
  messages: ModelMessage[],
  options: { readonly keepRecentExchanges?: number } = {},
): ModelMessage[] {
  const keepRecentExchanges = options.keepRecentExchanges ?? DEFAULT_KEEP_RECENT_EXCHANGES;
  const pruned = pruneMessages({
    messages,
    reasoning: 'all',
    toolCalls: 'before-last-3-messages',
    emptyMessages: 'remove',
  });

  const extracted = extractSummary(pruned);
  const split = splitMessages({
    messages: extracted.messages,
    keepRecentExchanges,
  });

  if (split.older.length === 0) {
    if (extracted.summary !== undefined) {
      return [...split.system, ...split.custom, extracted.summary, ...split.recent];
    }
    return pruned;
  }

  const priorSummaryLines: string[] = [];
  if (extracted.summary !== undefined && typeof extracted.summary.content === 'string') {
    for (const line of extracted.summary.content.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.startsWith('- ')) {
        priorSummaryLines.push(trimmed);
      }
    }
  }

  const olderLines: string[] = [];
  for (const oldMsg of split.older) {
    const bullet = summarizeMessageText(oldMsg);
    if (bullet !== null) {
      olderLines.push(bullet);
    }
  }

  const mergedBullets = [...priorSummaryLines, ...olderLines].slice(-MAX_SUMMARY_LINES);
  if (mergedBullets.length === 0) {
    return [...split.system, ...split.custom, ...split.recent];
  }

  const summaryMessage = createSummaryMessage(
    `[Compacted Shift Conversation Memory]\n${mergedBullets.join('\n')}`,
  );

  return [...split.system, ...split.custom, summaryMessage, ...split.recent];
}

/**
 * Step-level context compaction helper for `ToolLoopAgent`'s `prepareStep`.
 */
export function compactStepMessagesIfNeeded(messages: ModelMessage[]): ModelMessage[] | undefined {
  if (estimateMessagesTokens(messages) <= STEP_TOKEN_COMPACTION_THRESHOLD) {
    return undefined;
  }
  return pruneMessages({
    messages,
    reasoning: 'all',
    toolCalls: 'before-last-3-messages',
    emptyMessages: 'remove',
  });
}

// ---- AI SDK 7 Structured Memory Extraction (`generateText` + `Output.object`) ----

export const extractedMemoryBatchSchema = z.object({
  facts: z
    .array(
      z.object({
        slot: z
          .string()
          .min(1)
          .max(120)
          .describe(
            'Stable lowercase category/key slug so updated facts supersede older ones, e.g. "owner/closing-report-style", "supplier/primary-protein", "policy/comp-limit", "kitchen/lunch-par".',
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
  /\b(?:remember|memorize|keep\s+in\s+mind|don'?t\s+forget|from\s+now\s+on|always|never|i\s+prefer|my\s+preference|our\s+(?:policy|rule|target|margin|supplier|vendor|closing|opening|par|hours)|primary\s+supplier|switched\s+(?:our\s+)?supplier|allergic|allergy|intoleran|celiac|vip|regular\s+guest|guest\s+[a-z]|customer\s+[a-z]|booth\s*#?\d|table\s*#?\d|remind\s+(?:me|us|staff|kitchen)|shift\s+note|handoff\s+note|shorted|broken|leaking|gasket|cooler|compressor)\b/i;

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

function inferTopicFromText(text: string): MemoryTopic {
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

function deriveSlotSlug(topic: MemoryTopic, factText: string): string {
  const lower = factText.toLowerCase();
  if (/\bprimary\b.*\b(?:supplier|beef|chicken|protein)\b/.test(lower)) {
    return 'supplier/primary-protein';
  }
  if (/\b(?:briefing|closing\s+report)\b/.test(lower)) {
    return 'owner/closing-report-style';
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

  // 1. Reminder patterns: "Remind me tomorrow at 8 AM to ..."
  const remMatch =
    /\bremind\s+(?:me|us|staff|kitchen)\s+(?:(tomorrow[^,.]*?|tonight[^,.]*?|at\s+[\d:apm\s]+|in\s+\d+\s+\w+|next\s+shift)\s+)?to\s+([^.!?]+)/i.exec(
      trimmed,
    );
  if (remMatch?.[2] !== undefined) {
    const remText = remMatch[2].trim();
    const due = remMatch[1]?.trim();
    reminders.push({
      text: remText,
      topic: inferTopicFromText(remText),
      ...(due !== undefined && due !== '' ? { dueText: due } : { dueText: 'Next shift' }),
      priority: /\b(?:urgent|asap|high|critical)\b/i.test(trimmed) ? 'high' : 'medium',
    });
  }

  // 2. Guest allergy / preference patterns:
  //    "Guest Elena Park is severely allergic to sesame and prefers booth 2"
  //    "Save guest Elena Park: peanut allergy"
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
    const gName = chosenGuest[1].trim();
    const clause = trimmed.slice(chosenGuest.index);
    const hasAllergy = /\b(?:allerg|intoleran|celiac|gluten|peanut|shellfish|sesame|dairy|nut)\b/i.test(
      clause,
    );
    const hasPref = /\b(?:prefer|booth|table|loves|likes|orders|no\s+ice|on\s+the\s+side)\b/i.test(
      clause,
    );
    guests.push({
      name: gName,
      ...(hasAllergy ? { allergies: chosenGuest[2].trim() } : {}),
      ...(hasPref || !hasAllergy ? { preferences: chosenGuest[2].trim() } : {}),
      vipTier: /\bowner\s+circle\b/i.test(trimmed)
        ? 'owner_circle'
        : /\bvip\b/i.test(trimmed)
          ? 'vip'
          : 'regular',
    });
  }

  // 3. Shift note / equipment / delivery shortage patterns:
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
      topic: inferTopicFromText(nText),
      severity: /\b(?:urgent|broken|leaking|critical)\b/i.test(nText)
        ? 'urgent'
        : /\b(?:shorted|warn|late|drop)\b/i.test(nText)
          ? 'warning'
          : 'info',
    });
  }

  // 4. Durable business / owner preference / policy facts:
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
      const topic = inferTopicFromText(fText);
      facts.push({
        slot: deriveSlotSlug(topic, fText),
        text: fText,
        topic,
      });
    }
  }

  return {
    facts,
    guests,
    suppliers: [],
    notes,
    reminders,
  };
}

async function extractMemoriesWithAiSdkModel(
  model: LanguageModel,
  params: {
    readonly source: 'chat' | 'voice';
    readonly userText: string;
    readonly assistantText: string;
    readonly ownerName: string;
    readonly businessName: string;
  },
): Promise<ExtractedMemoryBatch> {
  const { output } = await generateText({
    model,
    output: Output.object({
      schema: extractedMemoryBatchSchema,
    }),
    temperature: 0,
    instructions: [
      'You are Maya Memory Manager for a restaurant Voice POS & Shift Co-Pilot backed by an embedded Relate by Neo4j graph (./data/memory.rl).',
      'Inspect the latest user-agent turn and extract ONLY durable, high-value restaurant memories worth remembering across shifts:',
      '1. facts: owner preferences, business policies/rules, target margins/pars, supplier changes (use stable lowercase slot keys like "supplier/primary-protein" or "owner/closing-report-style" so updates create [:SUPERSEDES] chains).',
      '2. guests: named regulars/VIPs with allergies, seating/drink preferences, or service-recovery notes.',
      '3. suppliers: named vendors with category, delivery schedule, or notes.',
      '4. notes: shift handoff warnings, equipment issues, or delivery shortages.',
      '5. reminders: explicit follow-up tasks with due times.',
      'DO NOT extract ephemeral POS cart actions, routine sales/chart questions, or greetings — return empty arrays when nothing durable was stated.',
    ].join('\n'),
    prompt: [
      `Channel: ${params.source}`,
      `Business: ${params.businessName !== '' ? params.businessName : 'Maya Restaurant'} | Owner: ${params.ownerName !== '' ? params.ownerName : 'Owner'}`,
      `User said: ${params.userText}`,
      `Maya replied: ${params.assistantText}`,
    ].join('\n'),
  });

  return output;
}

/**
 * Runs post-turn memory extraction for BOTH Chatbot turns and Live Voice turns,
 * persisting any newly discovered owner preferences, business facts, guest allergies,
 * supplier updates, shift notes, or reminders into `./data/memory.rl`.
 */
export async function ingestConversationTurnMemory(params: {
  readonly relateMemory: RelateMemoryClient;
  readonly config?: ResolvedAiConfig;
  readonly modelOverride?: LanguageModel;
  readonly source: 'chat' | 'voice';
  readonly userText: string;
  readonly assistantText: string;
  readonly ownerName?: string;
  readonly businessName?: string;
  readonly hadExplicitMemoryToolCall?: boolean;
}): Promise<MemoryCommandResult> {
  const { relateMemory, source, userText, assistantText } = params;

  if (params.hadExplicitMemoryToolCall === true || !containsMemorableSignal(userText)) {
    return {
      ok: true,
      summary: 'No additional background memory extraction needed for this turn.',
      briefing: relateMemory.getBriefing(),
      matchedFacts: [],
      matchedNotes: [],
      matchedReminders: [],
      matchedGuests: [],
      matchedSuppliers: [],
    };
  }

  const currentBriefing = relateMemory.getBriefing();
  const trimmedOwner = params.ownerName?.trim() ?? '';
  const ownerName =
    trimmedOwner !== ''
      ? trimmedOwner
      : currentBriefing.ownerName !== null && currentBriefing.ownerName !== ''
        ? currentBriefing.ownerName
        : 'Owner';
  const trimmedBusiness = params.businessName?.trim() ?? '';
  const businessName =
    trimmedBusiness !== ''
      ? trimmedBusiness
      : currentBriefing.businessName !== null && currentBriefing.businessName !== ''
        ? currentBriefing.businessName
        : 'Maya Restaurant';

  let extracted: ExtractedMemoryBatch;
  let usedAiSdkModel = false;

  let activeModel: LanguageModel | null = params.modelOverride ?? null;
  if (activeModel === null && params.config !== undefined) {
    const resolved = await resolveLanguageModel(params.config);
    if (resolved.kind === 'ai_sdk') {
      activeModel = resolved.model;
    }
  }

  if (activeModel !== null) {
    try {
      extracted = await extractMemoriesWithAiSdkModel(activeModel, {
        source,
        userText,
        assistantText,
        ownerName,
        businessName,
      });
      usedAiSdkModel = true;
    } catch (err: unknown) {
      logger.warn('AI SDK structured memory extraction failed; using deterministic extractor', {
        source,
        ...describeCoreError(err),
      });
      extracted = extractDeterministicMemories(userText);
    }
  } else {
    extracted = extractDeterministicMemories(userText);
  }

  const matchedFacts: MemoryFact[] = [];
  const matchedGuests: MemoryGuest[] = [];
  const matchedSuppliers: MemorySupplier[] = [];
  const matchedNotes: MemoryNote[] = [];
  const matchedReminders: MemoryReminder[] = [];

  for (const fact of extracted.facts) {
    const duplicate = currentBriefing.facts.some(
      (existing) =>
        existing.slot === fact.slot &&
        existing.text.trim().toLowerCase() === fact.text.trim().toLowerCase(),
    );
    if (!duplicate) {
      const res = await relateMemory.executeCommand({
        kind: 'remember_fact',
        slot: fact.slot,
        text: fact.text,
        topic: fact.topic,
        loggedBy: ownerName,
        episodeKind: source === 'voice' ? 'voice_turn' : 'chat_turn',
        evidenceText: userText,
      });
      matchedFacts.push(...res.matchedFacts);
    }
  }

  for (const guest of extracted.guests) {
    const res = await relateMemory.executeCommand({
      kind: 'upsert_guest',
      name: guest.name,
      ...(guest.allergies !== undefined && guest.allergies !== ''
        ? { allergies: guest.allergies }
        : {}),
      ...(guest.preferences !== undefined && guest.preferences !== ''
        ? { preferences: guest.preferences }
        : {}),
      ...(guest.vipTier !== undefined ? { vipTier: guest.vipTier } : {}),
      ...(guest.recoveryContext !== undefined && guest.recoveryContext !== ''
        ? { recoveryContext: guest.recoveryContext }
        : {}),
    });
    matchedGuests.push(...res.matchedGuests);
  }

  for (const supplier of extracted.suppliers) {
    const res = await relateMemory.executeCommand({
      kind: 'upsert_supplier',
      name: supplier.name,
      category: supplier.category,
      ...(supplier.contact !== undefined ? { contact: supplier.contact } : {}),
      ...(supplier.schedule !== undefined ? { schedule: supplier.schedule } : {}),
      ...(supplier.notes !== undefined ? { notes: supplier.notes } : {}),
    });
    matchedSuppliers.push(...res.matchedSuppliers);
  }

  for (const note of extracted.notes) {
    const duplicate = currentBriefing.recentNotes.some(
      (existing) => existing.text.trim().toLowerCase() === note.text.trim().toLowerCase(),
    );
    if (!duplicate) {
      const res = await relateMemory.executeCommand({
        kind: 'log_note',
        text: note.text,
        topic: note.topic,
        severity: note.severity,
        shiftLabel: source === 'voice' ? 'Live Voice' : 'Maya Chat',
        loggedBy: ownerName,
      });
      matchedNotes.push(...res.matchedNotes);
    }
  }

  for (const reminder of extracted.reminders) {
    const duplicate = currentBriefing.openReminders.some(
      (existing) => existing.text.trim().toLowerCase() === reminder.text.trim().toLowerCase(),
    );
    if (!duplicate) {
      const res = await relateMemory.executeCommand({
        kind: 'create_reminder',
        text: reminder.text,
        topic: reminder.topic,
        ...(reminder.dueText !== undefined && reminder.dueText !== ''
          ? { dueText: reminder.dueText }
          : {}),
        ...(reminder.priority !== undefined ? { priority: reminder.priority } : {}),
        assignedTo: ownerName,
        loggedBy: ownerName,
      });
      matchedReminders.push(...res.matchedReminders);
    }
  }

  const totalPersisted =
    matchedFacts.length +
    matchedGuests.length +
    matchedSuppliers.length +
    matchedNotes.length +
    matchedReminders.length;

  return {
    ok: true,
    summary:
      totalPersisted > 0
        ? `Persisted ${String(totalPersisted)} ${source} memory item(s) into Relate (./data/memory.rl) via ${usedAiSdkModel ? 'AI SDK Output.object' : 'deterministic extractor'}.`
        : 'Checked turn for durable business/owner/guest facts; graph already up to date.',
    briefing: relateMemory.getBriefing(),
    matchedFacts,
    matchedNotes,
    matchedReminders,
    matchedGuests,
    matchedSuppliers,
  };
}
