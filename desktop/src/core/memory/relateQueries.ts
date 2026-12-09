import type {
  MemoryBriefing,
  MemoryCommand,
  MemoryCommandResult,
  MemoryFact,
  MemoryGraphStats,
  MemoryGuest,
  MemoryNote,
  MemoryReminder,
  MemorySupplier,
} from '@pos/shared/memory';
import { createCoreLogger, describeCoreError } from '../logger';
import { computeSemanticVector16 } from './semanticVector';
import {
  FACT_RETURN_PROJECTION,
  GUEST_RETURN_PROJECTION,
  NOTE_RETURN_PROJECTION,
  REMINDER_RETURN_PROJECTION,
  SUPPLIER_RETURN_PROJECTION,
  mapFactRow,
  mapGuestRow,
  mapNoteRow,
  mapReminderRow,
  mapSupplierRow,
  readInt,
  readNullableStr,
  readStr,
  readStrArray,
  type RelateQueryRunner,
} from './relateRowMappers';

const logger = createCoreLogger('relate-memory-queries');

export type QuerySlotAsOfCommand = Extract<MemoryCommand, { kind: 'query_slot_as_of' }>;

export type SearchMemoryCommand = Extract<MemoryCommand, { kind: 'search_memory' }>;

export function getStats(runner: RelateQueryRunner): MemoryGraphStats {
  const nodeRow = runner.query('MATCH (n) RETURN count(n) AS c')[0];
  const relRow = runner.query('MATCH ()-[r]->() RETURN count(r) AS c')[0];
  const factRow = runner.query('MATCH (f:Fact) WHERE f.closedAt IS NULL RETURN count(f) AS c')[0];
  const remRow = runner.query("MATCH (r:Reminder {status: 'open'}) RETURN count(r) AS c")[0];
  const guestRow = runner.query('MATCH (g:Guest) RETURN count(g) AS c')[0];
  const noteRow = runner.query('MATCH (n:Note) RETURN count(n) AS c')[0];
  const epRow = runner.query('MATCH (ep:Episode) RETURN count(ep) AS c')[0];
  const callRow = runner.query('MATCH (c:ToolCall) RETURN count(c) AS c')[0];

  return {
    storePath: runner.storePath,
    mode: 'single_file',
    nodeCount: nodeRow !== undefined ? readInt(nodeRow, 'c') : 0,
    relationshipCount: relRow !== undefined ? readInt(relRow, 'c') : 0,
    activeFactCount: factRow !== undefined ? readInt(factRow, 'c') : 0,
    openReminderCount: remRow !== undefined ? readInt(remRow, 'c') : 0,
    guestCount: guestRow !== undefined ? readInt(guestRow, 'c') : 0,
    noteCount: noteRow !== undefined ? readInt(noteRow, 'c') : 0,
    episodeCount: epRow !== undefined ? readInt(epRow, 'c') : 0,
    toolCallAuditCount: callRow !== undefined ? readInt(callRow, 'c') : 0,
  };
}

/**
 * Verifies the official `relatedb.ai` single-active-fact-per-slot invariant:
 * `MATCH (f:Fact) WHERE f.closedAt IS NULL WITH f.slot AS slot, count(*) AS current WHERE current > 1`
 */
export function findViolatingFactSlots(runner: RelateQueryRunner): string[] {
  const rows = runner.query(
    `MATCH (f:Fact)
     WHERE f.closedAt IS NULL
     WITH f.slot AS slot, count(*) AS current
     WHERE current > 1
     RETURN slot`,
  );

  return rows.map((r) => readStr(r, 'slot')).filter((s) => s !== '');
}

export function queryActiveFacts(runner: RelateQueryRunner, limit = 15): MemoryFact[] {
  const rows = runner.query(
    `MATCH (f:Fact)
     WHERE f.closedAt IS NULL
     OPTIONAL MATCH (f)-[:ABOUT]->(t:Topic)
     OPTIONAL MATCH (s:Staff)-[:LOGGED]->(f)
     OPTIONAL MATCH (f)-[:FROM]->(ep:Episode)
     OPTIONAL MATCH (f)-[:SUPERSEDES]->(prev:Fact)
     RETURN ${FACT_RETURN_PROJECTION}
     ORDER BY f.recordedAt DESC
     LIMIT $limit`,
    { limit },
  );

  return rows.map((row) => mapFactRow(row));
}

