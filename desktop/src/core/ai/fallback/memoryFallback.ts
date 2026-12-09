import type { MemoryCommand } from '@pos/shared/memory';
import { deriveFactSlot, inferMemoryTopic } from '../memoryHeuristics';
import { invokeTool, type FallbackContext } from './types';

async function handleRememberFact(ctx: FallbackContext): Promise<string | null> {
  const rememberMatch =
    /^(?:please\s+)?(?:remember|memorize|save\s+to\s+memory|keep\s+in\s+mind)(?:\s+that)?\s*:?\s+(.+)/i.exec(
      ctx.text,
    );

  if (rememberMatch?.[1] === undefined) return null;

  const factBody = rememberMatch[1].trim();
  const topic = inferMemoryTopic(ctx.lower);
  const slot = deriveFactSlot(topic, factBody);

  const saved = await invokeTool(ctx.tools.rememberBusinessFact, {
    slot,
    text: factBody,
    topic,
  });

  if (saved?.ok !== true) return null;

  const supersededNote =
    saved.supersededText !== null
      ? `\n- **Superseded prior fact (\`[:SUPERSEDES]\`):** *"${saved.supersededText}"*`
      : '';

  return [
    `Saved to your persistent **Relate** knowledge graph (\`./data/memory.rl\`):`,
    `- **Fact:** ${saved.text}`,
    `- **Topic:** \`${saved.topic}\` · **Slot:** \`${saved.slot}\`${supersededNote}`,
    `- **Graph State:** ${String(saved.graphNodes)} nodes · ${String(saved.graphRelationships)} relationships`,
  ].join('\n');
}

async function handleLogShiftNote(ctx: FallbackContext): Promise<string | null> {
  const noteMatch =
    /^(?:please\s+)?(?:log|record|add)\s+(?:a\s+)?(?:shift\s+|handoff\s+)?note\s*:?\s+(.+)/i.exec(
      ctx.text,
    );

  if (noteMatch?.[1] === undefined) return null;

  const noteText = noteMatch[1].trim();
  const topic = inferMemoryTopic(ctx.lower);

  const severity: 'urgent' | 'warning' | 'info' = /\b(?:urgent|broken|leak|critical)\b/i.test(
    noteText,
  )
    ? 'urgent'
    : /\b(?:short|late|issue|warn|hot|drop)\b/i.test(noteText)
      ? 'warning'
      : 'info';

  const logged = await invokeTool(ctx.tools.logShiftNote, {
    text: noteText,
    topic,
    severity,
  });

  if (logged?.ok !== true) return null;

  return `Logged shift note into **Relate** (\`./data/memory.rl\` → \`(:Staff)-[:LOGGED]->(:Note)-[:ABOUT]->(:Topic {name: '${topic}'})\`):\n- "${noteText}"`;
}

async function handleMemoryReminders(ctx: FallbackContext): Promise<string | null> {
  const completeRemMatch =
    /^(?:please\s+)?(?:complete|finish|check\s+off|done\s+with)\s+reminder\s*:?\s+(.+)/i.exec(
      ctx.text,
    );

  if (completeRemMatch?.[1] !== undefined) {
    const res = await invokeTool(ctx.tools.manageMemoryReminders, {
      action: 'complete',
      textOrQuery: completeRemMatch[1].trim(),
    });

    return res?.summary ?? 'Checked Relate reminders.';
  }

  const createRemMatch =
    /^(?:please\s+)?remind\s+(?:me|us|staff|kitchen)\s+(?:(tomorrow[^,]*?|tonight[^,]*?|right\s+now|at\s+[\d:apm\s]+|in\s+\d+(?:\.\d+)?\s+\w+)\s+)?to\s+(.+)/i.exec(
      ctx.text,
    );

  if (createRemMatch?.[2] === undefined) return null;

  const rawBody = createRemMatch[2].trim();

  const trailingTime =
    /\s+\b(in\s+\d+(?:\.\d+)?\s*(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?)|tomorrow(?:\s+at\s+[\d:apm\s]+)?|tonight(?:\s+at\s+[\d:apm\s]+)?|at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)|right\s+now)[.!?]*$/i.exec(
      rawBody,
    );

  const dueText = createRemMatch[1]?.trim() ?? trailingTime?.[1]?.trim() ?? 'Next shift';

  const remText =
    createRemMatch[1] === undefined && trailingTime !== null
      ? rawBody.slice(0, trailingTime.index).trim()
      : rawBody.replace(/[.!?]+$/, '').trim();

  const topic = inferMemoryTopic(ctx.lower);

  const res = await invokeTool(ctx.tools.manageMemoryReminders, {
    action: 'create',
    textOrQuery: remText,
    topic,
    dueText,
    priority: /\b(?:urgent|asap|high)\b/i.test(ctx.lower) ? 'high' : 'medium',
  });

  return res?.summary ?? `Created reminder "${remText}" in Relate.`;
}

