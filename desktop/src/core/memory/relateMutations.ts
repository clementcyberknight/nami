import type {
  MemoryCommand,
  MemoryCommandResult,
  MemoryFact,
  MemoryGuest,
  MemoryNote,
  MemoryReminder,
  MemorySupplier,
  ProactiveReminderEvent,
} from '@pos/shared/memory';
import { normalizeReminderDueTime } from '../shared/time';
import { FACT_VECTOR_DIMENSIONS, computeSemanticVector16 } from './semanticVector';
import {
  GUEST_RETURN_PROJECTION,
  REMINDER_RETURN_PROJECTION,
  SUPPLIER_RETURN_PROJECTION,
  buildProactiveReminderSpeech,
  mapReminderRow,
  readNullableStr,
  readStr,
  slugifyKey,
  toVipTier,
  type RelateMutationRunner,
} from './relateRowMappers';

export type WriteMemoryCommand = Exclude<
  MemoryCommand,
  { kind: 'get_briefing' | 'query_slot_as_of' | 'search_memory' | 'ingest_turn' }
>;

export function claimDueRemindersInTx(
  runner: RelateMutationRunner,
  nowIso: string,
): ProactiveReminderEvent[] {
  const claimedRows = runner.query(
    `MATCH (r:Reminder {status: 'open'})
     WHERE r.dueAt IS NOT NULL AND r.spokenAt IS NULL AND r.dueAt <= datetime($nowIso)
     WITH r ORDER BY r.dueAt ASC LIMIT 5
     SET r.spokenAt = datetime($nowIso)
     WITH r
     OPTIONAL MATCH (r)-[:ABOUT]->(t:Topic)
     OPTIONAL MATCH (r)-[:ASSIGNED_TO]->(assignee:Staff)
     OPTIONAL MATCH (cause:Note)-[:TRIGGERS]->(r)
     RETURN ${REMINDER_RETURN_PROJECTION}`,
    { nowIso },
  );

  if (claimedRows.length === 0) return [];

  const events: ProactiveReminderEvent[] = claimedRows.map((row) => {
    const reminder = mapReminderRow(row, {
      dueFallback: 'Now',
      defaultPriority: 'high',
      defaultCreatedAt: nowIso,
      statusOverride: 'open',
    });

    return {
      reminder,
      spokenPrompt: buildProactiveReminderSpeech(reminder),
    };
  });

  runner.recordToolCallAuditInTx({
    tool: 'proactive_reminder_speak',
    ask: `Claimed ${String(events.length)} due reminder(s) at ${nowIso}`,
    status: 'committed',
    rows: events.length,
    touchedReminderIds: events.map((e) => e.reminder.id),
  });

  return events;
}

function syncOwnerBusiness(
  runner: RelateMutationRunner,
  command: Extract<WriteMemoryCommand, { kind: 'sync_owner_business' }>,
): MemoryCommandResult {
  const now = new Date().toISOString();

  runner.runInTransaction(() => {
    runner.query(
      `MERGE (b:Entity:Business {key: 'primary'})
       SET b.entityKey = 'business:primary',
           b.name = $businessName,
           b.revenueRange = coalesce($revenueRange, b.revenueRange),
           b.teamSize = coalesce($teamSize, b.teamSize),
           b.updatedAt = $now
       MERGE (owner:Entity:Staff {key: 'owner'})
       SET owner.entityKey = 'staff:owner', owner.name = $ownerName, owner.role = 'Owner'
       MERGE (owner)-[:OWNS]->(b)
       MERGE (t:Entity:Topic {name: 'BusinessProfile'})
       SET t.entityKey = 'topic:businessprofile'
       MERGE (b)-[:ABOUT]->(t)`,
      {
        businessName: command.businessName,
        ownerName: command.ownerName,
        revenueRange: command.revenueRange ?? null,
        teamSize: command.teamSize ?? null,
        now,
      },
    );
    runner.recordToolCallAuditInTx({
      tool: 'sync_owner_business',
      ask: `${command.ownerName} · ${command.businessName}`,
      status: 'committed',
      rows: 1,
      touchedEntityKeys: ['business:primary', 'staff:owner'],
    });
  });

  return runner.emptyMatchEnvelope(
    `Synced owner "${command.ownerName}" and business "${command.businessName}" into Relate graph.`,
  );
}