export function queryOpenReminders(runner: RelateQueryRunner, limit = 12): MemoryReminder[] {
  const rows = runner.query(
    `MATCH (r:Reminder {status: 'open'})
     OPTIONAL MATCH (r)-[:ABOUT]->(t:Topic)
     OPTIONAL MATCH (r)-[:ASSIGNED_TO]->(assignee:Staff)
     OPTIONAL MATCH (cause:Note)-[:TRIGGERS]->(r)
     RETURN ${REMINDER_RETURN_PROJECTION}
     ORDER BY r.createdAt DESC
     LIMIT $limit`,
    { limit },
  );

  return rows.map((row) =>
    mapReminderRow(row, {
      dueFallback: 'Upcoming shift',
      defaultPriority: 'medium',
      statusOverride: 'open',
    }),
  );
}

export function queryRecentNotes(runner: RelateQueryRunner, limit = 10): MemoryNote[] {
  const rows = runner.query(
    `MATCH (n:Note)
     OPTIONAL MATCH (n)-[:ABOUT]->(t:Topic)
     OPTIONAL MATCH (s:Staff)-[:LOGGED]->(n)
     RETURN ${NOTE_RETURN_PROJECTION}
     ORDER BY n.createdAt DESC
     LIMIT $limit`,
    { limit },
  );

  return rows.map((row) => mapNoteRow(row));
}

export function queryGuests(runner: RelateQueryRunner, limit = 12): MemoryGuest[] {
  const rows = runner.query(
    `MATCH (g:Guest)
     RETURN ${GUEST_RETURN_PROJECTION}
     ORDER BY g.updatedAt DESC
     LIMIT $limit`,
    { limit },
  );

  return rows.map((row) => mapGuestRow(row));
}

export function querySuppliers(runner: RelateQueryRunner, limit = 12): MemorySupplier[] {
  const rows = runner.query(
    `MATCH (s:Supplier)
     RETURN ${SUPPLIER_RETURN_PROJECTION}
     ORDER BY s.name ASC
     LIMIT $limit`,
    { limit },
  );

  return rows.map((row) => mapSupplierRow(row));
}

export function getBriefing(runner: RelateQueryRunner): MemoryBriefing {
  const bizRow = runner.query(
    `OPTIONAL MATCH (owner:Staff {key: 'owner'})-[:OWNS]->(b:Business {key: 'primary'})
     RETURN b.name AS businessName, b.revenueRange AS revenueRange,
            b.teamSize AS teamSize, owner.name AS ownerName
     LIMIT 1`,
  )[0];

  return {
    businessName: bizRow !== undefined ? readNullableStr(bizRow, 'businessName') : null,
    ownerName: bizRow !== undefined ? readNullableStr(bizRow, 'ownerName') : null,
    revenueRange: bizRow !== undefined ? readNullableStr(bizRow, 'revenueRange') : null,
    teamSize: bizRow !== undefined ? readNullableStr(bizRow, 'teamSize') : null,
    stats: getStats(runner),
    facts: queryActiveFacts(runner, 15),
    openReminders: queryOpenReminders(runner, 10),
    recentNotes: queryRecentNotes(runner, 8),
    guests: queryGuests(runner, 10),
    suppliers: querySuppliers(runner, 10),
  };
}

export function emptyMatchEnvelope(
  runner: RelateQueryRunner,
  summary: string,
  ok = true,
): MemoryCommandResult {
  return {
    ok,
    summary,
    briefing: getBriefing(runner),
    matchedFacts: [],
    matchedNotes: [],
    matchedReminders: [],
    matchedGuests: [],
    matchedSuppliers: [],
  };
}

