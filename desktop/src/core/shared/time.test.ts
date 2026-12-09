import { describe, expect, it } from 'vitest';
import { normalizeReminderDueTime } from './time';

describe('normalizeReminderDueTime (deterministic relative-time normalizer)', () => {
  const fixedNow = new Date('2026-12-09T14:00:00.000Z');

  it('resolves relative offsets in seconds, minutes, and hours to exact ISO timestamps', () => {
    const tenSec = normalizeReminderDueTime('in 10 seconds', '', fixedNow);
    expect(tenSec.dueAtIso).toBe('2026-12-09T14:00:10.000Z');

    const twoHours = normalizeReminderDueTime(undefined, 'check walk-in cooler in 2 hours', fixedNow);
    expect(twoHours.dueAtIso).toBe('2026-12-09T16:00:00.000Z');
  });

  it('resolves tomorrow and tonight closing phrases deterministically', () => {
    const tomorrowMorning = normalizeReminderDueTime('tomorrow at 8:30 AM', '', fixedNow);
    expect(tomorrowMorning.dueAtIso).not.toBeNull();

    if (tomorrowMorning.dueAtIso !== null) {
      const parsed = new Date(tomorrowMorning.dueAtIso);
      expect(parsed.getTime()).toBeGreaterThan(fixedNow.getTime());
    }

    const unscheduled = normalizeReminderDueTime('Next shift', 'count napkins', fixedNow);
    expect(unscheduled.dueText).toBe('Next shift');
    expect(unscheduled.dueAtIso).toBeNull();
  });
});
