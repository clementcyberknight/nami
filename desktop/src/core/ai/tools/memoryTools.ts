import { tool } from 'ai';
import { z } from 'zod';
import { memoryTopicSchema, type MemoryCommand } from '@pos/shared/memory';
import { badge, type CoreToolContext } from './shared';

export function createMemoryTools(ctx: CoreToolContext) {
  const { snap, hooks, relateMemory, nextId } = ctx;

  return {
    rememberBusinessFact: tool({
      description:
        'Persist a critical fact about the business, owner preferences, supplier schedules, policies, or kitchen SOPs into the embedded Relate by Neo4j knowledge graph (./data/memory.rl). Automatically supersedes any older open fact in the same slot with [:SUPERSEDES] provenance.',
      inputSchema: z.object({
        slot: z
          .string()
          .min(1)
          .describe(
            'Semantic slot key, e.g. "owner/report-style", "supplier/primary-protein", "policy/refund-limit", "kitchen/prep-par".',
          ),
        text: z.string().min(1).describe('Complete factual statement to remember across shifts.'),
        topic: memoryTopicSchema.optional(),
      }),
      execute: async ({ slot, text, topic = 'BusinessProfile' }) => {
        const callId = nextId('rememberBusinessFact');

        if (relateMemory === undefined) {
          return { ok: false as const, message: 'Relate memory graph is unavailable.' };
        }

        const res = await relateMemory.executeCommand({
          kind: 'remember_fact',
          slot,
          text,
          topic,
          loggedBy: snap.ownerName,
        });

        const superseded = res.matchedFacts[0]?.supersededText ?? null;

        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'rememberBusinessFact',
            label: `Saved fact to Relate graph (${slot})`,
            state: 'result',
            summary:
              superseded !== null
                ? `Superseded prior fact in slot "${slot}" (${String(res.briefing.stats.nodeCount)} nodes · ${String(res.briefing.stats.relationshipCount)} rels)`
                : `Stored under ${topic} (${String(res.briefing.stats.nodeCount)} nodes · ${String(res.briefing.stats.relationshipCount)} rels)`,
            details:
              superseded !== null
                ? [`New: ${text}`, `Superseded [:SUPERSEDES]: ${superseded}`]
                : [`Fact: ${text}`],
          },
          badge(`Relate · Saved ${topic}`, 'lime'),
        );

        return {
          ok: true as const,
          slot,
          text,
          topic,
          supersededText: superseded,
          graphNodes: res.briefing.stats.nodeCount,
          graphRelationships: res.briefing.stats.relationshipCount,
        };
      },
    }),

    recallConnectedMemory: tool({
      description:
        'Query the embedded Relate by Neo4j knowledge graph (./data/memory.rl) across connected :Fact, :Note, :Reminder, :Guest, :Supplier, and :Topic nodes using full-text search and multi-hop Cypher traversal, or omit query to load the full connected shift briefing.',
      inputSchema: z.object({
        query: z
          .string()
          .optional()
          .describe(
            'Optional guest name, supplier, topic, or keyword (e.g. "Sarah Jenkins", "Oatside", "allergy", "supplier"). Omit for full shift & business briefing.',
          ),
      }),
      execute: async ({ query }) => {
        const callId = nextId('recallConnectedMemory');

        if (relateMemory === undefined) {
          return { ok: false as const, message: 'Relate memory graph is unavailable.' };
        }

        const cleanQuery = query?.trim() ?? '';

        const res =
          cleanQuery !== ''
            ? await relateMemory.executeCommand({ kind: 'search_memory', query: cleanQuery })
            : await relateMemory.executeCommand({ kind: 'get_briefing' });

        const details: string[] = [];

        for (const f of (cleanQuery !== '' ? res.matchedFacts : res.briefing.facts).slice(0, 3)) {
          details.push(`[Fact · ${f.slot}] ${f.text}`);
        }

        for (const g of (cleanQuery !== '' ? res.matchedGuests : res.briefing.guests).slice(0, 2)) {
          details.push(`[Guest · ${g.name}] Allergies: ${g.allergies} | Prefs: ${g.preferences}`);
        }

        for (const r of (
          cleanQuery !== '' ? res.matchedReminders : res.briefing.openReminders
        ).slice(0, 2)) {
          details.push(`[Reminder · ${r.dueText}] ${r.text}`);
        }

        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'recallConnectedMemory',
            label:
              cleanQuery !== ''
                ? `Traversed Relate graph for "${cleanQuery}"`
                : 'Loaded connected Relate shift & business briefing',
            state: 'result',
            summary: `${String(res.briefing.stats.nodeCount)} nodes · ${String(res.briefing.stats.relationshipCount)} relationships in ./data/memory.rl`,
            details,
          },
          badge(cleanQuery !== '' ? `Relate · "${cleanQuery}"` : 'Relate · Briefing', 'blue'),
        );

        return {
          ok: true as const,
          summary: res.summary,
          stats: res.briefing.stats,
          facts: cleanQuery !== '' ? res.matchedFacts : res.briefing.facts,
          openReminders: cleanQuery !== '' ? res.matchedReminders : res.briefing.openReminders,
          notes: cleanQuery !== '' ? res.matchedNotes : res.briefing.recentNotes,
          guests: cleanQuery !== '' ? res.matchedGuests : res.briefing.guests,
          suppliers: cleanQuery !== '' ? res.matchedSuppliers : res.briefing.suppliers,
        };
      },
    }),

    logShiftNote: tool({
      description:
        'Log a shift handoff note, vendor delivery issue, or equipment warning in Relate (./data/memory.rl), connecting (:Staff)-[:LOGGED]->(:Note)-[:ABOUT]->(:Topic), optional [:MENTIONS] to :Supplier/:Guest, and optional [:TRIGGERS] follow-up :Reminder.',
      inputSchema: z.object({
        text: z.string().min(1),
        topic: memoryTopicSchema.optional(),
        severity: z.enum(['info', 'warning', 'urgent']).optional(),
        supplierName: z.string().optional(),
        guestName: z.string().optional(),
        followUpReminderText: z.string().optional(),
        followUpDueText: z.string().optional(),
      }),
      execute: async ({
        text,
        topic = 'FrontOfHouse',
        severity = 'info',
        supplierName,
        guestName,
        followUpReminderText,
        followUpDueText,
      }) => {
        const callId = nextId('logShiftNote');

        if (relateMemory === undefined) {
          return { ok: false as const, message: 'Relate memory graph is unavailable.' };
        }

        const logNoteCommand: Extract<MemoryCommand, { kind: 'log_note' }> = {
          kind: 'log_note',
          text,
          topic,
          severity,
          loggedBy: snap.ownerName,
        };

        if (supplierName !== undefined) logNoteCommand.supplierName = supplierName;

        if (guestName !== undefined) logNoteCommand.guestName = guestName;

        if (followUpReminderText !== undefined) {
          logNoteCommand.followUpReminderText = followUpReminderText;
        }

        if (followUpDueText !== undefined) logNoteCommand.followUpDueText = followUpDueText;

        const res = await relateMemory.executeCommand(logNoteCommand);

        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'logShiftNote',
            label: `Logged shift note in Relate (${topic})`,
            state: 'result',
            summary: res.summary,
          },
          badge(`Relate Note · ${topic}`, 'lime'),
        );

        return { ok: true as const, summary: res.summary, note: res.matchedNotes[0] };
      },
    }),

    manageMemoryReminders: tool({
      description:
        'Create a connected shift :Reminder or mark an open :Reminder completed in Relate (./data/memory.rl).',
      inputSchema: z.object({
        action: z.enum(['create', 'complete']),
        textOrQuery: z.string().min(1),
        topic: memoryTopicSchema.optional(),
        dueText: z.string().optional(),
        priority: z.enum(['high', 'medium', 'low']).optional(),
      }),
      execute: async ({
        action,
        textOrQuery,
        topic = 'FrontOfHouse',
        dueText,
        priority = 'medium',
      }) => {
        const callId = nextId('manageMemoryReminders');

        if (relateMemory === undefined) {
          return { ok: false as const, message: 'Relate memory graph is unavailable.' };
        }

        let reminderCommand: MemoryCommand;

        if (action === 'create') {
          const createCommand: Extract<MemoryCommand, { kind: 'create_reminder' }> = {
            kind: 'create_reminder',
            text: textOrQuery,
            topic,
            priority,
            assignedTo: snap.ownerName,
            loggedBy: snap.ownerName,
          };

          if (dueText !== undefined) createCommand.dueText = dueText;
          reminderCommand = createCommand;
        } else {
          reminderCommand = { kind: 'complete_reminder', query: textOrQuery };
        }

        const res = await relateMemory.executeCommand(reminderCommand);

        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'manageMemoryReminders',
            label:
              action === 'create'
                ? `Created Relate reminder (${dueText ?? 'Next shift'})`
                : `Completed Relate reminder matching "${textOrQuery}"`,
            state: 'result',
            summary: res.summary,
          },
          badge(
            action === 'create' ? 'Relate · Reminder Added' : 'Relate · Reminder Done',
            res.ok ? 'lime' : 'amber',
          ),
        );

        return { ok: res.ok, summary: res.summary, openReminders: res.briefing.openReminders };
      },
    }),

    upsertGuestMemory: tool({
      description:
        'Save or update a regular or VIP guest profile (:Guest) in Relate (./data/memory.rl), capturing allergies, seating/drink preferences, VIP tier, and service recovery context across shifts.',
      inputSchema: z.object({
        name: z.string().min(1),
        allergies: z.string().optional(),
        preferences: z.string().optional(),
        vipTier: z.enum(['regular', 'vip', 'owner_circle']).optional(),
        recoveryContext: z.string().optional(),
      }),
      execute: async ({ name, allergies, preferences, vipTier, recoveryContext }) => {
        const callId = nextId('upsertGuestMemory');

        if (relateMemory === undefined) {
          return { ok: false as const, message: 'Relate memory graph is unavailable.' };
        }

        const guestCommand: Extract<MemoryCommand, { kind: 'upsert_guest' }> = {
          kind: 'upsert_guest',
          name,
        };

        if (allergies !== undefined) guestCommand.allergies = allergies;

        if (preferences !== undefined) guestCommand.preferences = preferences;

        if (vipTier !== undefined) guestCommand.vipTier = vipTier;

        if (recoveryContext !== undefined) guestCommand.recoveryContext = recoveryContext;

        const res = await relateMemory.executeCommand(guestCommand);

        hooks.onStep(
          {
            toolCallId: callId,
            toolName: 'upsertGuestMemory',
            label: `Updated Guest node "${name}" in Relate`,
            state: 'result',
            summary: res.summary,
          },
          badge(`Relate Guest · ${name}`, 'lime'),
        );

        return { ok: true as const, summary: res.summary, guest: res.matchedGuests[0] };
      },
    }),
  };
}