export function executeQuerySlotAsOf(
  runner: RelateQueryRunner,
  command: QuerySlotAsOfCommand,
): MemoryCommandResult {
  // Canonical bi-temporal query (`bitemporal.md`): what was true on T vs what Maya believed on T
  const slot = command.slot.trim().toLowerCase();

  const asOfRow = runner.query(
    `MATCH (f:Fact {slot: $slot})
     WITH datetime($on) AS t, collect(f) AS facts
     RETURN [x IN facts WHERE x.validFrom <= t AND (x.validTo IS NULL OR t < x.validTo) | x.text] AS trueOn,
            [x IN facts WHERE x.recordedAt <= t AND (x.closedAt IS NULL OR t < x.closedAt) | x.text] AS believedOn`,
    { slot, on: command.asOfIso },
  )[0];

  const trueOn = asOfRow !== undefined ? readStrArray(asOfRow, 'trueOn') : [];
  const believedOn = asOfRow !== undefined ? readStrArray(asOfRow, 'believedOn') : [];

  const lineageRows = runner.query(
    `MATCH (cur:Fact {slot: $slot})
     WHERE cur.closedAt IS NULL
     MATCH p = (cur)-[:SUPERSEDES]->{0,10}(old:Fact)
     OPTIONAL MATCH (old)-[:ABOUT]->(t:Topic)
     OPTIONAL MATCH (s:Staff)-[:LOGGED]->(old)
     OPTIONAL MATCH (old)-[:FROM]->(ep:Episode)
     RETURN old.id AS id, old.slot AS slot, old.text AS text,
            coalesce(t.name, 'BusinessProfile') AS topic,
            coalesce(s.name, 'Owner') AS loggedBy,
            toString(old.recordedAt) AS recordedAt,
            toString(old.validFrom) AS validFrom,
            CASE WHEN old.validTo IS NULL THEN null ELSE toString(old.validTo) END AS validTo,
            null AS supersededText,
            [] AS supersedesHistory,
            COLLECT { MATCH (old)-[:ABOUT]->(e:Entity) WHERE e.name IS NOT NULL RETURN e.name } AS aboutEntities,
            ep.kind AS episodeKind,
            ep.text AS evidenceText,
            length(p) AS stepsBack
     ORDER BY stepsBack ASC`,
    { slot },
  );

  const matchedFacts = lineageRows.map((r) => mapFactRow(r));
  const trueLabel = trueOn[0] ?? 'none';
  const believedLabel = believedOn[0] ?? 'none';

  return {
    ok: true,
    summary: `Bi-temporal audit for slot "${slot}" as of ${command.asOfIso}: trueOn="${trueLabel}" | believedOn="${believedLabel}".`,
    briefing: getBriefing(runner),
    matchedFacts,
    matchedNotes: [],
    matchedReminders: [],
    matchedGuests: [],
    matchedSuppliers: [],
  };
}

/**
 * Hybrid Recall (`model-agent-memory.md` + `hybrid-recall`):
 * 1. `FULLTEXT INDEX fact_ft` lexical BM25 match
 * 2. `VECTOR INDEX fact_embedding` with in-index `WHERE f.closedAt IS NULL` filter (score >= 0.72)
 * 3. Multi-hop `:Entity` / `:Topic` Cypher traversal
 */
