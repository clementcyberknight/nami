import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RelateMemoryClient } from './relateClient';

describe('RelateMemoryClient (official relatedb.ai agent-memory, bi-temporal, vector & provenance standards)', () => {
  it(
    'enforces bi-temporal facts, episode & tool-call provenance, vector hybrid recall, and hands-free due reminder claiming',
    { timeout: 20_000 },
    async () => {
      const tempDir = mkdtempSync(join(tmpdir(), 'maya-relate-test-'));
      const rlFile = join(tempDir, 'test-memory.rl');

      try {
        const client = new RelateMemoryClient(rlFile);
        const initialBriefing = client.getBriefing();

        expect(initialBriefing.stats.nodeCount).toBeGreaterThanOrEqual(20);
        expect(initialBriefing.stats.relationshipCount).toBeGreaterThanOrEqual(25);
        expect(initialBriefing.stats.episodeCount).toBeGreaterThanOrEqual(3);
        expect(initialBriefing.stats.toolCallAuditCount).toBeGreaterThanOrEqual(1);
        expect(client.findViolatingFactSlots()).toEqual([]);

        // Bi-temporal audit on seeded supplier/primary-dairy:
        // Valley Fresh Dairy & Bakery became valid on 2026-12-07T00:00:00Z, but was recorded on 2026-12-09T08:15:00Z!
        // On 2026-12-08T12:00:00Z, trueOn = Valley Fresh Dairy & Bakery, while believedOn = Creekstone Dairy Distributors!
        const bitemporalAudit = await client.executeCommand({
          kind: 'query_slot_as_of',
          slot: 'supplier/primary-dairy',
          asOfIso: '2026-12-08T12:00:00.000Z',
        });

        expect(bitemporalAudit.summary).toContain('trueOn="Primary dairy & bakery supplier is Valley Fresh Dairy & Bakery');
        expect(bitemporalAudit.summary).toContain('believedOn="Primary dairy supplier is Creekstone Dairy Distributors');
        expect(bitemporalAudit.matchedFacts.length).toBe(2);

        // Remember a superseding fact with episode provenance
        const supersededRes = await client.executeCommand({
          kind: 'remember_fact',
          slot: 'supplier/primary-dairy',
          topic: 'Suppliers',
          text: 'Switched dairy deliveries to Ridgecrest Farms every Monday and Thursday at 7:00 AM.',
          episodeKind: 'voice_turn',
          evidenceText: 'Owner said over voice: switch dairy to Ridgecrest Farms Mon & Thu 7 AM',
        });

        expect(supersededRes.matchedFacts[0]?.supersededText).toContain('Valley Fresh Dairy & Bakery');
        expect(client.findViolatingFactSlots()).toEqual([]);

        // Log a shift note that triggers a due reminder in 5 seconds, then claim it proactively
        await client.executeCommand({
          kind: 'log_note',
          topic: 'Kitchen',
          severity: 'urgent',
          text: 'Walk-in cooler #1 condenser reading 43°F after lunch rush.',
          followUpReminderText: 'Call Arctic HVAC tech about walk-in cooler #1 condenser.',
          followUpDueText: 'in 5 seconds',
        });

        const futureCheck = new Date(Date.now() + 10_000);
        const claimed = await client.claimDueReminders(futureCheck);
        expect(claimed.length).toBe(1);
        expect(claimed[0]?.spokenPrompt).toContain(
          'Hey, not to scare you, but you said I should remind you about something: Call Arctic HVAC tech about walk-in cooler #1 condenser.',
        );
        expect(claimed[0]?.spokenPrompt).toContain('Walk-in cooler #1 condenser reading 43°F');

        // Second poll must NOT re-fire an already-spoken reminder
        const secondPoll = await client.claimDueReminders(futureCheck);
        expect(secondPoll.length).toBe(0);

        // Upsert a VIP guest allergy and close cleanly
        await client.executeCommand({
          kind: 'upsert_guest',
          name: 'Amara Okafor',
          allergies: 'Celiac — strict gluten-free prep',
          preferences: 'Patio table #2, Matcha Cold Foam with oat milk',
          vipTier: 'vip',
        });

        client.close();

        // Reopen the exact same .rl file to verify durability across restarts
        const reopened = new RelateMemoryClient(rlFile);

        const searchRes = await reopened.executeCommand({
          kind: 'search_memory',
          query: 'gluten',
        });

        expect(searchRes.matchedGuests.some((g) => g.name === 'Amara Okafor')).toBe(true);

        const dairySearch = await reopened.executeCommand({
          kind: 'search_memory',
          query: 'dairy milk delivery distributor',
        });

        expect(
          dairySearch.matchedFacts.some((f) => f.text.includes('Ridgecrest Farms')),
        ).toBe(true);

        reopened.close();
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    },
  );
});
