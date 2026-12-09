import { z } from 'zod';

export const MEMORY_TOPICS = [
  'BusinessProfile',
  'OwnerPreferences',
  'Suppliers',
  'Kitchen',
  'FrontOfHouse',
  'Inventory',
  'VIP',
  'Compliance',
] as const;

export type MemoryTopic = (typeof MEMORY_TOPICS)[number];

export const memoryTopicSchema = z.enum(MEMORY_TOPICS);

export const memoryFactSchema = z.object({
  id: z.string(),
  slot: z.string(),
  text: z.string(),
  topic: memoryTopicSchema,
  loggedBy: z.string(),
  recordedAt: z.string(),
  validFrom: z.string().optional(),
  validTo: z.string().nullable().optional(),
  supersededText: z.string().nullable(),
  supersedesHistory: z.array(z.string()).optional(),
  aboutEntities: z.array(z.string()).optional(),
  episodeKind: z.string().nullable().optional(),
  evidenceText: z.string().nullable().optional(),
});

export type MemoryFact = z.infer<typeof memoryFactSchema>;

export const memoryNoteSchema = z.object({
  id: z.string(),
  text: z.string(),
  topic: memoryTopicSchema,
  severity: z.enum(['info', 'warning', 'urgent']),
  shiftLabel: z.string(),
  loggedBy: z.string(),
  mentions: z.array(z.string()),
  createdAt: z.string(),
});

export type MemoryNote = z.infer<typeof memoryNoteSchema>;

export const memoryReminderSchema = z.object({
  id: z.string(),
  text: z.string(),
  topic: memoryTopicSchema,
  status: z.enum(['open', 'completed']),
  dueText: z.string(),
  dueAtIso: z.string().nullable().optional(),
  spokenAtIso: z.string().nullable().optional(),
  priority: z.enum(['high', 'medium', 'low']),
  assignedTo: z.string(),
  triggeredByNote: z.string().nullable(),
  createdAt: z.string(),
});

export type MemoryReminder = z.infer<typeof memoryReminderSchema>;

export const memoryGuestSchema = z.object({
  key: z.string(),
  name: z.string(),
  allergies: z.string(),
  preferences: z.string(),
  vipTier: z.enum(['regular', 'vip', 'owner_circle']),
  recoveryContext: z.string(),
  updatedAt: z.string(),
});

export type MemoryGuest = z.infer<typeof memoryGuestSchema>;

export const memorySupplierSchema = z.object({
  key: z.string(),
  name: z.string(),
  category: z.string(),
  contact: z.string(),
  schedule: z.string(),
  notes: z.string(),
});

export type MemorySupplier = z.infer<typeof memorySupplierSchema>;

export const memoryGraphStatsSchema = z.object({
  storePath: z.string(),
  mode: z.literal('single_file'),
  nodeCount: z.number().int().min(0),
  relationshipCount: z.number().int().min(0),
  activeFactCount: z.number().int().min(0),
  openReminderCount: z.number().int().min(0),
  guestCount: z.number().int().min(0),
  noteCount: z.number().int().min(0),
  episodeCount: z.number().int().min(0).optional(),
  toolCallAuditCount: z.number().int().min(0).optional(),
});

export type MemoryGraphStats = z.infer<typeof memoryGraphStatsSchema>;

export const memoryBriefingSchema = z.object({
  businessName: z.string().nullable(),
  ownerName: z.string().nullable(),
  revenueRange: z.string().nullable(),
  teamSize: z.string().nullable(),
  stats: memoryGraphStatsSchema,
  facts: z.array(memoryFactSchema),
  openReminders: z.array(memoryReminderSchema),
  recentNotes: z.array(memoryNoteSchema),
  guests: z.array(memoryGuestSchema),
  suppliers: z.array(memorySupplierSchema),
});

export type MemoryBriefing = z.infer<typeof memoryBriefingSchema>;

