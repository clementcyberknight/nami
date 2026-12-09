/**
 * Pure deterministic relative-time normalizer (`AGENTS.md §4` & `§8.C`).
 * Resolves spoken or typed time phrases ("in 10 seconds", "in 2 hours",
 * "at 8:30 PM", "tonight's closing", "tomorrow at 9 AM") into an exact ISO-8601
 * UTC timestamp so Relate `:Reminder` nodes can trigger proactive spoken alerts.
 */
export interface NormalizedDueTime {
  readonly dueText: string;
  readonly dueAtIso: string | null;
}

function applyClockTime(
  base: Date,
  hour12Or24: number,
  minute: number,
  meridiem: string | undefined,
): Date {
  let hours = hour12Or24;
  const mer = meridiem?.trim().toLowerCase();

  if (mer === 'pm' && hours < 12) {
    hours += 12;
  } else if (mer === 'am' && hours === 12) {
    hours = 0;
  }

  const result = new Date(base.getTime());
  result.setHours(hours, minute, 0, 0);

  return result;
}

export function normalizeReminderDueTime(
  rawDueText: string | undefined,
  fullReminderContext = '',
  now: Date = new Date(),
): NormalizedDueTime {
  const raw = (rawDueText ?? '').trim();
  const combined = `${raw} ${fullReminderContext}`.trim();
  const lower = combined.toLowerCase();

  // 1. Explicit ISO timestamp passed directly
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(raw)) {
    const parsed = new Date(raw);

    if (!Number.isNaN(parsed.getTime())) {
      return {
        dueText: raw,
        dueAtIso: parsed.toISOString(),
      };
    }
  }

  // 2. "right now" / "immediately"
  if (/\b(?:right\s+now|immediately)\b/.test(lower)) {
    const target = new Date(now.getTime() + 2_000);

    return {
      dueText: raw !== '' ? raw : 'Right now',
      dueAtIso: target.toISOString(),
    };
  }

  // 3. Relative offset: "in 10 seconds", "in 2 minutes", "in 3 hours", "in 1 day"
  const relativeMatch =
    /\bin\s+(\d+(?:\.\d+)?)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d)\b/i.exec(
      combined,
    );

  if (relativeMatch?.[1] !== undefined && relativeMatch[2] !== undefined) {
    const amount = Number(relativeMatch[1]);
    const unit = relativeMatch[2].toLowerCase();

    if (Number.isFinite(amount) && amount > 0) {
      const multiplierMs = unit.startsWith('s')
        ? 1_000
        : unit.startsWith('m')
          ? 60_000
          : unit.startsWith('h')
            ? 3_600_000
            : 86_400_000;

      const target = new Date(now.getTime() + Math.round(amount * multiplierMs));
      const label = raw !== '' ? raw : `In ${String(amount)} ${relativeMatch[2]}`;

      return {
        dueText: label,
        dueAtIso: target.toISOString(),
      };
    }
  }

  // 4. "tomorrow [at HH:MM AM/PM | morning | afternoon | evening | closing]"
  if (/\btomorrow\b/.test(lower)) {
    const tomorrow = new Date(now.getTime());
    tomorrow.setDate(tomorrow.getDate() + 1);
    const clock = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i.exec(combined);

    if (clock?.[1] !== undefined) {
      const target = applyClockTime(
        tomorrow,
        Number(clock[1]),
        Number(clock[2] ?? '0'),
        clock[3],
      );

      return {
        dueText: raw !== '' ? raw : `Tomorrow ${clock[0]}`,
        dueAtIso: target.toISOString(),
      };
    }

    const defaultHour = /\b(?:closing|night|evening)\b/.test(lower)
      ? 21
      : /\bafternoon\b/.test(lower)
        ? 14
        : 9;

    tomorrow.setHours(defaultHour, 0, 0, 0);

    return {
      dueText: raw !== '' ? raw : 'Tomorrow 9:00 AM',
      dueAtIso: tomorrow.toISOString(),
    };
  }

  // 5. "tonight's closing" / "tonight [at HH:MM PM]" / "closing"
  if (/\b(?:tonight|closing)\b/.test(lower)) {
    const clock = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i.exec(combined);

    const target =
      clock?.[1] !== undefined
        ? applyClockTime(now, Number(clock[1]), Number(clock[2] ?? '0'), clock[3] ?? 'pm')
        : applyClockTime(now, 22, 0, undefined);

    if (target.getTime() <= now.getTime()) {
      target.setDate(target.getDate() + 1);
    }

    return {
      dueText: raw !== '' ? raw : 'Tonight 10:00 PM',
      dueAtIso: target.toISOString(),
    };
  }

  // 6. Same-day clock time: "at 4:30 PM", "8:00 am", "17:45"
  const hhmmClock = /\b(?:at\s+)?(\d{1,2}):(\d{2})\s*(am|pm)?\b/i.exec(combined);
  const hMerClock = hhmmClock === null ? /\b(?:at\s+)?(\d{1,2})\s*(am|pm)\b/i.exec(combined) : null;
  const hourStr = hhmmClock?.[1] ?? hMerClock?.[1];

  if (hourStr !== undefined) {
    const hour = Number(hourStr);
    const minute = hhmmClock?.[2] !== undefined ? Number(hhmmClock[2]) : 0;
    const mer = hhmmClock?.[3] ?? hMerClock?.[2];
    const matchedPhrase = (hhmmClock?.[0] ?? hMerClock?.[0] ?? '').trim();

    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      const target = applyClockTime(now, hour, minute, mer);

      if (target.getTime() <= now.getTime()) {
        target.setDate(target.getDate() + 1);
      }

      return {
        dueText: raw !== '' ? raw : matchedPhrase,
        dueAtIso: target.toISOString(),
      };
    }
  }

  return {
    dueText: raw !== '' ? raw : 'Next shift',
    dueAtIso: null,
  };
}
