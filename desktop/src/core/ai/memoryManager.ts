import { Output, generateText, type LanguageModel } from 'ai';
import type {
  MemoryBriefing,
  MemoryCommand,
  MemoryCommandResult,
  MemoryFact,
  MemoryGuest,
  MemoryNote,
  MemoryReminder,
  MemorySupplier,
} from '@pos/shared/memory';
import { createCoreLogger, describeCoreError } from '../logger';
import type { RelateMemoryClient } from '../memory/relateClient';
import {
  compactConversationMessages,
  compactStepMessagesIfNeeded,
  estimateMessagesTokens,
} from './conversationCompactor';
import {
  containsMemorableSignal,
  extractedMemoryBatchSchema,
  type ExtractedMemoryBatch,
} from './memoryHeuristics';
import { resolveLanguageModel, type ResolvedAiConfig } from './modelFactory';

export {
  compactConversationMessages,
  compactStepMessagesIfNeeded,
  containsMemorableSignal,
  estimateMessagesTokens,
};

const logger = createCoreLogger('memory-manager');

export interface IngestConversationTurnParams {
  relateMemory: RelateMemoryClient;
  config?: ResolvedAiConfig;
  modelOverride?: LanguageModel;
  source: 'chat' | 'voice';
  userText: string;
  assistantText: string;
  ownerName?: string;
  businessName?: string;
  hadExplicitMemoryToolCall?: boolean;
}

type UpsertGuestCommand = Extract<MemoryCommand, { kind: 'upsert_guest' }>;

type UpsertSupplierCommand = Extract<MemoryCommand, { kind: 'upsert_supplier' }>;

type CreateReminderCommand = Extract<MemoryCommand, { kind: 'create_reminder' }>;

interface ExtractionPromptContext {
  readonly source: 'chat' | 'voice';
  readonly userText: string;
  readonly assistantText: string;
  readonly ownerName: string;
  readonly businessName: string;
}

interface PersistedMemoryMatches {
  readonly matchedFacts: MemoryFact[];
  readonly matchedGuests: MemoryGuest[];
  readonly matchedSuppliers: MemorySupplier[];
  readonly matchedNotes: MemoryNote[];
  readonly matchedReminders: MemoryReminder[];
}

async function extractMemoriesWithAiSdkModel(
  model: LanguageModel,
  params: ExtractionPromptContext,
): Promise<ExtractedMemoryBatch> {
  const { output } = await generateText({
    model,
    output: Output.object({ schema: extractedMemoryBatchSchema }),
    temperature: 0,
    instructions: [
      'You are Nami Memory Manager for a retail & mini-market Voice POS & Shift Co-Pilot backed by an embedded Relate by Neo4j graph (./data/memory.rl).',
      'Inspect the latest user-agent turn and extract ONLY durable, high-value retail store memories worth remembering across shifts as a valid JSON object:',
      '1. facts: owner preferences, business policies/rules, target margins/pars, supplier changes (use stable lowercase slot keys like "supplier/primary-protein" or "owner/closing-report-style" so updates create [:SUPERSEDES] chains).',
      '2. guests: named regulars/VIPs with allergies, seating/drink preferences, or service-recovery notes.',
      '3. suppliers: named vendors with category, delivery schedule, or notes.',
      '4. notes: shift handoff warnings, equipment issues, or delivery shortages.',
      '5. reminders: explicit follow-up tasks with due times.',
      'DO NOT extract ephemeral POS cart actions, routine sales/chart questions, or greetings — return empty arrays when nothing durable was stated.',
      'Respond ONLY with valid JSON matching { "facts": [{ "slot": string, "text": string, "topic": MemoryTopic }], "guests": [{ "name": string, "allergies"?: string, "preferences"?: string, "vipTier"?: "regular" | "vip" | "owner_circle", "recoveryContext"?: string }], "suppliers": [{ "name": string, "category": string, "contact"?: string, "schedule"?: string, "notes"?: string }], "notes": [{ "text": string, "topic": MemoryTopic, "severity": "info" | "warning" | "urgent" }], "reminders": [{ "text": string, "topic": MemoryTopic, "dueText"?: string, "priority"?: "high" | "medium" | "low" }] }, where MemoryTopic is one of "BusinessProfile" | "OwnerPreferences" | "Suppliers" | "Kitchen" | "FrontOfHouse" | "Inventory" | "VIP" | "Compliance".',
    ].join('\n'),
    prompt: [
      'Extract durable memories as JSON for this turn:',
      `Channel: ${params.source}`,
      `Business: ${params.businessName !== '' ? params.businessName : 'Nami Market'} | Owner: ${params.ownerName !== '' ? params.ownerName : 'Owner'}`,
      `User said: ${params.userText}`,
      `Nami replied: ${params.assistantText}`,
    ].join('\n'),
  });

  return output;
}

function resolveNameWithFallback(
  explicit: string | undefined,
  briefingValue: string | null,
  fallback: string,
): string {
  const trimmed = explicit?.trim() ?? '';

  if (trimmed !== '') return trimmed;

  if (briefingValue !== null && briefingValue !== '') return briefingValue;

  return fallback;
}

