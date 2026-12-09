import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type SubmitEvent } from 'react';
import {
  AI_MODEL_OPTIONS,
  AI_PROVIDER_IDS,
  type AiProviderId,
} from '@pos/shared/aiAgent';
import { AgentThinking } from '@/components/application/agent-thinking/agent-thinking';
import { ComposerLoader } from '@/components/application/composer-loader/composer-loader';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { TextField } from '@/components/base/input/input';
import { Select, SelectItem } from '@/components/base/select/select';
import { TextareaBase } from '@/components/base/textarea/textarea';
import { useMayaAgent } from '@/features/agent';
import { useNavigation } from '@/features/shell/NavigationContext';
import { MicIcon, SendIcon, SettingsIcon, StopIcon } from '@/ui/icons';
import { MayaLogo } from '@/ui/MayaLogo';
import { cx } from '@/utils/cx';
import { useChatThreads } from '../ChatThreadsContext';
import { parseAssistantChartBlocks } from '../parseChartBlocks';
import type { ChatMessage, ChatToolBadge } from '../types';
import { AgentChartCard } from './AgentChartCard';
import { MarkdownMessage } from './MarkdownMessage';
import { ThinkingStepsCard } from './ThinkingStepsCard';

const SUGGESTION_PILLS: readonly {
  readonly label: string;
  readonly prompt: string;
}[] = [
  { label: "Today's store sales", prompt: "What are today's store sales?" },
  { label: 'Chart sales by category', prompt: 'Show a bar chart of sales by category' },
  { label: 'Pie chart by payment', prompt: 'Show a pie chart of sales by payment method' },
  { label: 'Low stock & restocking', prompt: 'Which products need restocking or expire soon?' },
  { label: 'Top sellers this week', prompt: 'Show top selling items this week with a chart' },
  { label: 'Ring up POS order', prompt: 'Sell 2 Grilled Chicken Bowls on card' },
  { label: 'Shift & drawer summary', prompt: 'Show cash drawer and active shift summary' },
];

const BADGE_COLORS: Readonly<
  Record<ChatToolBadge['tone'], 'neutral' | 'lime' | 'cyan' | 'orange' | 'rose'>
> = {
  neutral: 'neutral',
  lime: 'lime',
  blue: 'cyan',
  amber: 'orange',
  rose: 'rose',
};

const LOADER_COLORS: [string, string, string, string] = [
  '#0052FF',
  '#5B9BFF',
  '#111111',
  '#0052FF',
];

function isAiProviderId(value: unknown): value is AiProviderId {
  return AI_PROVIDER_IDS.some((id) => id === value);
}

function firstNameFromOwner(ownerName: string): string {
  const trimmed = ownerName.trim();
  if (trimmed === '' || trimmed.toLowerCase() === 'operator') {
    return 'there';
  }
  const first = trimmed.split(/\s+/)[0];
  return first !== undefined && first !== '' ? first : 'there';
}

interface PromptComposerProps {
  readonly draft: string;
  readonly onChangeDraft: (next: string) => void;
  readonly onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  readonly isThinking: boolean;
  readonly onStop: () => void;
  readonly selectedProvider: AiProviderId;
  readonly onSelectProvider: (provider: AiProviderId) => void;
  readonly voiceActive: boolean;
  readonly onToggleVoice: () => void;
  readonly onOpenSettings: () => void;
}