function rememberFact(
  runner: RelateMutationRunner,
  command: Extract<WriteMemoryCommand, { kind: 'remember_fact' }>,
): MemoryCommandResult {
  const now = new Date().toISOString();

  const validFromIso =
    command.validFromIso !== undefined && command.validFromIso !== ''
      ? command.validFromIso
      : now;

  const factId = `fact-${crypto.randomUUID()}`;
  const episodeId = `ep-${crypto.randomUUID()}`;
  const episodeKind = command.episodeKind ?? 'tool_call';

  const evidenceText =
    command.evidenceText !== undefined && command.evidenceText !== ''
      ? command.evidenceText
      : command.text;

  const slot = command.slot.trim().toLowerCase().replace(/\s+/g, '-');
  const staffName = command.loggedBy?.trim() ?? '';
  const staffKey = staffName !== '' ? slugifyKey(staffName) : 'owner';
  const staffEntityKey = `staff:${staffKey}`;
  const topicEntityKey = `topic:${command.topic.toLowerCase()}`;
  const embedding = computeSemanticVector16(`${slot} ${command.text}`);

  const replacedText = runner.runInTransaction(() => {
    const supersededRows = runner.query(
      `MERGE (t:Entity:Topic {name: $topic})
       ON CREATE SET t.entityKey = $topicEntityKey
       SET t.entityKey = coalesce(t.entityKey, $topicEntityKey)
       MERGE (s:Entity:Staff {key: $staffKey})
       ON CREATE SET s.entityKey = $staffEntityKey, s.name = $staffLabel, s.role = 'Staff'
       SET s.entityKey = coalesce(s.entityKey, $staffEntityKey)
       CREATE (ep:Episode {
         id: $episodeId,
         session: $sessionId,
         kind: $episodeKind,
         at: datetime($now),
         text: $evidenceText
       })
       MERGE (ep)-[:MENTIONS]->(t)
       MERGE (ep)-[:MENTIONS]->(s)
       CREATE (fNew:Fact {
         id: $factId,
         slot: $slot,
         text: $text,
         validFrom: datetime($validFromIso),
         validTo: null,
         recordedAt: datetime($now),
         closedAt: null,
         embedding: vector($embedding, ${String(FACT_VECTOR_DIMENSIONS)}, FLOAT32)
       })
       MERGE (fNew)-[:FROM]->(ep)
       MERGE (s)-[:LOGGED]->(fNew)
       MERGE (fNew)-[:ABOUT]->(t)
       WITH fNew
       OPTIONAL MATCH (fOld:Fact)
       WHERE fOld.slot = $slot AND fOld.id <> $factId AND fOld.closedAt IS NULL
       SET fOld.validTo = fNew.validFrom, fOld.closedAt = fNew.recordedAt
       FOREACH (_ IN CASE WHEN fOld IS NOT NULL THEN [1] ELSE [] END |
         MERGE (fNew)-[:SUPERSEDES]->(fOld)
       )
       RETURN fOld.text AS replacedText`,
      {
        topic: command.topic,
        topicEntityKey,
        staffKey,
        staffEntityKey,
        staffLabel: staffName !== '' ? staffName : 'Owner',
        episodeId,
        sessionId: runner.sessionId,
        episodeKind,
        evidenceText,
        factId,
        slot,
        text: command.text,
        validFromIso,
        now,
        embedding,
      },
    );

    runner.recordToolCallAuditInTx({
      tool: 'remember_fact',
      ask: `${slot}: ${command.text}`,
      status: 'committed',
      rows: 1,
      touchedFactIds: [factId],
      touchedEntityKeys: [topicEntityKey, staffEntityKey],
    });
    const first = supersededRows[0];

    return first !== undefined ? readNullableStr(first, 'replacedText') : null;
  });

  const createdFact: MemoryFact = {
    id: factId,
    slot,
    text: command.text,
    topic: command.topic,
    loggedBy: staffName !== '' ? staffName : 'Owner',
    recordedAt: now,
    validFrom: validFromIso,
    validTo: null,
    supersededText: replacedText,
    supersedesHistory: replacedText !== null ? [replacedText] : [],
    aboutEntities: [command.topic],
    episodeKind,
    evidenceText,
  };

  const summary =
    replacedText !== null
      ? `Remembered "${command.text}" in Relate (slot "${slot}", superseding "${replacedText}").`
      : `Remembered "${command.text}" in Relate (slot "${slot}", topic ${command.topic}).`;

  return {
    ...runner.emptyMatchEnvelope(summary),
    matchedFacts: [createdFact],
  };
}

