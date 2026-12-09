import { agentChartPayloadSchema, type AgentChartPayload } from '@pos/shared/chat';
import { createRendererLogger, describeError } from '@/lib/logger';

const logger = createRendererLogger('parse-chart-blocks');

export interface ParsedAssistantContent {
  readonly cleanMarkdown: string;
  readonly charts: readonly AgentChartPayload[];
}

const COMPLETE_CHART_BLOCK_RE = /```chart\s*\n([\s\S]*?)```/g;
const INCOMPLETE_TRAILING_CHART_RE = /```chart[\s\S]*$/;

/**
 * Extracts validated ```chart ... ``` JSON blocks from streamed assistant Markdown
 * and strips incomplete trailing chart fences while tokens are still streaming
 * so raw JSON never flashes in the chat UI.
 */
export function parseAssistantChartBlocks(rawContent: string): ParsedAssistantContent {
  const charts: AgentChartPayload[] = [];

  const withoutCompleteCharts = rawContent.replace(
    COMPLETE_CHART_BLOCK_RE,
    (_fullMatch: string, jsonBody: string): string => {
      const trimmed = jsonBody.trim();

      if (trimmed === '') return '';

      try {
        const parsedJson: unknown = JSON.parse(trimmed);
        const validated = agentChartPayloadSchema.safeParse(parsedJson);

        if (validated.success) {
          charts.push(validated.data);
        } else {
          logger.warn('Discarded invalid chart block payload from assistant response', {
            issueCount: validated.error.issues.length,
          });
        }
      } catch (err: unknown) {
        logger.warn('Failed to parse JSON inside ```chart fence', describeError(err));
      }

      return '';
    },
  );

  const cleanMarkdown = withoutCompleteCharts
    .replace(INCOMPLETE_TRAILING_CHART_RE, '')
    .trim();

  return { cleanMarkdown, charts };
}