function PromptComposer({
  draft,
  onChangeDraft,
  onSubmit,
  onKeyDown,
  isThinking,
  onStop,
  selectedProvider,
  onSelectProvider,
  voiceActive,
  onToggleVoice,
  onOpenSettings,
}: PromptComposerProps) {
  return (
    <form onSubmit={onSubmit} className="w-full">
      <ComposerLoader
        active={isThinking}
        radius={24}
        colors={LOADER_COLORS}
        surface={false}
        className="rounded-3xl border border-border-button-default bg-background-primary-default shadow-xs transition-colors focus-within:border-accent-500"
      >
        <div className="flex flex-col gap-1.5 px-3.5 pt-3 pb-2.5">
          <TextField
            aria-label="Ask Maya AI"
            value={draft}
            onChange={onChangeDraft}
            className="w-full"
          >
            <TextareaBase
              rows={2}
              autoResize
              maxRows={6}
              placeholder="Ask Maya anything about your store, sales, charts, POS, inventory, or tasks…"
              onKeyDown={onKeyDown}
              fieldClassName="bg-transparent ring-0 hover:ring-0 focus-within:ring-0 p-0.5"
            />
          </TextField>

          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <Select
                aria-label="AI Agent model"
                size="sm"
                value={selectedProvider}
                onChange={(key) => {
                  if (isAiProviderId(key)) onSelectProvider(key);
                }}
                triggerClassName="max-w-[216px] rounded-full"
              >
                {AI_MODEL_OPTIONS.map((option) => (
                  <SelectItem key={option.id} id={option.id} textValue={option.name}>
                    {option.name}
                  </SelectItem>
                ))}
              </Select>

              <Button
                type="button"
                variant="ghost"
                size="xs"
                iconOnly
                leadingIcon={SettingsIcon}
                aria-label="Configure AI SDK keys"
                onClick={onOpenSettings}
              />
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                type="button"
                variant={voiceActive ? 'primary' : 'secondary'}
                size="small"
                iconOnly
                leadingIcon={voiceActive ? StopIcon : MicIcon}
                aria-label={voiceActive ? 'Stop live voice' : 'Start live voice'}
                onClick={onToggleVoice}
              />

              {isThinking ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="small"
                  iconOnly
                  leadingIcon={StopIcon}
                  aria-label="Stop generating"
                  onClick={onStop}
                />
              ) : (
                <Button
                  type="submit"
                  variant="primary"
                  size="small"
                  iconOnly
                  leadingIcon={SendIcon}
                  aria-label="Send message"
                  isDisabled={draft.trim() === ''}
                />
              )}
            </div>
          </div>
        </div>
      </ComposerLoader>
    </form>
  );
}

function SuggestionPillsRow({
  onPick,
  wrap,
}: {
  readonly onPick: (prompt: string) => void;
  readonly wrap: boolean;
}) {
  return (
    <div
      className={cx(
        'flex items-center gap-2',
        wrap
          ? 'flex-wrap'
          : 'overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
      )}
    >
      {SUGGESTION_PILLS.map((pill) => (
        <button
          key={pill.label}
          type="button"
          onClick={() => {
            onPick(pill.prompt);
          }}
          className={cx(
            'shrink-0 cursor-pointer rounded-full border border-border-button-default bg-background-primary-default px-3.5 py-1.5 text-caption-1-medium text-text-secondary outline-none',
            'transition-colors duration-150 hover:border-border-button-hover hover:bg-background-secondary-default hover:text-text-primary',
            'focus-visible:ring-2 focus-visible:ring-border-focus-ring',
          )}
        >
          {pill.label}
        </button>
      ))}
    </div>
  );
}

function MessageRow({
  message,
  isStreamingLast,
  thinkingLabel,
}: {
  readonly message: ChatMessage;
  readonly isStreamingLast: boolean;
  readonly thinkingLabel: string;
}) {
  const isUser = message.role === 'user';
  const badges = message.toolBadges ?? [];
  const steps = message.toolSteps ?? [];

  const parsed = useMemo(
    () => (isUser ? { cleanMarkdown: message.content, charts: [] } : parseAssistantChartBlocks(message.content)),
    [isUser, message.content],
  );

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="flex max-w-[84%] flex-col items-end gap-1.5">
          {message.source === 'voice' && (
            <Chip variant="caption" color="neutral">
              Voice
            </Chip>
          )}
          <div className="rounded-2xl bg-background-secondary-default px-4 py-2.5 text-body-regular text-text-primary">
            <p className="whitespace-pre-wrap">{message.content}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex items-start gap-3">
      <MayaLogo className="mt-1 size-7 shrink-0 rounded-lg" />
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <ThinkingStepsCard
          steps={steps}
          reasoning={message.reasoning}
          isStreaming={isStreamingLast}
        />

        {badges.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {badges.map((badge) => (
              <Chip key={badge.id} variant="caption" color={BADGE_COLORS[badge.tone]}>
                {badge.label}
              </Chip>
            ))}
          </div>
        )}

        {parsed.cleanMarkdown !== '' ? (
          <div className="py-0.5">
            <MarkdownMessage content={parsed.cleanMarkdown} />
          </div>
        ) : (
          isStreamingLast &&
          parsed.charts.length === 0 && <AgentThinking variant="wave" label={thinkingLabel} />
        )}

        {parsed.charts.map((chart, idx) => (
          <AgentChartCard key={`${chart.chartType}-${String(idx)}`} chart={chart} />
        ))}
      </div>
    </div>
  );
}

