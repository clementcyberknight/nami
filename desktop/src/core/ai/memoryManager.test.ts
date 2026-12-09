import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isSummaryMessage, type ModelMessage } from 'ai';
import { describe, expect, it } from 'vitest';
import { RelateMemoryClient } from '../memory/relateClient';
import {
  compactConversationMessages,
  containsMemorableSignal,
  ingestConversationTurnMemory,
} from './memoryManager';

describe('AI SDK 7 Memory Manager (Chatbot + Live Voice)', () => {
  it('compacts long shift conversations using AI SDK splitMessages, pruneMessages, and createSummaryMessage', () => {
    const history: ModelMessage[] = [];

    for (let i = 1; i <= 7; i += 1) {
      history.push({ role: 'user', content: `Turn ${String(i)} owner request about shift sales` });
      history.push({ role: 'assistant', content: `Turn ${String(i)} Maya response with metrics` });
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
      content: 'Turn 7 Maya response with metrics',
    });
  });

  it(
    'automatically extracts and persists durable business facts and VIP guest allergies from Chat and Voice turns into Relate',
    { timeout: 15_000 },
    async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'maya-ai-memory-test-'));
    const rlFile = join(tempDir, 'turn-memory.rl');
    const client = new RelateMemoryClient(rlFile);

    try {
      // Routine POS command should be skipped with zero writes
      expect(containsMemorableSignal('go to POS')).toBe(false);

      const skipped = await ingestConversationTurnMemory({
        relateMemory: client,
        source: 'voice',
        userText: 'go to POS',
        assistantText: 'Switched to POS.',
      });

      expect(skipped.matchedFacts.length).toBe(0);

      // Spoken Voice turn mentioning a VIP guest allergy & preference
      const voiceGuestRes = await ingestConversationTurnMemory({
        relateMemory: client,
        source: 'voice',
        userText:
          'VIP guest Elena Park is severely allergic to sesame and prefers window booth 2.',
        assistantText: 'Got it, I will watch out for sesame whenever Elena Park orders.',
        ownerName: 'Brain',
        businessName: 'Tablue',
      });

      expect(voiceGuestRes.matchedGuests.length).toBe(1);
      expect(voiceGuestRes.matchedGuests[0]?.name).toBe('Elena Park');
      expect(voiceGuestRes.matchedGuests[0]?.vipTier).toBe('vip');
      expect(voiceGuestRes.matchedGuests[0]?.allergies).toContain('sesame');

      // Chat turn stating a primary protein supplier switch -> supersedes prior supplier fact
      const chatFactRes = await ingestConversationTurnMemory({
        relateMemory: client,
        source: 'chat',
        userText:
          'From now on our primary beef and chicken supplier is Meadowbrook Farms delivering Monday at 7 AM.',
        assistantText: 'Understood, updated your primary protein supplier.',
        ownerName: 'Brain',
        businessName: 'Tablue',
      });

      expect(chatFactRes.matchedFacts.length).toBe(1);
      expect(chatFactRes.matchedFacts[0]?.slot).toBe('supplier/primary-protein');
      expect(chatFactRes.matchedFacts[0]?.supersededText).toContain('Hudson Valley Farms');

      // Explicit tool call flag prevents duplicate extraction
      const deduped = await ingestConversationTurnMemory({
        relateMemory: client,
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