function linkSupplierToNoteInTx(
  runner: RelateMutationRunner,
  noteId: string,
  episodeId: string,
  supplierName: string,
): void {
  const supKey = slugifyKey(supplierName);
  runner.query(
    `MATCH (n:Note {id: $noteId}), (ep:Episode {id: $episodeId})
     MERGE (sup:Entity:Supplier {key: $supKey})
     ON CREATE SET sup.entityKey = $supEntityKey, sup.name = $supName, sup.category = 'Vendor',
                   sup.contact = '', sup.schedule = '', sup.notes = ''
     SET sup.entityKey = coalesce(sup.entityKey, $supEntityKey)
     MERGE (n)-[:MENTIONS]->(sup)
     MERGE (ep)-[:MENTIONS]->(sup)`,
    {
      noteId,
      episodeId,
      supKey,
      supEntityKey: `supplier:${supKey}`,
      supName: supplierName,
    },
  );
}

function linkGuestToNoteInTx(
  runner: RelateMutationRunner,
  noteId: string,
  episodeId: string,
  guestName: string,
  now: string,
): void {
  const guestKey = slugifyKey(guestName);
  runner.query(
    `MATCH (n:Note {id: $noteId}), (ep:Episode {id: $episodeId})
     MERGE (g:Entity:Guest {key: $guestKey})
     ON CREATE SET g.entityKey = $guestEntityKey, g.name = $guestName, g.allergies = 'None noted',
                   g.preferences = '', g.vipTier = 'regular',
                   g.recoveryContext = '', g.updatedAt = $now
     SET g.entityKey = coalesce(g.entityKey, $guestEntityKey)
     MERGE (n)-[:MENTIONS]->(g)
     MERGE (ep)-[:MENTIONS]->(g)`,
    {
      noteId,
      episodeId,
      guestKey,
      guestEntityKey: `guest:${guestKey}`,
      guestName,
      now,
    },
  );
}

function createNoteFollowUpReminderInTx(
  runner: RelateMutationRunner,
  params: {
    readonly noteId: string;
    readonly topic: string;
    readonly staffKey: string;
    readonly episodeId: string;
    readonly followUpReminderText: string;
    readonly followUpDueText: string | undefined;
    readonly severity: 'info' | 'warning' | 'urgent';
    readonly nowDate: Date;
    readonly now: string;
  },
): string {
  const remId = `rem-${crypto.randomUUID()}`;

  const normalizedDue = normalizeReminderDueTime(
    params.followUpDueText,
    params.followUpReminderText,
    params.nowDate,
  );

  runner.query(
    `MATCH (n:Note {id: $noteId}), (t:Topic {name: $topic}),
           (s:Staff {key: $staffKey}), (ep:Episode {id: $episodeId})
     CREATE (r:Reminder {
       id: $remId,
       text: $remText,
       status: 'open',
       dueText: $dueText,
       dueAt: CASE WHEN $dueAtIso IS NULL THEN null ELSE datetime($dueAtIso) END,
       spokenAt: null,
       priority: $priority,
       createdAt: $now,
       completedAt: null
     })
     MERGE (r)-[:FROM]->(ep)
     MERGE (n)-[:TRIGGERS]->(r)
     MERGE (s)-[:LOGGED]->(r)
     MERGE (r)-[:ASSIGNED_TO]->(s)
     MERGE (r)-[:ABOUT]->(t)`,
    {
      noteId: params.noteId,
      topic: params.topic,
      staffKey: params.staffKey,
      episodeId: params.episodeId,
      remId,
      remText: params.followUpReminderText,
      dueText: normalizedDue.dueText,
      dueAtIso: normalizedDue.dueAtIso,
      priority: params.severity === 'urgent' || params.severity === 'warning' ? 'high' : 'medium',
      now: params.now,
    },
  );

  return remId;
}