function searchFactsHybrid(
  runner: RelateQueryRunner,
  rawQuery: string,
  lowerNeedle: string,
  limit: number,
): MemoryFact[] {
  const byId = new Map<string, MemoryFact>();

  try {
    const ftRows = runner.query(
      `MATCH (f:Fact)
       SEARCH f IN (FULLTEXT INDEX fact_ft FOR $q LIMIT $limit) SCORE AS score
       WHERE f.closedAt IS NULL
       OPTIONAL MATCH (f)-[:ABOUT]->(t:Topic)
       OPTIONAL MATCH (s:Staff)-[:LOGGED]->(f)
       OPTIONAL MATCH (f)-[:FROM]->(ep:Episode)
       OPTIONAL MATCH (f)-[:SUPERSEDES]->(prev:Fact)
       RETURN ${FACT_RETURN_PROJECTION}
       ORDER BY score DESC`,
      { q: rawQuery, limit },
    );

    for (const row of ftRows) {
      const fact = mapFactRow(row);
      byId.set(fact.id, fact);
    }
  } catch (err: unknown) {
    logger.debug(
      'Full-text fact search fell back to vector + Cypher traversal',
      describeCoreError(err),
    );
  }

  try {
    const qVec = computeSemanticVector16(rawQuery);

    const vecRows = runner.query(
      `MATCH (f:Fact)
       SEARCH f IN (VECTOR INDEX fact_embedding FOR $vector WHERE f.closedAt IS NULL LIMIT $limit) SCORE AS score
       WHERE score >= 0.72
       OPTIONAL MATCH (f)-[:ABOUT]->(t:Topic)
       OPTIONAL MATCH (s:Staff)-[:LOGGED]->(f)
       OPTIONAL MATCH (f)-[:FROM]->(ep:Episode)
       OPTIONAL MATCH (f)-[:SUPERSEDES]->(prev:Fact)
       RETURN ${FACT_RETURN_PROJECTION}
       ORDER BY score DESC`,
      { vector: qVec, limit },
    );

    for (const row of vecRows) {
      const fact = mapFactRow(row);

      if (!byId.has(fact.id)) {
        byId.set(fact.id, fact);
      }
    }
  } catch (err: unknown) {
    logger.debug('Vector index fact search skipped', describeCoreError(err));
  }

  const hopRows = runner.query(
    `MATCH (f:Fact)
     WHERE f.closedAt IS NULL
     OPTIONAL MATCH (f)-[:ABOUT]->(t:Topic)
     OPTIONAL MATCH (s:Staff)-[:LOGGED]->(f)
     OPTIONAL MATCH (f)-[:FROM]->(ep:Episode)
     OPTIONAL MATCH (f)-[:SUPERSEDES]->(prev:Fact)
     WHERE toLower(f.text) CONTAINS $needle
        OR toLower(f.slot) CONTAINS $needle
        OR EXISTS { MATCH (f)-[:ABOUT]->(e:Entity) WHERE toLower(coalesce(e.name, '')) CONTAINS $needle }
     RETURN ${FACT_RETURN_PROJECTION}
     ORDER BY f.recordedAt DESC
     LIMIT $limit`,
    { needle: lowerNeedle, limit },
  );

  for (const row of hopRows) {
    const fact = mapFactRow(row);

    if (!byId.has(fact.id)) {
      byId.set(fact.id, fact);
    }
  }

  return [...byId.values()].slice(0, limit);
}

function searchNotes(
  runner: RelateQueryRunner,
  rawQuery: string,
  lowerNeedle: string,
  limit: number,
): MemoryNote[] {
  const byId = new Map<string, MemoryNote>();

  try {
    const ftRows = runner.query(
      `MATCH (n:Note)
       SEARCH n IN (FULLTEXT INDEX note_ft FOR $q LIMIT $limit) SCORE AS score
       OPTIONAL MATCH (n)-[:ABOUT]->(t:Topic)
       OPTIONAL MATCH (s:Staff)-[:LOGGED]->(n)
       RETURN ${NOTE_RETURN_PROJECTION}
       ORDER BY score DESC`,
      { q: rawQuery, limit },
    );

    for (const row of ftRows) {
      const note = mapNoteRow(row);
      byId.set(note.id, note);
    }
  } catch (err: unknown) {
    logger.debug('Full-text note search fell back to Cypher traversal', describeCoreError(err));
  }

  const hopRows = runner.query(
    `MATCH (n:Note)
     OPTIONAL MATCH (n)-[:ABOUT]->(t:Topic)
     OPTIONAL MATCH (s:Staff)-[:LOGGED]->(n)
     WHERE toLower(n.text) CONTAINS $needle
        OR toLower(coalesce(t.name, '')) CONTAINS $needle
        OR EXISTS { MATCH (n)-[:MENTIONS]->(m) WHERE toLower(coalesce(m.name, '')) CONTAINS $needle }
     RETURN ${NOTE_RETURN_PROJECTION}
     ORDER BY n.createdAt DESC
     LIMIT $limit`,
    { needle: lowerNeedle, limit },
  );

  for (const row of hopRows) {
    const note = mapNoteRow(row);

    if (!byId.has(note.id)) {
      byId.set(note.id, note);
    }
  }

  return [...byId.values()].slice(0, limit);
}