async function persistExtractedMemories(
  relateMemory: RelateMemoryClient,
  currentBriefing: MemoryBriefing,
  extracted: ExtractedMemoryBatch,
  context: {
    readonly source: 'chat' | 'voice';
    readonly userText: string;
    readonly ownerName: string;
  },
): Promise<PersistedMemoryMatches> {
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
        loggedBy: context.ownerName,
        episodeKind: context.source === 'voice' ? 'voice_turn' : 'chat_turn',
        evidenceText: context.userText,
      });

      matchedFacts.push(...res.matchedFacts);
    }
  }

  for (const guest of extracted.guests) {
    const guestCommand: UpsertGuestCommand = { kind: 'upsert_guest', name: guest.name };

    if (guest.allergies !== undefined && guest.allergies !== '') guestCommand.allergies = guest.allergies;

    if (guest.preferences !== undefined && guest.preferences !== '') {
      guestCommand.preferences = guest.preferences;
    }

    if (guest.vipTier !== undefined) guestCommand.vipTier = guest.vipTier;

    if (guest.recoveryContext !== undefined && guest.recoveryContext !== '') {
      guestCommand.recoveryContext = guest.recoveryContext;
    }

    const res = await relateMemory.executeCommand(guestCommand);
    matchedGuests.push(...res.matchedGuests);
  }

  for (const supplier of extracted.suppliers) {
    const supplierCommand: UpsertSupplierCommand = {
      kind: 'upsert_supplier',
      name: supplier.name,
      category: supplier.category,
    };

    if (supplier.contact !== undefined) supplierCommand.contact = supplier.contact;

    if (supplier.schedule !== undefined) supplierCommand.schedule = supplier.schedule;

    if (supplier.notes !== undefined) supplierCommand.notes = supplier.notes;
    const res = await relateMemory.executeCommand(supplierCommand);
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
        shiftLabel: context.source === 'voice' ? 'Live Voice' : 'Nami Chat',
        loggedBy: context.ownerName,
      });

      matchedNotes.push(...res.matchedNotes);
    }
  }

  for (const reminder of extracted.reminders) {
    const duplicate = currentBriefing.openReminders.some(
      (existing) => existing.text.trim().toLowerCase() === reminder.text.trim().toLowerCase(),
    );

    if (!duplicate) {
      const reminderCommand: CreateReminderCommand = {
        kind: 'create_reminder',
        text: reminder.text,
        topic: reminder.topic,
        assignedTo: context.ownerName,
        loggedBy: context.ownerName,
      };

      if (reminder.dueText !== undefined && reminder.dueText !== '') {
        reminderCommand.dueText = reminder.dueText;
      }

      if (reminder.priority !== undefined) reminderCommand.priority = reminder.priority;
      const res = await relateMemory.executeCommand(reminderCommand);
      matchedReminders.push(...res.matchedReminders);
    }
  }

  return { matchedFacts, matchedGuests, matchedSuppliers, matchedNotes, matchedReminders };
}

/**
 * Runs post-turn memory extraction for BOTH Chatbot turns and Live Voice turns,
 * persisting any newly discovered owner preferences, business facts, guest allergies,
 * supplier updates, shift notes, or reminders into `./data/memory.rl`.
 */
export async function ingestConversationTurnMemory(
  params: IngestConversationTurnParams,
): Promise<MemoryCommandResult> {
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
  const ownerName = resolveNameWithFallback(params.ownerName, currentBriefing.ownerName, 'Owner');

  const businessName = resolveNameWithFallback(
    params.businessName,
    currentBriefing.businessName,
    'Nami Market',
  );

  let activeModel: LanguageModel | null = params.modelOverride ?? null;

  if (activeModel === null && params.config !== undefined) {
    const resolved = resolveLanguageModel(params.config);

    if (resolved.kind === 'ai_sdk') activeModel = resolved.model;
  }

  if (activeModel === null) {
    return relateMemory.executeCommand({ kind: 'get_briefing' });
  }

  let extracted: ExtractedMemoryBatch;

  try {
    extracted = await extractMemoriesWithAiSdkModel(activeModel, {
      source,
      userText,
      assistantText,
      ownerName,
      businessName,
    });
  } catch (err: unknown) {
    logger.warn('AI SDK structured memory extraction failed', {
      source,
      ...describeCoreError(err),
    });

    return relateMemory.executeCommand({ kind: 'get_briefing' });
  }

  const matches = await persistExtractedMemories(relateMemory, currentBriefing, extracted, {
    source,
    userText,
    ownerName,
  });

  const totalPersisted =
    matches.matchedFacts.length +
    matches.matchedGuests.length +
    matches.matchedSuppliers.length +
    matches.matchedNotes.length +
    matches.matchedReminders.length;

  return {
    ok: true,
    summary:
      totalPersisted > 0
        ? `Persisted ${String(totalPersisted)} ${source} memory item(s) into Relate (./data/memory.rl) via AI SDK Output.object.`
        : 'Checked turn for durable business/owner/guest facts; graph already up to date.',
    briefing: relateMemory.getBriefing(),
    ...matches,
  };
}