function logNote(
  runner: RelateMutationRunner,
  command: Extract<WriteMemoryCommand, { kind: 'log_note' }>,
): MemoryCommandResult {
  const nowDate = new Date();
  const now = nowDate.toISOString();
  const noteId = `note-${crypto.randomUUID()}`;
  const episodeId = `ep-${crypto.randomUUID()}`;
  const severity = command.severity ?? 'info';

  const shiftLabel =
    command.shiftLabel !== undefined && command.shiftLabel !== ''
      ? command.shiftLabel
      : 'Active Shift';

  const staffName = command.loggedBy?.trim() ?? '';
  const staffKey = staffName !== '' ? slugifyKey(staffName) : 'owner';
  const staffEntityKey = `staff:${staffKey}`;
  const topicEntityKey = `topic:${command.topic.toLowerCase()}`;
  const mentions: string[] = [];
  const touchedReminderIds: string[] = [];

  runner.runInTransaction(() => {
    runner.query(
      `MERGE (t:Entity:Topic {name: $topic})
       ON CREATE SET t.entityKey = $topicEntityKey
       SET t.entityKey = coalesce(t.entityKey, $topicEntityKey)
       MERGE (s:Entity:Staff {key: $staffKey})
       ON CREATE SET s.entityKey = $staffEntityKey, s.name = $staffLabel, s.role = 'Staff'
       SET s.entityKey = coalesce(s.entityKey, $staffEntityKey)
       CREATE (ep:Episode {
         id: $episodeId,
         session: $sessionId,
         kind: 'tool_call',
         at: datetime($now),
         text: $text
       })
       MERGE (ep)-[:MENTIONS]->(t)
       MERGE (ep)-[:MENTIONS]->(s)
       CREATE (n:Note {
         id: $noteId,
         text: $text,
         severity: $severity,
         shiftLabel: $shiftLabel,
         createdAt: $now
       })
       MERGE (n)-[:FROM]->(ep)
       MERGE (s)-[:LOGGED]->(n)
       MERGE (n)-[:ABOUT]->(t)`,
      {
        topic: command.topic,
        topicEntityKey,
        staffKey,
        staffEntityKey,
        staffLabel: staffName !== '' ? staffName : 'Owner',
        episodeId,
        sessionId: runner.sessionId,
        noteId,
        text: command.text,
        severity,
        shiftLabel,
        now,
      },
    );

    if (command.supplierName !== undefined && command.supplierName !== '') {
      mentions.push(command.supplierName);
      linkSupplierToNoteInTx(runner, noteId, episodeId, command.supplierName);
    }

    if (command.guestName !== undefined && command.guestName !== '') {
      mentions.push(command.guestName);
      linkGuestToNoteInTx(runner, noteId, episodeId, command.guestName, now);
    }

    if (command.followUpReminderText !== undefined && command.followUpReminderText !== '') {
      const remId = createNoteFollowUpReminderInTx(runner, {
        noteId,
        topic: command.topic,
        staffKey,
        episodeId,
        followUpReminderText: command.followUpReminderText,
        followUpDueText: command.followUpDueText,
        severity,
        nowDate,
        now,
      });

      touchedReminderIds.push(remId);
    }

    runner.recordToolCallAuditInTx({
      tool: 'log_note',
      ask: command.text,
      status: 'committed',
      rows: 1,
      touchedNoteIds: [noteId],
      touchedReminderIds,
      touchedEntityKeys: [topicEntityKey, staffEntityKey],
    });
  });

  const note: MemoryNote = {
    id: noteId,
    text: command.text,
    topic: command.topic,
    severity,
    shiftLabel,
    loggedBy: staffName !== '' ? staffName : 'Owner',
    mentions,
    createdAt: now,
  };

  return {
    ...runner.emptyMatchEnvelope(
      `Logged shift note in Relate under ${command.topic}${mentions.length > 0 ? ` (linked to ${mentions.join(', ')})` : ''}.`,
    ),
    matchedNotes: [note],
  };
}