export const memoryCommandSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('get_briefing'),
  }),
  z.object({
    kind: z.literal('sync_owner_business'),
    businessName: z.string().trim().min(1).max(160),
    ownerName: z.string().trim().min(1).max(160),
    revenueRange: z.string().trim().max(120).optional(),
    teamSize: z.string().trim().max(120).optional(),
  }),
  z.object({
    kind: z.literal('remember_fact'),
    slot: z.string().trim().min(1).max(120),
    text: z.string().trim().min(1).max(1_000),
    topic: memoryTopicSchema,
    loggedBy: z.string().trim().max(120).optional(),
    validFromIso: z.string().trim().max(64).optional(),
    episodeKind: z.enum(['chat_turn', 'voice_turn', 'tool_call', 'seed']).optional(),
    evidenceText: z.string().trim().max(1_200).optional(),
  }),
  z.object({
    kind: z.literal('log_note'),
    text: z.string().trim().min(1).max(1_200),
    topic: memoryTopicSchema,
    severity: z.enum(['info', 'warning', 'urgent']).optional(),
    shiftLabel: z.string().trim().max(120).optional(),
    loggedBy: z.string().trim().max(120).optional(),
    supplierName: z.string().trim().max(160).optional(),
    guestName: z.string().trim().max(160).optional(),
    followUpReminderText: z.string().trim().max(400).optional(),
    followUpDueText: z.string().trim().max(120).optional(),
  }),
  z.object({
    kind: z.literal('create_reminder'),
    text: z.string().trim().min(1).max(500),
    topic: memoryTopicSchema,
    dueText: z.string().trim().max(120).optional(),
    priority: z.enum(['high', 'medium', 'low']).optional(),
    assignedTo: z.string().trim().max(120).optional(),
    loggedBy: z.string().trim().max(120).optional(),
  }),
  z.object({
    kind: z.literal('complete_reminder'),
    query: z.string().trim().min(1).max(300),
  }),
  z.object({
    kind: z.literal('upsert_guest'),
    name: z.string().trim().min(1).max(160),
    allergies: z.string().trim().max(500).optional(),
    preferences: z.string().trim().max(500).optional(),
    vipTier: z.enum(['regular', 'vip', 'owner_circle']).optional(),
    recoveryContext: z.string().trim().max(500).optional(),
  }),
  z.object({
    kind: z.literal('upsert_supplier'),
    name: z.string().trim().min(1).max(160),
    category: z.string().trim().min(1).max(120),
    contact: z.string().trim().max(200).optional(),
    schedule: z.string().trim().max(300).optional(),
    notes: z.string().trim().max(500).optional(),
  }),
  z.object({
    kind: z.literal('search_memory'),
    query: z.string().trim().min(1).max(400),
    limit: z.number().int().min(1).max(25).optional(),
  }),
  z.object({
    kind: z.literal('query_slot_as_of'),
    slot: z.string().trim().min(1).max(120),
    asOfIso: z.string().trim().min(1).max(64),
  }),
  z.object({
    kind: z.literal('ingest_turn'),
    source: z.enum(['chat', 'voice']),
    userText: z.string().trim().min(1).max(4_000),
    assistantText: z.string().trim().max(8_000),
    ownerName: z.string().trim().max(160).optional(),
    businessName: z.string().trim().max(160).optional(),
    hadExplicitMemoryToolCall: z.boolean().optional(),
  }),
]);

export type MemoryCommand = z.infer<typeof memoryCommandSchema>;

export const memoryCommandResultSchema = z.object({
  ok: z.boolean(),
  summary: z.string(),
  briefing: memoryBriefingSchema,
  matchedFacts: z.array(memoryFactSchema),
  matchedNotes: z.array(memoryNoteSchema),
  matchedReminders: z.array(memoryReminderSchema),
  matchedGuests: z.array(memoryGuestSchema),
  matchedSuppliers: z.array(memorySupplierSchema),
});

export type MemoryCommandResult = z.infer<typeof memoryCommandResultSchema>;

export const proactiveReminderEventSchema = z.object({
  reminder: memoryReminderSchema,
  spokenPrompt: z.string(),
});

export type ProactiveReminderEvent = z.infer<typeof proactiveReminderEventSchema>;