export function ChatPage() {
  const { activeThread } = useChatThreads();
  const {
    voiceActive,
    isChatThinking,
    thinkingLabel,
    selectedProvider,
    setSelectedProvider,
    sendChatMessage,
    stopChatTurn,
    toggleVoiceSession,
  } = useMayaAgent();
  const { businessName, ownerName, setSettingsOpen } = useNavigation();

  const [draft, setDraft] = useState('');
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const messages = activeThread?.messages ?? [];
  const lastContentLen = messages[messages.length - 1]?.content.length ?? 0;

  useEffect(() => {
    if (messages.length === 0) return;
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, lastContentLen, isChatThinking]);

  const submitPrompt = async (text: string): Promise<void> => {
    const trimmed = text.trim();
    if (!trimmed || isChatThinking) return;
    setDraft('');
    await sendChatMessage(trimmed);
  };

  const handleFormSubmit = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void submitPrompt(draft);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void submitPrompt(draft);
    }
  };

  const firstName = firstNameFromOwner(ownerName);

  // Empty conversation state: vertically centered personal agent welcome + suggestions + composer
  if (messages.length === 0) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-background-primary-default px-6 py-8">
        <div className="flex w-full max-w-[660px] flex-col gap-6">
          <div className="flex flex-col gap-2">
            <h2 className="font-display text-display-4-semibold text-text-primary">
              Hi {firstName}
            </h2>
            <p className="text-headline-regular text-text-secondary">
              I&apos;m Maya AI. I&apos;ll help you manage {businessName} across POS, sales,
              inventory, charts, and shift tasks. Let me know what you need.
            </p>
          </div>

          <SuggestionPillsRow
            wrap
            onPick={(prompt) => {
              void submitPrompt(prompt);
            }}
          />

          <PromptComposer
            draft={draft}
            onChangeDraft={setDraft}
            onSubmit={handleFormSubmit}
            onKeyDown={handleKeyDown}
            isThinking={isChatThinking}
            onStop={() => {
              void stopChatTurn();
            }}
            selectedProvider={selectedProvider}
            onSelectProvider={setSelectedProvider}
            voiceActive={voiceActive}
            onToggleVoice={() => {
              void toggleVoiceSession();
            }}
            onOpenSettings={() => {
              setSettingsOpen(true);
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full flex-col bg-background-primary-default">
      {/* Scrollable conversation thread */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="mx-auto flex w-full max-w-[680px] flex-col gap-6">
          {messages.map((message, index) => (
            <MessageRow
              key={message.id}
              message={message}
              isStreamingLast={isChatThinking && index === messages.length - 1}
              thinkingLabel={thinkingLabel}
            />
          ))}
          <div ref={scrollEndRef} />
        </div>
      </div>

      {/* Bottom-docked composer */}
      <div className="shrink-0 bg-background-primary-default px-6 pt-2 pb-4">
        <div className="mx-auto flex w-full max-w-[680px] flex-col gap-2.5">
          {draft.trim() === '' && !isChatThinking && (
            <SuggestionPillsRow
              wrap={false}
              onPick={(prompt) => {
                void submitPrompt(prompt);
              }}
            />
          )}

          <PromptComposer
            draft={draft}
            onChangeDraft={setDraft}
            onSubmit={handleFormSubmit}
            onKeyDown={handleKeyDown}
            isThinking={isChatThinking}
            onStop={() => {
              void stopChatTurn();
            }}
            selectedProvider={selectedProvider}
            onSelectProvider={setSelectedProvider}
            voiceActive={voiceActive}
            onToggleVoice={() => {
              void toggleVoiceSession();
            }}
            onOpenSettings={() => {
              setSettingsOpen(true);
            }}
          />

          <p className="text-center text-caption-2-regular text-text-tertiary">
            Maya AI can make mistakes. Verify critical store numbers.
          </p>
        </div>
      </div>
    </div>
  );
}
