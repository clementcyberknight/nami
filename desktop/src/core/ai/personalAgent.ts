import { ToolLoopAgent, isStepCount, smoothStream, type ModelMessage } from 'ai';
import type { AgentChatStreamEvent, AgentRunChatInput } from '@pos/shared/aiAgent';
import { createCoreLogger, describeCoreError } from '../logger';
import type { RelateMemoryClient } from '../memory/relateClient';
import { runInstantAgentFallback } from './instantFallback';
import {
  compactConversationMessages,
  compactStepMessagesIfNeeded,
  ingestConversationTurnMemory,
} from './memoryManager';
import { resolveLanguageModel, type ResolvedAiConfig } from './modelFactory';
import { buildPersonalAgentSystemPrompt } from './prompt';
import { createPersonalAgentTools, type CoreToolHooks } from './tools';

const logger = createCoreLogger('personal-agent');

const EXPLICIT_MEMORY_WRITE_TOOLS = new Set<string>([
  'rememberBusinessFact',
  'logShiftNote',
  'manageMemoryReminders',
  'upsertGuestMemory',
]);

export type EmitAgentStreamEvent = (event: AgentChatStreamEvent) => void;

function buildManagedModelHistory(input: AgentRunChatInput): ModelMessage[] {
  const rawHistory: ModelMessage[] = input.history
    .filter((turn) => turn.content.trim() !== '')
    .map((turn) => ({
      role: turn.role,
      content: turn.content,
    }));

  rawHistory.push({ role: 'user', content: input.prompt });

  return compactConversationMessages(rawHistory);
}

function emitAutoMemoryStepIfSaved(
  requestId: string,
  emit: EmitAgentStreamEvent,
  persistedCount: number,
  summary: string,
): void {
  if (persistedCount <= 0) return;
  emit({
    kind: 'tool_step',
    requestId,
    step: {
      toolCallId: `memory-auto-${crypto.randomUUID()}`,
      toolName: 'memoryManager',
      label: `Auto-saved ${String(persistedCount)} memory item(s) to Relate`,
      state: 'result',
      summary,
    },
    badge: {
      id: crypto.randomUUID(),
      label: `Relate · Auto-Memory (${String(persistedCount)})`,
      tone: 'lime',
    },
  });
}

/**
 * Runs one Personal AI Agent turn inside the `core` utilityProcess using Vercel AI SDK 7's
 * `ToolLoopAgent`, `pruneMessages`/`splitMessages` context compaction, `prepareStep` live
 * Relate briefing refresh, and post-turn `Output.object` memory ingestion into `./data/memory.rl`.
 */
