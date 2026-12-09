import { MEMORY_TOPICS, type MemoryCommand, type MemoryCommandResult, type MemoryTopic } from '@pos/shared/memory';
import type { Result } from '@pos/shared/result';
import type { ZoomToolDefinition } from '@pos/shared/voiceAgent';
import {
  makeBadge,
  parseJsonObject,
  readString,
  type AgentToolExecutionResult,
} from './toolTypes';

export const VOICE_MEMORY_TOOL_NAMES = [
  'memory_get_briefing',
  'memory_remember_fact',
  'memory_search_graph',
  'memory_log_shift_note',
  'memory_manage_reminder',
  'memory_upsert_guest',
] as const;

export type VoiceMemoryToolName = (typeof VOICE_MEMORY_TOOL_NAMES)[number];

const VOICE_MEMORY_WRITE_TOOLS: readonly VoiceMemoryToolName[] = [
  'memory_remember_fact',
  'memory_log_shift_note',
  'memory_manage_reminder',
  'memory_upsert_guest',
];

export function isVoiceMemoryToolName(name: string): name is VoiceMemoryToolName {
  return VOICE_MEMORY_TOOL_NAMES.some((candidate) => candidate === name);
}

export function isVoiceMemoryWriteToolName(name: string): boolean {
  return VOICE_MEMORY_WRITE_TOOLS.some((candidate) => candidate === name);
}

function toMemoryTopic(raw: string | undefined): MemoryTopic {
  if (raw === undefined) return 'BusinessProfile';
  const match = MEMORY_TOPICS.find((topic) => topic.toLowerCase() === raw.toLowerCase());

  return match ?? 'BusinessProfile';
}

export const VOICE_MEMORY_TOOLS: readonly ZoomToolDefinition[] = [
  {
    type: 'function',
    name: 'memory_get_briefing',
    description:
      'Load the connected shift and business memory briefing from Maya’s embedded Relate by Neo4j graph (./data/memory.rl), including remembered owner/business facts, open shift reminders, recent notes, suppliers, and VIP/allergy guest profiles.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'memory_remember_fact',
    description:
      'Save or update a critical business rule, owner preference, supplier schedule, or SOP in the Relate graph (./data/memory.rl). Automatically supersedes older facts in the same slot.',
    parameters: {
      type: 'object',
      properties: {
        slot: {
          type: 'string',
          description: 'Slot key such as "owner/report-style", "supplier/primary-protein", or "policy/comp-limit".',
        },
        text: {
          type: 'string',
          description: 'Complete fact statement to persist across shifts.',
        },
        topic: {
          type: 'string',
          enum: [...MEMORY_TOPICS],
          description: 'Memory topic category.',
        },
      },
      required: ['slot', 'text'],
    },
  },
  {
    type: 'function',
    name: 'memory_search_graph',
    description:
      'Search connected nodes and relationships in Relate (./data/memory.rl) for a guest name, allergy, supplier, equipment issue, or shift topic.',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Guest name, supplier, or topic keyword to traverse in Relate.',
        },
      },
      required: ['query'],
    },
  },
  {
    type: 'function',
    name: 'memory_log_shift_note',
    description:
      'Log a shift handoff note, vendor delivery complaint, or equipment warning in Relate (./data/memory.rl), with optional linked supplier/guest and triggered follow-up reminder.',
    parameters: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'Shift note content.',
        },
        topic: {
          type: 'string',
          enum: [...MEMORY_TOPICS],
        },
        severity: {
          type: 'string',
          enum: ['info', 'warning', 'urgent'],
        },
        supplier_name: {
          type: 'string',
        },
        guest_name: {
          type: 'string',
        },
        follow_up_reminder: {
          type: 'string',
        },
        follow_up_due: {
          type: 'string',
        },
      },
      required: ['text'],
    },
  },
  {
    type: 'function',
    name: 'memory_manage_reminder',
    description:
      'Create a new shift reminder or mark an open reminder completed in Relate (./data/memory.rl).',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['create', 'complete'],
        },
        text_or_query: {
          type: 'string',
          description: 'Reminder text to create, or search text of an open reminder to complete.',
        },
        topic: {
          type: 'string',
          enum: [...MEMORY_TOPICS],
        },
        due_text: {
          type: 'string',
          description: 'Due time phrase (e.g. "Tomorrow 8:00 AM", "Tonight 10:00 PM").',
        },
        priority: {
          type: 'string',
          enum: ['high', 'medium', 'low'],
        },
      },
      required: ['action', 'text_or_query'],
    },
  },
  {
    type: 'function',
    name: 'memory_upsert_guest',
    description:
      'Save or update a regular or VIP guest profile in Relate (./data/memory.rl), including allergies, seating/drink preferences, VIP tier, and service recovery context.',
    parameters: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
        },
        allergies: {
          type: 'string',
        },
        preferences: {
          type: 'string',
        },
        vip_tier: {
          type: 'string',
          enum: ['regular', 'vip', 'owner_circle'],
        },
        recovery_context: {
          type: 'string',
        },
      },
      required: ['name'],
    },
  },
];

