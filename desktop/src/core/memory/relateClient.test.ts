import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RelateMemoryClient } from './relateClient';

describe('RelateMemoryClient (embedded @relate/relate single-file graph)', () => {
  it(
    'seeds connected restaurant context, supersedes facts with provenance, and persists across restarts',
    { timeout: 15_000 },
    async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'maya-relate-test-'));
    const rlFile = join(tempDir, 'test-memory.rl');

    try {
      const client = new RelateMemoryClient(rlFile);
      const initialBriefing = client.getBriefing();

      expect(initialBriefing.stats.nodeCount).toBeGreaterThanOrEqual(15);
      expect(initialBriefing.stats.relationshipCount).toBeGreaterThanOrEqual(15);
      expect(initialBriefing.facts.some((f) => f.supersededText !== null)).toBe(true);
      expect(initialBriefing.openReminders.some((r) => r.triggeredByNote !== null)).toBe(true);
      expect(initialBriefing.guests.some((g) => g.name === 'Sarah Jenkins')).toBe(true);

      // Sync owner & business
      await client.executeCommand({
        kind: 'sync_owner_business',
        businessName: 'Tablue Bistro',
        ownerName: 'Brain',
        revenueRange: '$50k – $150k / mo',
        teamSize: '10 staff',
      });

      // Remember a superseding fact in the existing supplier/primary-protein slot
      const supersededRes = await client.executeCommand({
        kind: 'remember_fact',
        slot: 'supplier/primary-protein',
        topic: 'Suppliers',
        text: 'Switched protein deliveries to Ridgecrest Farms every Monday and Thursday at 7:00 AM.',
      });
      expect(supersededRes.matchedFacts[0]?.supersededText).toContain('Hudson Valley Farms');

      // Log a note that triggers an open reminder
      await client.executeCommand({
        kind: 'log_note',
        topic: 'Kitchen',
        severity: 'urgent',
        text: 'Walk-in cooler #1 condenser reading 43°F after lunch rush.',
        supplierName: 'Arctic HVAC',
        followUpReminderText: 'Confirm Arctic HVAC technician arrival by 5:00 PM',
        followUpDueText: 'Today 5:00 PM',
      });

      // Upsert a regular guest with allergy context
      await client.executeCommand({
        kind: 'upsert_guest',
        name: 'Amara Okafor',
        allergies: 'Celiac / strict gluten-free',
        preferences: 'Sparkling Yuzu and Little Gem Caesar no croutons',
        vipTier: 'vip',
      });

      client.close();

      // Re-open the same single-file .rl store to verify durability across restarts
      const reopened = new RelateMemoryClient(rlFile);
      const afterRestart = reopened.getBriefing();

      expect(afterRestart.businessName).toBe('Tablue Bistro');
      expect(afterRestart.ownerName).toBe('Brain');
      expect(
        afterRestart.facts.some((f) => f.text.includes('Ridgecrest Farms') && f.supersededText !== null),
      ).toBe(true);

      const searchRes = await reopened.executeCommand({
        kind: 'search_memory',
        query: 'gluten',
      });
      expect(searchRes.matchedGuests.some((g) => g.name === 'Amara Okafor')).toBe(true);

      const coolerSearch = await reopened.executeCommand({
        kind: 'search_memory',
        query: 'Arctic HVAC',
      });
      expect(coolerSearch.matchedNotes.some((n) => n.text.includes('Walk-in cooler'))).toBe(true);

      reopened.close();
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