function createReminder(
  runner: RelateMutationRunner,
  command: Extract<WriteMemoryCommand, { kind: 'create_reminder' }>,
): MemoryCommandResult {
  const nowDate = new Date();
  const now = nowDate.toISOString();
  const remId = `rem-${crypto.randomUUID()}`;
  const episodeId = `ep-${crypto.randomUUID()}`;
  const normalizedDue = normalizeReminderDueTime(command.dueText, command.text, nowDate);
  const priority = command.priority ?? 'medium';
  const assigneeName = command.assignedTo?.trim() ?? '';
  const assigneeKey = assigneeName !== '' ? slugifyKey(assigneeName) : 'owner';
  const assigneeEntityKey = `staff:${assigneeKey}`;
  const topicEntityKey = `topic:${command.topic.toLowerCase()}`;

  runner.runInTransaction(() => {
    runner.query(
      `MERGE (t:Entity:Topic {name: $topic})
       ON CREATE SET t.entityKey = $topicEntityKey
       SET t.entityKey = coalesce(t.entityKey, $topicEntityKey)
       MERGE (assignee:Entity:Staff {key: $assigneeKey})
       ON CREATE SET assignee.entityKey = $assigneeEntityKey, assignee.name = $assigneeLabel, assignee.role = 'Staff'
       SET assignee.entityKey = coalesce(assignee.entityKey, $assigneeEntityKey)
       MERGE (loggerNode:Entity:Staff {key: 'owner'})
       ON CREATE SET loggerNode.entityKey = 'staff:owner', loggerNode.name = 'Owner', loggerNode.role = 'Owner'
       CREATE (ep:Episode {
         id: $episodeId,
         session: $sessionId,
         kind: 'tool_call',
         at: datetime($now),
         text: $text
       })
       MERGE (ep)-[:MENTIONS]->(t)
       MERGE (ep)-[:MENTIONS]->(assignee)
       CREATE (r:Reminder {
         id: $remId,
         text: $text,
         status: 'open',
         dueText: $dueText,
         dueAt: CASE WHEN $dueAtIso IS NULL THEN null ELSE datetime($dueAtIso) END,
         spokenAt: null,
         priority: $priority,
         createdAt: $now,
         completedAt: null
       })
       MERGE (r)-[:FROM]->(ep)
       MERGE (loggerNode)-[:LOGGED]->(r)
       MERGE (r)-[:ASSIGNED_TO]->(assignee)
       MERGE (r)-[:ABOUT]->(t)`,
      {
        topic: command.topic,
        topicEntityKey,
        assigneeKey,
        assigneeEntityKey,
        assigneeLabel: assigneeName !== '' ? assigneeName : 'Owner',
        episodeId,
        sessionId: runner.sessionId,
        remId,
        text: command.text,
        dueText: normalizedDue.dueText,
        dueAtIso: normalizedDue.dueAtIso,
        priority,
        now,
      },
    );
    runner.recordToolCallAuditInTx({
      tool: 'create_reminder',
      ask: `${command.text} (${normalizedDue.dueText})`,
      status: 'committed',
      rows: 1,
      touchedReminderIds: [remId],
      touchedEntityKeys: [topicEntityKey, assigneeEntityKey],
    });
  });

  const reminder: MemoryReminder = {
    id: remId,
    text: command.text,
    topic: command.topic,
    status: 'open',
    dueText: normalizedDue.dueText,
    dueAtIso: normalizedDue.dueAtIso,
    spokenAtIso: null,
    priority,
    assignedTo: assigneeName !== '' ? assigneeName : 'Owner',
    triggeredByNote: null,
    createdAt: now,
  };

  return {
    ...runner.emptyMatchEnvelope(
      `Created reminder "${command.text}" (due ${normalizedDue.dueText}, ${priority} priority) in Relate.`,
    ),
    matchedReminders: [reminder],
  };
}