async function handleUpsertGuest(ctx: FallbackContext): Promise<string | null> {
  const guestSaveMatch =
    /^(?:save|add|update)\s+guest\s+([a-z][a-z\s'-]+?)\s*[:,-]\s*(.+)/i.exec(ctx.text);

  if (guestSaveMatch?.[1] === undefined || guestSaveMatch[2] === undefined) return null;

  const gName = guestSaveMatch[1].trim();
  const details = guestSaveMatch[2].trim();
  const isAllergy = /\ballerg|intoleran|celiac|gluten|peanut|shellfish|dairy\b/i.test(details);

  const guestCommand: Extract<MemoryCommand, { kind: 'upsert_guest' }> = {
    kind: 'upsert_guest',
    name: gName,
    vipTier: /\bvip\b/i.test(details) ? 'vip' : 'regular',
  };

  if (isAllergy) {
    guestCommand.allergies = details;
  } else {
    guestCommand.preferences = details;
  }

  const res = await invokeTool(ctx.tools.upsertGuestMemory, guestCommand);

  return res?.summary ?? `Updated guest ${gName} in Relate.`;
}

async function handleRecallBriefing(ctx: FallbackContext): Promise<string | null> {
  const isFullBriefing =
    /\b(?:shift\s+briefing|handoff\s+briefing|connected\s+memory|what\s+do\s+you\s+remember|memory\s+graph|relate\s+graph|business\s+memory)\b/i.test(
      ctx.lower,
    );

  const entityRecallMatch =
    /\b(?:who\s+is|guest\s+memory\s+for|allergies?\s+for|preferences?\s+for|what\s+about|supplier\s+info\s+for|tell\s+me\s+about)\s+([a-z][a-z0-9\s'-]+?)[?.!]*$/i.exec(
      ctx.text,
    );

  if (!isFullBriefing && entityRecallMatch?.[1] === undefined) return null;

  const searchQ = isFullBriefing ? undefined : entityRecallMatch?.[1]?.trim();

  const mem = await invokeTool(
    ctx.tools.recallConnectedMemory,
    searchQ !== undefined ? { query: searchQ } : {},
  );

  if (mem?.ok !== true) return null;

  const factBullets = mem.facts
    .slice(0, 6)
    .map(
      (f) =>
        `- **[${f.topic}]** ${f.text}${f.supersededText !== null ? ` *(superseded: "${f.supersededText}")*` : ''}`,
    )
    .join('\n');

  const remBullets = mem.openReminders
    .slice(0, 5)
    .map(
      (r) =>
        `- **[${r.priority.toUpperCase()} · ${r.dueText}]** ${r.text}${r.triggeredByNote !== null ? ` *(triggered by note: "${r.triggeredByNote}")*` : ''}`,
    )
    .join('\n');

  const guestBullets = mem.guests
    .slice(0, 4)
    .map(
      (g) =>
        `- **${g.name}** (\`${g.vipTier}\`) — **Allergies:** ${g.allergies} · **Preferences:** ${g.preferences}${g.recoveryContext !== '' ? ` · *Recovery:* ${g.recoveryContext}` : ''}`,
    )
    .join('\n');

  const supBullets = mem.suppliers
    .slice(0, 4)
    .map((s) => `- **${s.name}** (${s.category}) — ${s.schedule} · ${s.notes}`)
    .join('\n');

  return [
    `### Connected Memory Briefing (\`./data/memory.rl\` — ${String(mem.stats.nodeCount)} nodes, ${String(mem.stats.relationshipCount)} relationships)`,
    factBullets !== '' ? `**Remembered Business & Owner Context**\n${factBullets}` : '',
    remBullets !== '' ? `**Open Shift Reminders & Causal Triggers**\n${remBullets}` : '',
    guestBullets !== '' ? `**VIP & Regular Guest Memory**\n${guestBullets}` : '',
    searchQ !== undefined && supBullets !== '' ? `**Connected Suppliers**\n${supBullets}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export async function handleMemoryFallback(ctx: FallbackContext): Promise<string | null> {
  if (ctx.relateMemory === undefined) return null;

  const subHandlers = [
    handleRememberFact,
    handleLogShiftNote,
    handleMemoryReminders,
    handleUpsertGuest,
    handleRecallBriefing,
  ];

  for (const handler of subHandlers) {
    const reply = await handler(ctx);

    if (reply !== null) return reply;
  }

  return null;
}