export async function executeVoiceMemoryTool(
  toolName: VoiceMemoryToolName,
  rawArgsJson: string,
  runMemory: (command: MemoryCommand) => Promise<Result<MemoryCommandResult>>,
): Promise<AgentToolExecutionResult> {
  const parsedArgs = parseJsonObject(rawArgsJson);

  if (!parsedArgs.ok) {
    return {
      ok: false,
      message: 'Malformed memory tool arguments JSON.',
      payload: { ok: false },
    };
  }

  const args = parsedArgs.data;

  let command: MemoryCommand;
  let badgeLabel = 'Relate Memory';

  switch (toolName) {
    case 'memory_get_briefing':
      command = { kind: 'get_briefing' };
      badgeLabel = 'Relate · Briefing';
      break;

    case 'memory_remember_fact': {
      const slot = readString(args, 'slot') ?? 'business/fact';
      const text = readString(args, 'text') ?? '';

      if (!text) {
        return { ok: false, message: 'Provide fact text to remember.', payload: { ok: false } };
      }

      const topic = toMemoryTopic(readString(args, 'topic'));
      command = { kind: 'remember_fact', slot, text, topic };
      badgeLabel = `Relate · Saved ${topic}`;
      break;
    }

    case 'memory_search_graph': {
      const query = readString(args, 'query') ?? '';

      if (!query) {
        return { ok: false, message: 'Provide a search query for Relate.', payload: { ok: false } };
      }

      command = { kind: 'search_memory', query };
      badgeLabel = `Relate · "${query}"`;
      break;
    }

    case 'memory_log_shift_note': {
      const text = readString(args, 'text') ?? '';

      if (!text) {
        return { ok: false, message: 'Provide shift note text.', payload: { ok: false } };
      }

      const topic = toMemoryTopic(readString(args, 'topic') ?? 'FrontOfHouse');
      const sevRaw = readString(args, 'severity');
      const severity = sevRaw === 'warning' || sevRaw === 'urgent' ? sevRaw : 'info';
      const supplierName = readString(args, 'supplier_name');
      const guestName = readString(args, 'guest_name');
      const followUpReminderText = readString(args, 'follow_up_reminder');
      const followUpDueText = readString(args, 'follow_up_due');

      const logNoteCommand: Extract<MemoryCommand, { kind: 'log_note' }> = {
        kind: 'log_note',
        text,
        topic,
        severity,
      };

      if (supplierName !== undefined) logNoteCommand.supplierName = supplierName;

      if (guestName !== undefined) logNoteCommand.guestName = guestName;

      if (followUpReminderText !== undefined) {
        logNoteCommand.followUpReminderText = followUpReminderText;
      }

      if (followUpDueText !== undefined) logNoteCommand.followUpDueText = followUpDueText;
      command = logNoteCommand;
      badgeLabel = `Relate Note · ${topic}`;
      break;
    }

    case 'memory_manage_reminder': {
      const actionRaw = readString(args, 'action') ?? 'create';
      const textOrQuery = readString(args, 'text_or_query') ?? '';

      if (!textOrQuery) {
        return { ok: false, message: 'Provide reminder text or query.', payload: { ok: false } };
      }

      if (actionRaw === 'complete') {
        command = { kind: 'complete_reminder', query: textOrQuery };
        badgeLabel = 'Relate · Reminder Done';
      } else {
        const topic = toMemoryTopic(readString(args, 'topic') ?? 'FrontOfHouse');
        const dueText = readString(args, 'due_text');
        const prioRaw = readString(args, 'priority');
        const priority = prioRaw === 'high' || prioRaw === 'low' ? prioRaw : 'medium';

        const createReminderCommand: Extract<MemoryCommand, { kind: 'create_reminder' }> = {
          kind: 'create_reminder',
          text: textOrQuery,
          topic,
          priority,
        };

        if (dueText !== undefined) createReminderCommand.dueText = dueText;
        command = createReminderCommand;
        badgeLabel = 'Relate · Reminder Added';
      }

      break;
    }

    case 'memory_upsert_guest': {
      const name = readString(args, 'name') ?? '';

      if (!name) {
        return { ok: false, message: 'Provide the guest name.', payload: { ok: false } };
      }

      const allergies = readString(args, 'allergies');
      const preferences = readString(args, 'preferences');
      const tierRaw = readString(args, 'vip_tier');

      const vipTier =
        tierRaw === 'vip' || tierRaw === 'owner_circle' ? tierRaw : 'regular';

      const recoveryContext = readString(args, 'recovery_context');

      const upsertGuestCommand: Extract<MemoryCommand, { kind: 'upsert_guest' }> = {
        kind: 'upsert_guest',
        name,
        vipTier,
      };

      if (allergies !== undefined) upsertGuestCommand.allergies = allergies;

      if (preferences !== undefined) upsertGuestCommand.preferences = preferences;

      if (recoveryContext !== undefined) upsertGuestCommand.recoveryContext = recoveryContext;
      command = upsertGuestCommand;
      badgeLabel = `Relate Guest · ${name}`;
      break;
    }
  }

  const res = await runMemory(command);

  if (!res.ok) {
    return {
      ok: false,
      message: res.error.message,
      payload: { ok: false, error: res.error.message },
    };
  }

  const data = res.data;

  return {
    ok: data.ok,
    message: data.summary,
    payload: {
      ok: data.ok,
      summary: data.summary,
      graphStats: data.briefing.stats,
      facts: (data.matchedFacts.length > 0 ? data.matchedFacts : data.briefing.facts).slice(0, 6),
      openReminders: (
        data.matchedReminders.length > 0 ? data.matchedReminders : data.briefing.openReminders
      ).slice(0, 5),
      notes: (data.matchedNotes.length > 0 ? data.matchedNotes : data.briefing.recentNotes).slice(
        0,
        4,
      ),
      guests: (data.matchedGuests.length > 0 ? data.matchedGuests : data.briefing.guests).slice(
        0,
        5,
      ),
      suppliers: (
        data.matchedSuppliers.length > 0 ? data.matchedSuppliers : data.briefing.suppliers
      ).slice(0, 4),
    },
    badge: makeBadge(badgeLabel, 'blue'),
  };
}
