import {
  createSummaryMessage,
  extractSummary,
  pruneMessages,
  splitMessages,
  type ModelMessage,
} from 'ai';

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
    if (!Array.isArray(msg.content)) {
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

  if (!Array.isArray(msg.content)) {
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

  const speaker = msg.role === 'user' ? 'Owner' : 'Nami';

  return `- ${speaker}: ${clipped}`;
}

export interface CompactConversationOptions {
  readonly keepRecentExchanges?: number;
}

/**
 * AI SDK 7 Conversation Memory & Context Window Compactor (`pruneMessages`, `splitMessages`,
 * `extractSummary`, `createSummaryMessage`).
 */
export function compactConversationMessages(
  messages: ModelMessage[],
  options: CompactConversationOptions = {},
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

  if (extracted.summary !== undefined && !Array.isArray(extracted.summary.content)) {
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
    reasoning: 'before-last-message',
    toolCalls: 'before-last-3-messages',
    emptyMessages: 'remove',
  });
}
