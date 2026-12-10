import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isSummaryMessage, type ModelMessage } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import { describe, expect, it } from 'vitest';
import { RelateMemoryClient } from '../memory/relateClient';
import type { ExtractedMemoryBatch } from './memoryHeuristics';
import {
  compactConversationMessages,
  containsMemorableSignal,
  ingestConversationTurnMemory,
} from './memoryManager';

function createExtractionMockModel(batch: ExtractedMemoryBatch): MockLanguageModelV3 {
  return new MockLanguageModelV3({
    doGenerate: {
      content: [{ type: 'text', text: JSON.stringify(batch) }],
      finishReason: { unified: 'stop', raw: undefined },
      usage: {
        inputTokens: { total: 20, noCache: 20, cacheRead: undefined, cacheWrite: undefined },
        outputTokens: { total: 20, text: 20, reasoning: undefined },
      },
      warnings: [],
    },
  });
}

describe('AI SDK 7 Memory Manager (Chatbot + Live Voice)', () => {
  it('compacts long shift conversations using AI SDK splitMessages, pruneMessages, and createSummaryMessage', () => {
    const history: ModelMessage[] = [];

    for (let i = 1; i <= 7; i += 1) {
      history.push({ role: 'user', content: `Turn ${String(i)} owner request about shift sales` });
      history.push({ role: 'assistant', content: `Turn ${String(i)} Nami response with metrics` });
    }

    const compacted = compactConversationMessages(history, { keepRecentExchanges: 6 });

    // 1 summary message + 6 recent atomic exchanges (last 3 user/assistant pairs) = 7 messages total
    expect(compacted.length).toBe(7);
    const first = compacted[0];
    expect(first).toBeDefined();

    if (first !== undefined) {
      expect(isSummaryMessage(first)).toBe(true);
      expect(Array.isArray(first.content)).toBe(false);

      if (!Array.isArray(first.content)) {
        expect(first.content).toContain('[Compacted Shift Conversation Memory]');
        expect(first.content).toContain('Turn 1 owner request');
      }
    }

    expect(compacted[compacted.length - 1]).toEqual({
      role: 'assistant',
      content: 'Turn 7 Nami response with metrics',
    });
  });

  it(
    'skips memory extraction when no AI API key or model is configured',
    { timeout: 15_000 },
    async () => {
      const tempDir = mkdtempSync(join(tmpdir(), 'nami-ai-unconfigured-'));
      const rlFile = join(tempDir, 'turn-memory.rl');
      const client = new RelateMemoryClient(rlFile);

      try {
        const res = await ingestConversationTurnMemory({
          relateMemory: client,
          config: {
            preferredProvider: 'auto',
            deepseekModel: 'deepseek-chat',
            openaiModel: 'gpt-4o-mini',
            deepseekApiKey: null,
            openaiApiKey: null,
          },
          source: 'chat',
          userText: 'Remember that our primary dairy supplier switched to Meadowbrook Farms.',
          assistantText: 'AI unavailable.',
        });

        expect(res.matchedFacts.length).toBe(0);
        expect(res.matchedGuests.length).toBe(0);
        expect(res.matchedNotes.length).toBe(0);
        expect(res.matchedReminders.length).toBe(0);
      } finally {
        client.close();
        rmSync(tempDir, { recursive: true, force: true });
      }
    },
  );

  it(
    'extracts and persists structured business facts and VIP guest allergies via AI SDK Output.object',
    { timeout: 15_000 },
    async () => {
      const tempDir = mkdtempSync(join(tmpdir(), 'nami-ai-memory-test-'));
      const rlFile = join(tempDir, 'turn-memory.rl');
      const client = new RelateMemoryClient(rlFile);

      try {
        expect(containsMemorableSignal('go to POS')).toBe(false);

        const skipped = await ingestConversationTurnMemory({
          relateMemory: client,
          modelOverride: createExtractionMockModel({
            facts: [],
            guests: [],
            suppliers: [],
            notes: [],
            reminders: [],
          }),
          source: 'voice',
          userText: 'go to POS',
          assistantText: 'Switched to POS.',
        });

        expect(skipped.matchedFacts.length).toBe(0);

        const voiceGuestRes = await ingestConversationTurnMemory({
          relateMemory: client,
          modelOverride: createExtractionMockModel({
            facts: [],
            guests: [
              {
                name: 'Elena Park',
                allergies: 'Severe sesame allergy',
                preferences: 'Paper bags only',
                vipTier: 'vip',
              },
            ],
            suppliers: [],
            notes: [],
            reminders: [],
          }),
          source: 'voice',
          userText: 'VIP customer Elena Park is severely allergic to sesame and prefers paper bags.',
          assistantText: 'Got it, I will watch out for sesame whenever Elena Park shops.',
          ownerName: 'Alex',
          businessName: 'Nami Market',
        });

        expect(voiceGuestRes.matchedGuests.length).toBe(1);
        expect(voiceGuestRes.matchedGuests[0]?.name).toBe('Elena Park');
        expect(voiceGuestRes.matchedGuests[0]?.vipTier).toBe('vip');
        expect(voiceGuestRes.matchedGuests[0]?.allergies).toContain('sesame');

        const chatFactRes = await ingestConversationTurnMemory({
          relateMemory: client,
          modelOverride: createExtractionMockModel({
            facts: [
              {
                slot: 'supplier/primary-dairy',
                text: 'Primary dairy supplier is Meadowbrook Farms delivering Monday at 7 AM.',
                topic: 'Suppliers',
              },
            ],
            guests: [],
            suppliers: [],
            notes: [],
            reminders: [],
          }),
          source: 'chat',
          userText:
            'From now on our primary dairy supplier is Meadowbrook Farms delivering Monday at 7 AM.',
          assistantText: 'Understood, updated your primary dairy supplier.',
          ownerName: 'Alex',
          businessName: 'Nami Market',
        });

        expect(chatFactRes.matchedFacts.length).toBe(1);
        expect(chatFactRes.matchedFacts[0]?.slot).toBe('supplier/primary-dairy');
        expect(chatFactRes.matchedFacts[0]?.supersededText).toContain('Valley Fresh Dairy & Bakery');

        const deduped = await ingestConversationTurnMemory({
          relateMemory: client,
          modelOverride: createExtractionMockModel({
            facts: [],
            guests: [],
            suppliers: [],
            notes: [],
            reminders: [
              {
                text: 'Check walk-in cooler gasket',
                topic: 'Inventory',
                dueText: 'Tomorrow 8 AM',
                priority: 'high',
              },
            ],
          }),
          source: 'chat',
          userText: 'Remind me tomorrow at 8 AM to check the walk-in cooler gasket.',
          assistantText: 'Reminder created.',
          hadExplicitMemoryToolCall: true,
        });

        expect(deduped.matchedReminders.length).toBe(0);
      } finally {
        client.close();
        rmSync(tempDir, { recursive: true, force: true });
      }
    },
  );
});