function completeReminder(
  runner: RelateMutationRunner,
  command: Extract<WriteMemoryCommand, { kind: 'complete_reminder' }>,
): MemoryCommandResult {
  const now = new Date().toISOString();
  const needle = command.query.trim().toLowerCase();

  const matchedRows = runner.runInTransaction(() => {
    const rows = runner.query(
      `MATCH (r:Reminder {status: 'open'})
       WHERE toLower(r.id) = $needle OR toLower(r.text) CONTAINS $needle
       WITH r ORDER BY r.createdAt DESC LIMIT 1
       SET r.status = 'completed', r.completedAt = $now
       RETURN r.id AS id, r.text AS text`,
      { needle, now },
    );

    const hit = rows[0];
    runner.recordToolCallAuditInTx({
      tool: 'complete_reminder',
      ask: command.query,
      status: 'committed',
      rows: rows.length,
      touchedReminderIds: hit !== undefined ? [readStr(hit, 'id')] : [],
    });

    return rows;
  });

  const completed = matchedRows[0];

  if (completed === undefined) {
    return runner.emptyMatchEnvelope(`No open reminder matched "${command.query}".`, false);
  }

  return runner.emptyMatchEnvelope(
    `Completed reminder "${readStr(completed, 'text')}" in Relate.`,
  );
}

function upsertGuest(
  runner: RelateMutationRunner,
  command: Extract<WriteMemoryCommand, { kind: 'upsert_guest' }>,
): MemoryCommandResult {
  const now = new Date().toISOString();
  const guestKey = slugifyKey(command.name);
  const guestEntityKey = `guest:${guestKey}`;
  const episodeId = `ep-${crypto.randomUUID()}`;

  const rows = runner.runInTransaction(() => {
    const res = runner.query(
      `MERGE (t:Entity:Topic {name: 'VIP'})
       ON CREATE SET t.entityKey = 'topic:vip'
       MERGE (g:Entity:Guest {key: $guestKey})
       ON CREATE SET g.entityKey = $guestEntityKey,
                     g.name = $name,
                     g.allergies = coalesce($allergies, 'None noted'),
                     g.preferences = coalesce($preferences, ''),
                     g.vipTier = coalesce($vipTier, 'regular'),
                     g.recoveryContext = coalesce($recoveryContext, ''),
                     g.updatedAt = $now
       ON MATCH SET  g.entityKey = coalesce(g.entityKey, $guestEntityKey),
                     g.name = $name,
                     g.allergies = coalesce($allergies, g.allergies),
                     g.preferences = coalesce($preferences, g.preferences),
                     g.vipTier = coalesce($vipTier, g.vipTier),
                     g.recoveryContext = coalesce($recoveryContext, g.recoveryContext),
                     g.updatedAt = $now
       MERGE (g)-[:ABOUT]->(t)
       CREATE (ep:Episode {
         id: $episodeId,
         session: $sessionId,
         kind: 'tool_call',
         at: datetime($now),
         text: $episodeText
       })
       MERGE (ep)-[:MENTIONS]->(g)
       RETURN ${GUEST_RETURN_PROJECTION}`,
      {
        guestKey,
        guestEntityKey,
        name: command.name,
        allergies: command.allergies ?? null,
        preferences: command.preferences ?? null,
        vipTier: command.vipTier ?? null,
        recoveryContext: command.recoveryContext ?? null,
        episodeId,
        sessionId: runner.sessionId,
        episodeText: `Updated guest memory for ${command.name}`,
        now,
      },
    );

    runner.recordToolCallAuditInTx({
      tool: 'upsert_guest',
      ask: command.name,
      status: 'committed',
      rows: res.length,
      touchedEntityKeys: [guestEntityKey, 'topic:vip'],
    });

    return res;
  });

  const g = rows[0];

  const guest: MemoryGuest = {
    key: guestKey,
    name: g !== undefined ? readStr(g, 'name', command.name) : command.name,
    allergies: g !== undefined ? readStr(g, 'allergies', 'None noted') : 'None noted',
    preferences: g !== undefined ? readStr(g, 'preferences') : '',
    vipTier: toVipTier(g !== undefined ? readStr(g, 'vipTier', 'regular') : 'regular'),
    recoveryContext: g !== undefined ? readStr(g, 'recoveryContext') : '',
    updatedAt: now,
  };

  const prefLabel = guest.preferences !== '' ? guest.preferences : 'none';

  return {
    ...runner.emptyMatchEnvelope(
      `Saved guest profile for ${guest.name} in Relate (allergies: ${guest.allergies}; preferences: ${prefLabel}).`,
    ),
    matchedGuests: [guest],
  };
}

