import { z } from 'zod';
import { fail, ok, type Result } from './result.ts';

export const chatToolBadgeSchema = z.object({
  id: z.string(),
  label: z.string(),
  tone: z.enum(['neutral', 'lime', 'blue', 'amber', 'rose']),
});

export type ChatToolBadge = z.infer<typeof chatToolBadgeSchema>;

export const chatToolStepSchema = z.object({
  toolCallId: z.string(),
  toolName: z.string(),
  label: z.string(),
  state: z.enum(['call', 'result']),
  summary: z.string().optional(),
  details: z.array(z.string()).optional(),
});

export type ChatToolStep = z.infer<typeof chatToolStepSchema>;

export const agentChartPayloadSchema = z.object({
  chartType: z.enum(['bar', 'line', 'pie']),
  title: z.string().optional(),
  valueFormat: z.enum(['currency', 'count']).optional(),
  data: z
    .array(
      z.object({
        label: z.string(),
        value: z.number(),
      }),
    )
    .min(1)
    .max(24),
  message: z.string(),
});

export type AgentChartPayload = z.infer<typeof agentChartPayloadSchema>;

export const chatMessageSchema = z.object({
  id: z.string(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  createdAt: z.string(),
  source: z.enum(['chat', 'voice']).optional(),
  toolBadges: z.array(chatToolBadgeSchema).optional(),
  toolSteps: z.array(chatToolStepSchema).optional(),
  reasoning: z.string().optional(),
});

export type ChatMessage = z.infer<typeof chatMessageSchema>;

export const chatThreadSchema = z.object({
  id: z.string(),
  title: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  messages: z.array(chatMessageSchema),
});

export type ChatThread = z.infer<typeof chatThreadSchema>;

export const storedChatThreadsSchema = z.array(chatThreadSchema);

/**
 * Safely parses persisted chat threads from JSON without blind casts or swallowed errors.
 */
export function parseStoredChatThreads(rawJson: string): Result<readonly ChatThread[]> {
  let parsed: unknown;

  try {
    parsed = JSON.parse(rawJson);
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : String(err);

    return fail('INVALID_INPUT', `Malformed chat threads JSON: ${reason}`);
  }

  const validated = storedChatThreadsSchema.safeParse(parsed);

  if (!validated.success) {
    return fail('INVALID_INPUT', 'Stored chat threads failed schema validation');
  }

  return ok(validated.data);
}