function searchGuests(
  runner: RelateQueryRunner,
  rawQuery: string,
  lowerNeedle: string,
  limit: number,
): MemoryGuest[] {
  const byKey = new Map<string, MemoryGuest>();

  try {
    const ftRows = runner.query(
      `MATCH (g:Guest)
       SEARCH g IN (FULLTEXT INDEX guest_ft FOR $q LIMIT $limit) SCORE AS score
       RETURN ${GUEST_RETURN_PROJECTION}
       ORDER BY score DESC`,
      { q: rawQuery, limit },
    );

    for (const row of ftRows) {
      const guest = mapGuestRow(row);
      byKey.set(guest.key, guest);
    }
  } catch (err: unknown) {
    logger.debug('Full-text guest search fell back to Cypher substring match', describeCoreError(err));
  }

  const subRows = runner.query(
    `MATCH (g:Guest)
     WHERE toLower(g.name) CONTAINS $needle
        OR toLower(g.allergies) CONTAINS $needle
        OR toLower(g.preferences) CONTAINS $needle
     RETURN ${GUEST_RETURN_PROJECTION}
     LIMIT $limit`,
    { needle: lowerNeedle, limit },
  );

  for (const row of subRows) {
    const guest = mapGuestRow(row);

    if (!byKey.has(guest.key)) {
      byKey.set(guest.key, guest);
    }
  }

  return [...byKey.values()].slice(0, limit);
}

function searchReminders(
  runner: RelateQueryRunner,
  lowerNeedle: string,
  limit: number,
): MemoryReminder[] {
  const rows = runner.query(
    `MATCH (r:Reminder)
     OPTIONAL MATCH (r)-[:ABOUT]->(t:Topic)
     OPTIONAL MATCH (r)-[:ASSIGNED_TO]->(assignee:Staff)
     OPTIONAL MATCH (cause:Note)-[:TRIGGERS]->(r)
     WHERE toLower(r.text) CONTAINS $needle
        OR toLower(coalesce(t.name, '')) CONTAINS $needle
        OR toLower(coalesce(cause.text, '')) CONTAINS $needle
     RETURN ${REMINDER_RETURN_PROJECTION}
     ORDER BY r.createdAt DESC
     LIMIT $limit`,
    { needle: lowerNeedle, limit },
  );

  return rows.map((row) => mapReminderRow(row, { defaultPriority: 'medium' }));
}

function searchSuppliers(
  runner: RelateQueryRunner,
  lowerNeedle: string,
  limit: number,
): MemorySupplier[] {
  const rows = runner.query(
    `MATCH (s:Supplier)
     WHERE toLower(s.name) CONTAINS $needle
        OR toLower(s.category) CONTAINS $needle
        OR toLower(s.notes) CONTAINS $needle
     RETURN ${SUPPLIER_RETURN_PROJECTION}
     LIMIT $limit`,
    { needle: lowerNeedle, limit },
  );

  return rows.map((row) => mapSupplierRow(row));
}

export function executeSearchMemory(
  runner: RelateQueryRunner,
  command: SearchMemoryCommand,
): MemoryCommandResult {
  const limit = command.limit ?? 8;
  const rawQuery = command.query.trim();
  const lowerNeedle = rawQuery.toLowerCase();

  const matchedFacts = searchFactsHybrid(runner, rawQuery, lowerNeedle, limit);
  const matchedNotes = searchNotes(runner, rawQuery, lowerNeedle, limit);
  const matchedGuests = searchGuests(runner, rawQuery, lowerNeedle, limit);
  const matchedReminders = searchReminders(runner, lowerNeedle, limit);
  const matchedSuppliers = searchSuppliers(runner, lowerNeedle, limit);

  const totalHits =
    matchedFacts.length +
    matchedNotes.length +
    matchedGuests.length +
    matchedReminders.length +
    matchedSuppliers.length;

  return {
    ok: true,
    summary:
      totalHits > 0
        ? `Found ${String(totalHits)} connected Relate graph record(s) matching "${rawQuery}".`
        : `No specific graph records matched "${rawQuery}"; returning active shift & business briefing.`,
    briefing: getBriefing(runner),
    matchedFacts,
    matchedNotes,
    matchedReminders,
    matchedGuests,
    matchedSuppliers,
  };
}