export async function runPersonalAgentTurn(params: {
  readonly input: AgentRunChatInput;
  readonly config: ResolvedAiConfig;
  readonly relateMemory: RelateMemoryClient;
  readonly abortSignal: AbortSignal;
  readonly emit: EmitAgentStreamEvent;
}): Promise<void> {
  const { input, config, relateMemory, abortSignal, emit } = params;
  const { requestId } = input;

  // Keep owner & business node synced in ./data/memory.rl
  const currentBriefing = relateMemory.getBriefing();

  if (
    input.snapshot.businessName.trim() !== '' &&
    (currentBriefing.businessName !== input.snapshot.businessName ||
      currentBriefing.ownerName !== input.snapshot.ownerName)
  ) {
    await relateMemory.executeCommand({
      kind: 'sync_owner_business',
      businessName: input.snapshot.businessName,
      ownerName: input.snapshot.ownerName,
    });
  }

  let hadExplicitMemoryWrite = false;
  let memoryMutatedSinceLastStep = false;

  const hooks: CoreToolHooks = {
    onStep: (step, badge) => {
      if (EXPLICIT_MEMORY_WRITE_TOOLS.has(step.toolName)) {
        hadExplicitMemoryWrite = true;
        memoryMutatedSinceLastStep = true;
      }

      emit(
        badge !== undefined
          ? {
              kind: 'tool_step',
              requestId,
              step,
              badge,
            }
          : {
              kind: 'tool_step',
              requestId,
              step,
            },
      );
    },
    onUiAction: (action) => {
      emit({ kind: 'ui_action', requestId, action });
    },
  };

  const selected = await resolveLanguageModel(config, input.providerOverride);
  emit({ kind: 'turn_started', requestId, providerUsed: selected.label });

  if (selected.kind === 'instant_fallback') {
    try {
      const reply = await runInstantAgentFallback(
        input.prompt,
        input.snapshot,
        hooks,
        input.history,
        relateMemory,
      );

      if (abortSignal.aborted) return;

      const autoMem = await ingestConversationTurnMemory({
        relateMemory,
        source: 'chat',
        userText: input.prompt,
        assistantText: reply,
        ownerName: input.snapshot.ownerName,
        businessName: input.snapshot.businessName,
        hadExplicitMemoryToolCall: hadExplicitMemoryWrite,
      });

      const persistedCount =
        autoMem.matchedFacts.length +
        autoMem.matchedGuests.length +
        autoMem.matchedSuppliers.length +
        autoMem.matchedNotes.length +
        autoMem.matchedReminders.length;

      emitAutoMemoryStepIfSaved(requestId, emit, persistedCount, autoMem.summary);

      emit({ kind: 'text_delta', requestId, delta: reply });
      emit({ kind: 'turn_completed', requestId, fullText: reply });
    } catch (err: unknown) {
      logger.error('Instant agent fallback failed', { requestId, ...describeCoreError(err) });
      emit({
        kind: 'turn_error',
        requestId,
        message: err instanceof Error ? err.message : 'Agent request failed.',
      });
    }

    return;
  }

  const initialBriefing = relateMemory.getBriefing();
  const tools = createPersonalAgentTools(input.snapshot, hooks, relateMemory);
  const instructions = buildPersonalAgentSystemPrompt(input.snapshot, initialBriefing);
  const messages = buildManagedModelHistory(input);
  let accumulatedText = '';

  const agent = new ToolLoopAgent({
    model: selected.model,
    instructions,
    tools,
    stopWhen: isStepCount(6),
    prepareStep: ({ stepNumber, messages: stepMessages }) => {
      const compacted = compactStepMessagesIfNeeded(stepMessages);

      if (stepNumber > 0 && memoryMutatedSinceLastStep) {
        memoryMutatedSinceLastStep = false;

        const refreshedInstructions = buildPersonalAgentSystemPrompt(
          input.snapshot,
          relateMemory.getBriefing(),
        );

        if (compacted !== undefined) {
          return {
            instructions: refreshedInstructions,
            messages: compacted,
          };
        }

        return { instructions: refreshedInstructions };
      }

      if (compacted !== undefined) {
        return { messages: compacted };
      }

      return {};
    },
  });

  try {
    const result = await agent.stream({
      messages,
      abortSignal,
      experimental_transform: smoothStream({ delayInMs: 8, chunking: 'word' }),
    });

    for await (const part of result.stream) {
      if (abortSignal.aborted) return;

      if (part.type === 'text-delta') {
        accumulatedText += part.text;
        emit({ kind: 'text_delta', requestId, delta: part.text });
      } else if (part.type === 'reasoning-delta') {
        emit({ kind: 'reasoning_delta', requestId, delta: part.text });
      } else if (part.type === 'error') {
        const message = part.error instanceof Error ? part.error.message : String(part.error);
        throw new Error(message);
      }
    }

    if (abortSignal.aborted) return;

    if (accumulatedText.trim() === '') {
      accumulatedText = 'Done.';
      emit({ kind: 'text_delta', requestId, delta: accumulatedText });
    }

    const autoMem = await ingestConversationTurnMemory({
      relateMemory,
      modelOverride: selected.model,
      source: 'chat',
      userText: input.prompt,
      assistantText: accumulatedText,
      ownerName: input.snapshot.ownerName,
      businessName: input.snapshot.businessName,
      hadExplicitMemoryToolCall: hadExplicitMemoryWrite,
    });

    const persistedCount =
      autoMem.matchedFacts.length +
      autoMem.matchedGuests.length +
      autoMem.matchedSuppliers.length +
      autoMem.matchedNotes.length +
      autoMem.matchedReminders.length;

    emitAutoMemoryStepIfSaved(requestId, emit, persistedCount, autoMem.summary);

    emit({ kind: 'turn_completed', requestId, fullText: accumulatedText });
  } catch (err: unknown) {
    if (abortSignal.aborted) return;
    logger.warn('AI SDK ToolLoopAgent stream failed; falling back to built-in engine', {
      requestId,
      provider: selected.label,
      ...describeCoreError(err),
    });

    if (accumulatedText.trim() === '') {
      const fallbackReply = await runInstantAgentFallback(
        input.prompt,
        input.snapshot,
        hooks,
        input.history,
        relateMemory,
      );

      const autoMem = await ingestConversationTurnMemory({
        relateMemory,
        source: 'chat',
        userText: input.prompt,
        assistantText: fallbackReply,
        ownerName: input.snapshot.ownerName,
        businessName: input.snapshot.businessName,
        hadExplicitMemoryToolCall: hadExplicitMemoryWrite,
      });

      const persistedCount =
        autoMem.matchedFacts.length +
        autoMem.matchedGuests.length +
        autoMem.matchedSuppliers.length +
        autoMem.matchedNotes.length +
        autoMem.matchedReminders.length;

      emitAutoMemoryStepIfSaved(requestId, emit, persistedCount, autoMem.summary);

      emit({ kind: 'text_delta', requestId, delta: fallbackReply });
      emit({ kind: 'turn_completed', requestId, fullText: fallbackReply });

      return;
    }

    emit({
      kind: 'turn_error',
      requestId,
      message: err instanceof Error ? err.message : 'Unable to complete AI response.',
    });
  }
}