function upsertSupplier(
  runner: RelateMutationRunner,
  command: Extract<WriteMemoryCommand, { kind: 'upsert_supplier' }>,
): MemoryCommandResult {
  const supKey = slugifyKey(command.name);
  const supEntityKey = `supplier:${supKey}`;

  const rows = runner.runInTransaction(() => {
    const res = runner.query(
      `MERGE (t:Entity:Topic {name: 'Suppliers'})
       ON CREATE SET t.entityKey = 'topic:suppliers'
       MERGE (s:Entity:Supplier {key: $supKey})
       ON CREATE SET s.entityKey = $supEntityKey,
                     s.name = $name,
                     s.category = $category,
                     s.contact = coalesce($contact, ''),
                     s.schedule = coalesce($schedule, ''),
                     s.notes = coalesce($notes, '')
       ON MATCH SET  s.entityKey = coalesce(s.entityKey, $supEntityKey),
                     s.name = $name,
                     s.category = $category,
                     s.contact = coalesce($contact, s.contact),
                     s.schedule = coalesce($schedule, s.schedule),
                     s.notes = coalesce($notes, s.notes)
       MERGE (s)-[:ABOUT]->(t)
       RETURN ${SUPPLIER_RETURN_PROJECTION}`,
      {
        supKey,
        supEntityKey,
        name: command.name,
        category: command.category,
        contact: command.contact ?? null,
        schedule: command.schedule ?? null,
        notes: command.notes ?? null,
      },
    );

    runner.recordToolCallAuditInTx({
      tool: 'upsert_supplier',
      ask: `${command.name} (${command.category})`,
      status: 'committed',
      rows: res.length,
      touchedEntityKeys: [supEntityKey, 'topic:suppliers'],
    });

    return res;
  });

  const s = rows[0];

  const supplier: MemorySupplier = {
    key: supKey,
    name: s !== undefined ? readStr(s, 'name', command.name) : command.name,
    category: s !== undefined ? readStr(s, 'category', command.category) : command.category,
    contact: s !== undefined ? readStr(s, 'contact') : '',
    schedule: s !== undefined ? readStr(s, 'schedule') : '',
    notes: s !== undefined ? readStr(s, 'notes') : '',
  };

  return {
    ...runner.emptyMatchEnvelope(
      `Saved supplier ${supplier.name} (${supplier.category}) in Relate.`,
    ),
    matchedSuppliers: [supplier],
  };
}

export function executeWriteCommand(
  runner: RelateMutationRunner,
  command: WriteMemoryCommand,
): MemoryCommandResult {
  switch (command.kind) {
    case 'sync_owner_business':
      return syncOwnerBusiness(runner, command);
    case 'remember_fact':
      return rememberFact(runner, command);
    case 'log_note':
      return logNote(runner, command);
    case 'create_reminder':
      return createReminder(runner, command);
    case 'complete_reminder':
      return completeReminder(runner, command);
    case 'upsert_guest':
      return upsertGuest(runner, command);
    case 'upsert_supplier':
      return upsertSupplier(runner, command);
  }
}
