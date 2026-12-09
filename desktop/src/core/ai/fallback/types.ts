import type { ToolExecutionOptions } from 'ai';
import type { AgentAppSnapshot } from '@pos/shared/aiAgent';
import type { JsonObject } from '@pos/shared/json';
import { minorToDecimalString } from '@pos/shared/money';
import type { RelateMemoryClient } from '../../memory/relateClient';
import type { PersonalAgentTools } from '../tools';

export interface HistoryTurn {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

export interface FallbackContext {
  readonly text: string;
  readonly lower: string;
  readonly snapshot: AgentAppSnapshot;
  readonly history: readonly HistoryTurn[];
  readonly tools: PersonalAgentTools;
  readonly relateMemory: RelateMemoryClient | undefined;
}

export type FallbackHandler = (ctx: FallbackContext) => Promise<string | null>;

export interface ExecutablePersonalTool<TInput, TOutput> {
  readonly execute?: (
    input: TInput,
    options: ToolExecutionOptions<JsonObject>,
  ) => PromiseLike<TOutput | AsyncIterable<TOutput>> | TOutput | AsyncIterable<TOutput>;
}

export function usd(cents: number): string {
  return `$${minorToDecimalString(cents)}`;
}

function isAsyncIterable<T>(value: T | AsyncIterable<T>): value is AsyncIterable<T> {
  return value instanceof Object && Symbol.asyncIterator in value;
}

export async function invokeTool<TInput, TOutput>(
  toolDef: ExecutablePersonalTool<TInput, TOutput>,
  input: TInput,
): Promise<TOutput | undefined> {
  if (toolDef.execute === undefined) return undefined;

  const raw = await toolDef.execute(input, {
    toolCallId: `instant-${crypto.randomUUID()}`,
    messages: [],
    context: {},
  });

  if (isAsyncIterable(raw)) {
    let last: TOutput | undefined;

    for await (const chunk of raw) {
      last = chunk;
    }

    return last;
  }

  return raw;
}
