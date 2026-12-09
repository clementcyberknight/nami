import { isStepCount, smoothStream, streamText, type ModelMessage } from 'ai';
import type { AgentChatStreamEvent, AgentRunChatInput } from '@pos/shared/aiAgent';
import { createCoreLogger, describeCoreError } from '../logger';
import { runInstantAgentFallback } from './instantFallback';
import { resolveLanguageModel, type ResolvedAiConfig } from './modelFactory';
import { buildPersonalAgentSystemPrompt } from './prompt';
import { createPersonalAgentTools, type CoreToolHooks } from './tools';

const logger = createCoreLogger('personal-agent');

export type EmitAgentStreamEvent = (event: AgentChatStreamEvent) => void;

function buildModelHistory(input: AgentRunChatInput): ModelMessage[] {
  const history: ModelMessage[] = input.history
    .filter((turn) => turn.content.trim() !== '')
    .map((turn) => ({
      role: turn.role,
      content: turn.content,
    }));
  history.push({ role: 'user', content: input.prompt });
  return history;
}

/**
 * Runs one Personal AI Agent turn inside the `core` utilityProcess using Vercel AI SDK
 * `streamText` + multi-step `tool()` calling, falling back to the built-in instant engine
 * when offline or unconfigured.
 */
export async function runPersonalAgentTurn(params: {
  readonly input: AgentRunChatInput;
  readonly config: ResolvedAiConfig;
  readonly abortSignal: AbortSignal;
  readonly emit: EmitAgentStreamEvent;
}): Promise<void> {
  const { input, config, abortSignal, emit } = params;
  const { requestId } = input;

  const hooks: CoreToolHooks = {
    onStep: (step, badge) => {
      emit({
        kind: 'tool_step',
        requestId,
        step,
        ...(badge !== undefined ? { badge } : {}),
      });
    },
    onUiAction: (action) => {
      emit({ kind: 'ui_action', requestId, action });
    },
  };

  const selected = await resolveLanguageModel(config, input.providerOverride);
  emit({ kind: 'turn_started', requestId, providerUsed: selected.label });

  if (selected.kind === 'instant_fallback') {
    try {
      const reply = await runInstantAgentFallback(input.prompt, input.snapshot, hooks);
      if (abortSignal.aborted) return;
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

  const tools = createPersonalAgentTools(input.snapshot, hooks);
  const instructions = buildPersonalAgentSystemPrompt(input.snapshot);
  const messages = buildModelHistory(input);
  let accumulatedText = '';

  try {
    const result = streamText({
      model: selected.model,
      instructions,
      messages,
      tools,
      stopWhen: isStepCount(6),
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
    emit({ kind: 'turn_completed', requestId, fullText: accumulatedText });
  } catch (err: unknown) {
    if (abortSignal.aborted) return;
    logger.warn('AI SDK provider stream failed; falling back to built-in engine', {
      requestId,
      provider: selected.label,
      ...describeCoreError(err),
    });

    // If no partial text was streamed yet, recover transparently with the local engine
    if (accumulatedText.trim() === '') {
      const fallbackReply = await runInstantAgentFallback(input.prompt, input.snapshot, hooks);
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
