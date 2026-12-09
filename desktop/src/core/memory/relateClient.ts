import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Database, type Connection, type ParamValue, type Row } from '@relate/relate';
import {
  MEMORY_TOPICS,
  type MemoryBriefing,
  type MemoryCommand,
  type MemoryCommandResult,
  type MemoryFact,
  type MemoryGraphStats,
  type MemoryGuest,
  type MemoryNote,
  type MemoryReminder,
  type MemorySupplier,
  type MemoryTopic,
} from '@pos/shared/memory';
import { createCoreLogger, describeCoreError } from '../logger';

const logger = createCoreLogger('relate-memory');

function slugifyKey(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug !== '' ? slug : 'entity';
}

function readStr(row: Row, col: string, fallback = ''): string {
  const val = row[col];
  return typeof val === 'string' ? val : fallback;
}

function readNullableStr(row: Row, col: string): string | null {
  const val = row[col];
  return typeof val === 'string' && val !== '' ? val : null;
}

function readInt(row: Row, col: string): number {
  const val = row[col];
  if (typeof val === 'number' && Number.isFinite(val)) return Math.trunc(val);
  if (typeof val === 'bigint') return Number(val);
  return 0;
}

function readStrArray(row: Row, col: string): string[] {
  const val = row[col];
  if (!Array.isArray(val)) return [];
  return val.filter((item): item is string => typeof item === 'string' && item !== '');
}

function toMemoryTopic(raw: string): MemoryTopic {
  const found = MEMORY_TOPICS.find((topic) => topic.toLowerCase() === raw.toLowerCase());
  return found ?? 'BusinessProfile';
}

function toSeverity(raw: string): 'info' | 'warning' | 'urgent' {
  if (raw === 'warning' || raw === 'urgent') return raw;
  return 'info';
}

function toPriority(raw: string): 'high' | 'medium' | 'low' {
  if (raw === 'high' || raw === 'low') return raw;
  return 'medium';
}

function toVipTier(raw: string): 'regular' | 'vip' | 'owner_circle' {
  if (raw === 'vip' || raw === 'owner_circle') return raw;
  return 'regular';
}

const SCHEMA_DDL: readonly string[] = [
  'CREATE CONSTRAINT business_key IF NOT EXISTS FOR (b:Business) REQUIRE b.key IS UNIQUE',
  'CREATE CONSTRAINT staff_key IF NOT EXISTS FOR (s:Staff) REQUIRE s.key IS UNIQUE',
  'CREATE CONSTRAINT topic_name IF NOT EXISTS FOR (t:Topic) REQUIRE t.name IS UNIQUE',
  'CREATE CONSTRAINT guest_key IF NOT EXISTS FOR (g:Guest) REQUIRE g.key IS UNIQUE',
  'CREATE CONSTRAINT supplier_key IF NOT EXISTS FOR (sup:Supplier) REQUIRE sup.key IS UNIQUE',
  'CREATE CONSTRAINT fact_id IF NOT EXISTS FOR (f:Fact) REQUIRE f.id IS UNIQUE',
  'CREATE CONSTRAINT note_id IF NOT EXISTS FOR (n:Note) REQUIRE n.id IS UNIQUE',
  'CREATE CONSTRAINT reminder_id IF NOT EXISTS FOR (r:Reminder) REQUIRE r.id IS UNIQUE',
  'CREATE INDEX fact_slot IF NOT EXISTS FOR (f:Fact) ON (f.slot)',
  'CREATE FULLTEXT INDEX fact_ft IF NOT EXISTS FOR (f:Fact) ON EACH [f.text, f.slot]',
  'CREATE FULLTEXT INDEX note_ft IF NOT EXISTS FOR (n:Note) ON EACH [n.text, n.shiftLabel]',
  'CREATE FULLTEXT INDEX guest_ft IF NOT EXISTS FOR (g:Guest) ON EACH [g.name, g.allergies, g.preferences, g.recoveryContext]',
];

/**
 * Single-writer embedded Relate (`@relate/relate`) graph client owning `./data/memory.rl`.
 * Enforces parameterized Cypher, bounded reads, single-writer serialization, and durable checkpoints (`AGENTS.md §2.D`).
 */
export class RelateMemoryClient {
  private readonly storePath: string;
  private readonly db: Database;
  private readonly conn: Connection;
  private writeChain: Promise<unknown> = Promise.resolve();
  private closed = false;

  public constructor(storePath: string) {
    if (storePath !== ':memory:') {
      mkdirSync(dirname(storePath), { recursive: true });
    }
    this.storePath = storePath;
    this.db = Database.open(storePath, { readOnly: false });
    this.conn = this.db.connect();
    this.conn.setStatementTimeout(5_000);
    this.applySchemaAndSeedIfEmpty();
  }

  private query(cypher: string, params?: Record<string, ParamValue>): Row[] {
    const res = params !== undefined ? this.conn.query(cypher, params) : this.conn.query(cypher);
    return res.rows;
  }

  private runInTransaction<T>(work: () => T): T {
    this.conn.begin();
    try {
      const out = work();
      this.conn.commit();
      if (this.storePath !== ':memory:') {
        this.db.checkpoint();
      }
      return out;
    } catch (err: unknown) {
      try {
        this.conn.rollback();
      } catch (rbErr: unknown) {
        logger.warn('Rollback after Relate transaction failure also threw', describeCoreError(rbErr));
      }
      throw err;
    }
  }

  private enqueueWrite<T>(task: () => T): Promise<T> {
    const next = this.writeChain.then(
      () => task(),
      () => task(),
    );
    this.writeChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private applySchemaAndSeedIfEmpty(): void {
    for (const ddl of SCHEMA_DDL) {
      this.conn.query(ddl);
    }
    const countRow = this.query('MATCH (n) RETURN count(n) AS n')[0];
    const existingNodes = countRow !== undefined ? readInt(countRow, 'n') : 0;
    if (existingNodes > 0) {
      logger.info('Opened existing Relate memory graph', {
        storePath: this.storePath,
        nodeCount: existingNodes,
      });
      return;
    }

    this.runInTransaction(() => {
      this.seedConnectedRestaurantGraph();
    });
    logger.info('Initialized and seeded new Relate memory graph', { storePath: this.storePath });
  }

  private seedConnectedRestaurantGraph(): void {
    const t0 = '2026-12-08T09:00:00.000Z';
    const t1 = '2026-12-09T08:15:00.000Z';
    const t2 = '2026-12-09T10:30:00.000Z';

    this.query(
      'UNWIND $topics AS topicName MERGE (:Topic {name: topicName})',
      { topics: [...MEMORY_TOPICS] },
    );

    this.query(
      `MERGE (b:Business {key: 'primary'})
       SET b.name = $bName, b.revenueRange = $rev, b.teamSize = $team, b.updatedAt = $now
       MERGE (owner:Staff {key: 'owner'})
       SET owner.name = 'Owner', owner.role = 'Owner'
       MERGE (owner)-[:OWNS]->(b)
       MERGE (chef:Staff {key: 'elena-vance'})
       SET chef.name = 'Elena Vance', chef.role = 'Head Chef'
       MERGE (lead:Staff {key: 'devon-brooks'})
       SET lead.name = 'Devon Brooks', lead.role = 'Floor Lead'`,
      {
        bName: 'Maya Kitchen',
        rev: '$25k – $100k / mo',
        team: '6–15 staff',
        now: t2,
      },
    );

    // Suppliers
    this.query(
      `UNWIND $suppliers AS sup
       MERGE (s:Supplier {key: sup.key})
       SET s.name = sup.name, s.category = sup.category, s.contact = sup.contact,
           s.schedule = sup.schedule, s.notes = sup.notes
       WITH s
       MATCH (t:Topic {name: 'Suppliers'})
       MERGE (s)-[:ABOUT]->(t)`,
      {
        suppliers: [
          {
            key: 'hudson-valley-farms',
            name: 'Hudson Valley Farms',
            category: 'Poultry & Beef',
            contact: 'orders@hudsonvalleyfarms.local · (555) 214-8820',
            schedule: 'Tuesdays & Fridays before 8:00 AM',
            notes: 'Primary free-range chicken & smash-burger beef grind; verify <38°F cold seal.',
          },
          {
            key: 'oatside-roasters',
            name: 'Oatside Roasters',
            category: 'Coffee & Barista Oat Milk',
            contact: 'wholesale@oatsideroasters.local · (555) 390-1142',
            schedule: 'Mondays & Thursdays 8:00 AM',
            notes: 'Supplies espresso roast and barista oat milk cases.',
          },
          {
            key: 'bayshore-produce',
            name: 'Bayshore Produce',
            category: 'Organic Greens & Yuzu',
            contact: 'dispatch@bayshoreproduce.local · (555) 802-4419',
            schedule: 'Daily 6:30 AM',
            notes: 'Little Gem lettuce, fresh herbs, and yuzu citrus.',
          },
        ],
      },
    );

    // Superseding bitemporal/provenance Fact chain + Owner/Business critical facts
    this.query(
      `MATCH (owner:Staff {key: 'owner'}), (tSup:Topic {name: 'Suppliers'}),
             (tPref:Topic {name: 'OwnerPreferences'}), (tFoh:Topic {name: 'FrontOfHouse'}),
             (tKit:Topic {name: 'Kitchen'}), (hvf:Supplier {key: 'hudson-valley-farms'})
       CREATE (fOld:Fact {
         id: 'fact-seed-beef-old',
         slot: 'supplier/primary-protein',
         text: 'Primary protein supplier is Creekstone Distributors (Wednesday afternoon delivery).',
         recordedAt: $t0,
         closedAt: $t1
       })
       CREATE (fNew:Fact {
         id: 'fact-seed-beef-current',
         slot: 'supplier/primary-protein',
         text: 'Primary chicken & smash-burger beef supplier is Hudson Valley Farms — deliveries Tue & Fri before 8:00 AM; always check cold-chain seal.',
         recordedAt: $t1,
         closedAt: null
       })
       CREATE (fPref:Fact {
         id: 'fact-seed-owner-briefing',
         slot: 'owner/closing-report-style',
         text: 'Owner prefers shift briefings summarized with cash drawer variance first, top category revenue second, and vendor/equipment alerts third.',
         recordedAt: $t1,
         closedAt: null
       })
       CREATE (fComp:Fact {
         id: 'fact-seed-comp-policy',
         slot: 'policy/service-recovery-comp',
         text: 'Floor leads may comp up to $25 for guest service recovery without owner PIN, provided a guest note is logged in Maya.',
         recordedAt: $t1,
         closedAt: null
       })
       CREATE (fPrep:Fact {
         id: 'fact-seed-lunch-par',
         slot: 'kitchen/lunch-prep-par',
         text: 'Weekday lunch par is 30 Grilled Chicken Bowls prepped by 11:15 AM; restock alert threshold is 8 bowls.',
         recordedAt: $t2,
         closedAt: null
       })
       MERGE (owner)-[:LOGGED]->(fOld)
       MERGE (fOld)-[:ABOUT]->(tSup)
       MERGE (owner)-[:LOGGED]->(fNew)
       MERGE (fNew)-[:ABOUT]->(tSup)
       MERGE (fNew)-[:MENTIONS]->(hvf)
       MERGE (fNew)-[:SUPERSEDES]->(fOld)
       MERGE (owner)-[:LOGGED]->(fPref)
       MERGE (fPref)-[:ABOUT]->(tPref)
       MERGE (owner)-[:LOGGED]->(fComp)
       MERGE (fComp)-[:ABOUT]->(tFoh)
       MERGE (owner)-[:LOGGED]->(fPrep)
       MERGE (fPrep)-[:ABOUT]->(tKit)`,
      { t0, t1, t2 },
    );

    // Regular & VIP Guests (Context-First POS Order Flow)
    this.query(
      `MATCH (tVip:Topic {name: 'VIP'})
       MERGE (g1:Guest {key: 'sarah-jenkins'})
       SET g1.name = 'Sarah Jenkins',
           g1.allergies = 'SEVERE peanut & shellfish allergy — dedicated clean tongs and prep board',
           g1.preferences = 'Window booth #4, Sparkling Yuzu no ice, Grilled Chicken Bowl dressing on side',
           g1.vipTier = 'vip',
           g1.recoveryContext = 'Waited 22 min last Friday; comp a Matcha Cold Foam on her next visit',
           g1.updatedAt = $t2
       MERGE (g1)-[:ABOUT]->(tVip)
       MERGE (g2:Guest {key: 'marcus-vance'})
       SET g2.name = 'Marcus Vance',
           g2.allergies = 'Dairy intolerance (oat milk only, no butter on bun)',
           g2.preferences = 'Iced Oat Latte double shot and Double Smash Burger no cheese',
           g2.vipTier = 'owner_circle',
           g2.recoveryContext = 'Neighborhood regular & friend of owner; always print itemized thermal receipt',
           g2.updatedAt = $t2
       MERGE (g2)-[:ABOUT]->(tVip)`,
      { t2 },
    );

    // Connected Shift Notes -> [:TRIGGERS] -> Open Reminders
    this.query(
      `MATCH (chef:Staff {key: 'elena-vance'}), (lead:Staff {key: 'devon-brooks'}),
             (owner:Staff {key: 'owner'}),
             (tSup:Topic {name: 'Suppliers'}), (tKit:Topic {name: 'Kitchen'}),
             (oat:Supplier {key: 'oatside-roasters'})
       CREATE (n1:Note {
         id: 'note-seed-oatside-short',
         text: 'Oatside Roasters shorted 1 case of barista oat milk on morning invoice #OR-418; driver signed shortage slip.',
         severity: 'warning',
         shiftLabel: 'Morning Prep',
         createdAt: $t1
       })
       CREATE (r1:Reminder {
         id: 'rem-seed-oatside-credit',
         text: 'Verify $38 credit from Oatside Roasters for shorted oat milk case on invoice #OR-418 before Monday order.',
         status: 'open',
         dueText: 'Tomorrow 9:00 AM',
         priority: 'high',
         createdAt: $t1,
         completedAt: null
       })
       MERGE (chef)-[:LOGGED]->(n1)
       MERGE (n1)-[:ABOUT]->(tSup)
       MERGE (n1)-[:MENTIONS]->(oat)
       MERGE (n1)-[:TRIGGERS]->(r1)
       MERGE (chef)-[:LOGGED]->(r1)
       MERGE (r1)-[:ASSIGNED_TO]->(owner)
       MERGE (r1)-[:ABOUT]->(tSup)

       CREATE (n2:Note {
         id: 'note-seed-espresso-gasket',
         text: 'Espresso group-head #2 gasket showed slight pressure drop at 9:45 AM peak; spare silicone gasket is in drawer B.',
         severity: 'info',
         shiftLabel: 'Morning Service',
         createdAt: $t2
       })
       CREATE (r2:Reminder {
         id: 'rem-seed-espresso-gasket',
         text: 'Swap group-head #2 silicone gasket after closing flush tonight.',
         status: 'open',
         dueText: 'Tonight 10:00 PM',
         priority: 'medium',
         createdAt: $t2,
         completedAt: null
       })
       MERGE (lead)-[:LOGGED]->(n2)
       MERGE (n2)-[:ABOUT]->(tKit)
       MERGE (n2)-[:TRIGGERS]->(r2)
       MERGE (lead)-[:LOGGED]->(r2)
       MERGE (r2)-[:ASSIGNED_TO]->(lead)
       MERGE (r2)-[:ABOUT]->(tKit)`,
      { t1, t2 },
    );
  }

  public getStats(): MemoryGraphStats {
    const nodeRow = this.query('MATCH (n) RETURN count(n) AS c')[0];
    const relRow = this.query('MATCH ()-[r]->() RETURN count(r) AS c')[0];
    const factRow = this.query('MATCH (f:Fact) WHERE f.closedAt IS NULL RETURN count(f) AS c')[0];
    const remRow = this.query("MATCH (r:Reminder {status: 'open'}) RETURN count(r) AS c")[0];
    const guestRow = this.query('MATCH (g:Guest) RETURN count(g) AS c')[0];
    const noteRow = this.query('MATCH (n:Note) RETURN count(n) AS c')[0];

    return {
      storePath: this.storePath,
      mode: 'single_file',
      nodeCount: nodeRow !== undefined ? readInt(nodeRow, 'c') : 0,
      relationshipCount: relRow !== undefined ? readInt(relRow, 'c') : 0,
      activeFactCount: factRow !== undefined ? readInt(factRow, 'c') : 0,
      openReminderCount: remRow !== undefined ? readInt(remRow, 'c') : 0,
      guestCount: guestRow !== undefined ? readInt(guestRow, 'c') : 0,
      noteCount: noteRow !== undefined ? readInt(noteRow, 'c') : 0,
    };
  }

  private queryActiveFacts(limit = 15): MemoryFact[] {
    const rows = this.query(
      `MATCH (f:Fact)
       WHERE f.closedAt IS NULL
       OPTIONAL MATCH (f)-[:ABOUT]->(t:Topic)
       OPTIONAL MATCH (s:Staff)-[:LOGGED]->(f)
       OPTIONAL MATCH (f)-[:SUPERSEDES]->(prev:Fact)
       RETURN f.id AS id, f.slot AS slot, f.text AS text,
              coalesce(t.name, 'BusinessProfile') AS topic,
              coalesce(s.name, 'Owner') AS loggedBy,
              f.recordedAt AS recordedAt,
              prev.text AS supersededText
       ORDER BY f.recordedAt DESC
       LIMIT $limit`,
      { limit },
    );
    return rows.map((row) => ({
      id: readStr(row, 'id'),
      slot: readStr(row, 'slot'),
      text: readStr(row, 'text'),
      topic: toMemoryTopic(readStr(row, 'topic', 'BusinessProfile')),
      loggedBy: readStr(row, 'loggedBy', 'Owner'),
      recordedAt: readStr(row, 'recordedAt'),
      supersededText: readNullableStr(row, 'supersededText'),
    }));
  }

  private queryOpenReminders(limit = 12): MemoryReminder[] {
    const rows = this.query(
      `MATCH (r:Reminder {status: 'open'})
       OPTIONAL MATCH (r)-[:ABOUT]->(t:Topic)
       OPTIONAL MATCH (r)-[:ASSIGNED_TO]->(assignee:Staff)
       OPTIONAL MATCH (cause:Note)-[:TRIGGERS]->(r)
       RETURN r.id AS id, r.text AS text,
              coalesce(t.name, 'FrontOfHouse') AS topic,
              r.status AS status, r.dueText AS dueText, r.priority AS priority,
              coalesce(assignee.name, 'Owner') AS assignedTo,
              cause.text AS triggeredByNote,
              r.createdAt AS createdAt
       ORDER BY r.createdAt DESC
       LIMIT $limit`,
      { limit },
    );
    return rows.map((row) => ({
      id: readStr(row, 'id'),
      text: readStr(row, 'text'),
      topic: toMemoryTopic(readStr(row, 'topic', 'FrontOfHouse')),
      status: 'open',
      dueText: readStr(row, 'dueText', 'Upcoming shift'),
      priority: toPriority(readStr(row, 'priority', 'medium')),
      assignedTo: readStr(row, 'assignedTo', 'Owner'),
      triggeredByNote: readNullableStr(row, 'triggeredByNote'),
      createdAt: readStr(row, 'createdAt'),
    }));
  }

  private queryRecentNotes(limit = 10): MemoryNote[] {
    const rows = this.query(
      `MATCH (n:Note)
       OPTIONAL MATCH (n)-[:ABOUT]->(t:Topic)
       OPTIONAL MATCH (s:Staff)-[:LOGGED]->(n)
       RETURN n.id AS id, n.text AS text,
              coalesce(t.name, 'FrontOfHouse') AS topic,
              n.severity AS severity, n.shiftLabel AS shiftLabel,
              coalesce(s.name, 'Owner') AS loggedBy,
              COLLECT { MATCH (n)-[:MENTIONS]->(m) WHERE m.name IS NOT NULL RETURN m.name } AS mentions,
              n.createdAt AS createdAt
       ORDER BY n.createdAt DESC
       LIMIT $limit`,
      { limit },
    );
    return rows.map((row) => ({
      id: readStr(row, 'id'),
      text: readStr(row, 'text'),
      topic: toMemoryTopic(readStr(row, 'topic', 'FrontOfHouse')),
      severity: toSeverity(readStr(row, 'severity', 'info')),
      shiftLabel: readStr(row, 'shiftLabel', 'Shift'),
      loggedBy: readStr(row, 'loggedBy', 'Owner'),
      mentions: readStrArray(row, 'mentions'),
      createdAt: readStr(row, 'createdAt'),
    }));
  }

  private queryGuests(limit = 12): MemoryGuest[] {
    const rows = this.query(
      `MATCH (g:Guest)
       RETURN g.key AS key, g.name AS name, g.allergies AS allergies,
              g.preferences AS preferences, g.vipTier AS vipTier,
              g.recoveryContext AS recoveryContext, g.updatedAt AS updatedAt
       ORDER BY g.updatedAt DESC
       LIMIT $limit`,
      { limit },
    );
    return rows.map((row) => ({
      key: readStr(row, 'key'),
      name: readStr(row, 'name'),
      allergies: readStr(row, 'allergies', 'None noted'),
      preferences: readStr(row, 'preferences', ''),
      vipTier: toVipTier(readStr(row, 'vipTier', 'regular')),
      recoveryContext: readStr(row, 'recoveryContext', ''),
      updatedAt: readStr(row, 'updatedAt'),
    }));
  }

  private querySuppliers(limit = 12): MemorySupplier[] {
    const rows = this.query(
      `MATCH (s:Supplier)
       RETURN s.key AS key, s.name AS name, s.category AS category,
              s.contact AS contact, s.schedule AS schedule, s.notes AS notes
       ORDER BY s.name ASC
       LIMIT $limit`,
      { limit },
    );
    return rows.map((row) => ({
      key: readStr(row, 'key'),
      name: readStr(row, 'name'),
      category: readStr(row, 'category'),
      contact: readStr(row, 'contact'),
      schedule: readStr(row, 'schedule'),
      notes: readStr(row, 'notes'),
    }));
  }

  public getBriefing(): MemoryBriefing {
    const bizRow = this.query(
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
      stats: this.getStats(),
      facts: this.queryActiveFacts(15),
      openReminders: this.queryOpenReminders(10),
      recentNotes: this.queryRecentNotes(8),
      guests: this.queryGuests(10),
      suppliers: this.querySuppliers(10),
    };
  }

  private emptyMatchEnvelope(summary: string, ok = true): MemoryCommandResult {
    return {
      ok,
      summary,
      briefing: this.getBriefing(),
      matchedFacts: [],
      matchedNotes: [],
      matchedReminders: [],
      matchedGuests: [],
      matchedSuppliers: [],
    };
  }

  public async executeCommand(command: MemoryCommand): Promise<MemoryCommandResult> {
    if (this.closed) {
      throw new Error('RelateMemoryClient is closed');
    }

    switch (command.kind) {
      case 'get_briefing':
        return this.emptyMatchEnvelope('Loaded connected Relate memory briefing.');

      case 'sync_owner_business':
        return this.enqueueWrite(() => {
          const now = new Date().toISOString();
          this.runInTransaction(() => {
            this.query(
              `MERGE (b:Business {key: 'primary'})
               SET b.name = $businessName,
                   b.revenueRange = coalesce($revenueRange, b.revenueRange),
                   b.teamSize = coalesce($teamSize, b.teamSize),
                   b.updatedAt = $now
               MERGE (owner:Staff {key: 'owner'})
               SET owner.name = $ownerName, owner.role = 'Owner'
               MERGE (owner)-[:OWNS]->(b)
               MERGE (t:Topic {name: 'BusinessProfile'})
               MERGE (b)-[:ABOUT]->(t)`,
              {
                businessName: command.businessName,
                ownerName: command.ownerName,
                revenueRange: command.revenueRange ?? null,
                teamSize: command.teamSize ?? null,
                now,
              },
            );
          });
          return this.emptyMatchEnvelope(
            `Synced owner "${command.ownerName}" and business "${command.businessName}" into Relate graph.`,
          );
        });

      case 'remember_fact':
        return this.enqueueWrite(() => {
          const now = new Date().toISOString();
          const factId = `fact-${crypto.randomUUID()}`;
          const slot = command.slot.trim().toLowerCase().replace(/\s+/g, '-');
          const staffName = command.loggedBy?.trim() ?? '';
          const staffKey = staffName !== '' ? slugifyKey(staffName) : 'owner';

          const replacedText = this.runInTransaction(() => {
            const supersededRows = this.query(
              `MERGE (t:Topic {name: $topic})
               MERGE (s:Staff {key: $staffKey})
               ON CREATE SET s.name = $staffLabel, s.role = 'Staff'
               CREATE (fNew:Fact {
                 id: $factId,
                 slot: $slot,
                 text: $text,
                 recordedAt: $now,
                 closedAt: null
               })
               MERGE (s)-[:LOGGED]->(fNew)
               MERGE (fNew)-[:ABOUT]->(t)
               WITH fNew
               OPTIONAL MATCH (fOld:Fact)
               WHERE fOld.slot = $slot AND fOld.id <> $factId AND fOld.closedAt IS NULL
               SET fOld.closedAt = $now
               FOREACH (_ IN CASE WHEN fOld IS NOT NULL THEN [1] ELSE [] END |
                 MERGE (fNew)-[:SUPERSEDES]->(fOld)
               )
               RETURN fOld.text AS replacedText`,
              {
                topic: command.topic,
                staffKey,
                staffLabel: staffName !== '' ? staffName : 'Owner',
                factId,
                slot,
                text: command.text,
                now,
              },
            );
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
            supersededText: replacedText,
          };
          const summary =
            replacedText !== null
              ? `Remembered "${command.text}" in Relate (slot "${slot}", superseding "${replacedText}").`
              : `Remembered "${command.text}" in Relate (slot "${slot}", topic ${command.topic}).`;

          return {
            ...this.emptyMatchEnvelope(summary),
            matchedFacts: [createdFact],
          };
        });

      case 'log_note':
        return this.enqueueWrite(() => {
          const now = new Date().toISOString();
          const noteId = `note-${crypto.randomUUID()}`;
          const severity = command.severity ?? 'info';
          const shiftLabel =
            command.shiftLabel !== undefined && command.shiftLabel !== ''
              ? command.shiftLabel
              : 'Active Shift';
          const staffName = command.loggedBy?.trim() ?? '';
          const staffKey = staffName !== '' ? slugifyKey(staffName) : 'owner';
          const mentions: string[] = [];

          this.runInTransaction(() => {
            this.query(
              `MERGE (t:Topic {name: $topic})
               MERGE (s:Staff {key: $staffKey})
               ON CREATE SET s.name = $staffLabel, s.role = 'Staff'
               CREATE (n:Note {
                 id: $noteId,
                 text: $text,
                 severity: $severity,
                 shiftLabel: $shiftLabel,
                 createdAt: $now
               })
               MERGE (s)-[:LOGGED]->(n)
               MERGE (n)-[:ABOUT]->(t)`,
              {
                topic: command.topic,
                staffKey,
                staffLabel: staffName !== '' ? staffName : 'Owner',
                noteId,
                text: command.text,
                severity,
                shiftLabel,
                now,
              },
            );

            if (command.supplierName !== undefined && command.supplierName !== '') {
              mentions.push(command.supplierName);
              this.query(
                `MATCH (n:Note {id: $noteId})
                 MERGE (sup:Supplier {key: $supKey})
                 ON CREATE SET sup.name = $supName, sup.category = 'Vendor',
                               sup.contact = '', sup.schedule = '', sup.notes = ''
                 MERGE (n)-[:MENTIONS]->(sup)`,
                {
                  noteId,
                  supKey: slugifyKey(command.supplierName),
                  supName: command.supplierName,
                },
              );
            }

            if (command.guestName !== undefined && command.guestName !== '') {
              mentions.push(command.guestName);
              this.query(
                `MATCH (n:Note {id: $noteId})
                 MERGE (g:Guest {key: $guestKey})
                 ON CREATE SET g.name = $guestName, g.allergies = 'None noted',
                               g.preferences = '', g.vipTier = 'regular',
                               g.recoveryContext = '', g.updatedAt = $now
                 MERGE (n)-[:MENTIONS]->(g)`,
                {
                  noteId,
                  guestKey: slugifyKey(command.guestName),
                  guestName: command.guestName,
                  now,
                },
              );
            }

            if (
              command.followUpReminderText !== undefined &&
              command.followUpReminderText !== ''
            ) {
              const remId = `rem-${crypto.randomUUID()}`;
              this.query(
                `MATCH (n:Note {id: $noteId}), (t:Topic {name: $topic}), (s:Staff {key: $staffKey})
                 CREATE (r:Reminder {
                   id: $remId,
                   text: $remText,
                   status: 'open',
                   dueText: $dueText,
                   priority: $priority,
                   createdAt: $now,
                   completedAt: null
                 })
                 MERGE (n)-[:TRIGGERS]->(r)
                 MERGE (s)-[:LOGGED]->(r)
                 MERGE (r)-[:ASSIGNED_TO]->(s)
                 MERGE (r)-[:ABOUT]->(t)`,
                {
                  noteId,
                  topic: command.topic,
                  staffKey,
                  remId,
                  remText: command.followUpReminderText,
                  dueText: command.followUpDueText ?? 'Next shift',
                  priority: severity === 'urgent' || severity === 'warning' ? 'high' : 'medium',
                  now,
                },
              );
            }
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
            ...this.emptyMatchEnvelope(
              `Logged shift note in Relate under ${command.topic}${mentions.length > 0 ? ` (linked to ${mentions.join(', ')})` : ''}.`,
            ),
            matchedNotes: [note],
          };
        });

      case 'create_reminder':
        return this.enqueueWrite(() => {
          const now = new Date().toISOString();
          const remId = `rem-${crypto.randomUUID()}`;
          const dueText =
            command.dueText !== undefined && command.dueText !== ''
              ? command.dueText
              : 'Next shift';
          const priority = command.priority ?? 'medium';
          const assigneeName = command.assignedTo?.trim() ?? '';
          const assigneeKey = assigneeName !== '' ? slugifyKey(assigneeName) : 'owner';

          this.runInTransaction(() => {
            this.query(
              `MERGE (t:Topic {name: $topic})
               MERGE (assignee:Staff {key: $assigneeKey})
               ON CREATE SET assignee.name = $assigneeLabel, assignee.role = 'Staff'
               MERGE (logger:Staff {key: 'owner'})
               ON CREATE SET logger.name = 'Owner', logger.role = 'Owner'
               CREATE (r:Reminder {
                 id: $remId,
                 text: $text,
                 status: 'open',
                 dueText: $dueText,
                 priority: $priority,
                 createdAt: $now,
                 completedAt: null
               })
               MERGE (logger)-[:LOGGED]->(r)
               MERGE (r)-[:ASSIGNED_TO]->(assignee)
               MERGE (r)-[:ABOUT]->(t)`,
              {
                topic: command.topic,
                assigneeKey,
                assigneeLabel: assigneeName !== '' ? assigneeName : 'Owner',
                remId,
                text: command.text,
                dueText,
                priority,
                now,
              },
            );
          });

          const reminder: MemoryReminder = {
            id: remId,
            text: command.text,
            topic: command.topic,
            status: 'open',
            dueText,
            priority,
            assignedTo: assigneeName !== '' ? assigneeName : 'Owner',
            triggeredByNote: null,
            createdAt: now,
          };

          return {
            ...this.emptyMatchEnvelope(
              `Created reminder "${command.text}" (due ${dueText}, ${priority} priority) in Relate.`,
            ),
            matchedReminders: [reminder],
          };
        });

      case 'complete_reminder':
        return this.enqueueWrite(() => {
          const now = new Date().toISOString();
          const needle = command.query.trim().toLowerCase();
          const matchedRows = this.runInTransaction(() =>
            this.query(
              `MATCH (r:Reminder {status: 'open'})
               WHERE toLower(r.id) = $needle OR toLower(r.text) CONTAINS $needle
               WITH r ORDER BY r.createdAt DESC LIMIT 1
               SET r.status = 'completed', r.completedAt = $now
               RETURN r.id AS id, r.text AS text`,
              { needle, now },
            ),
          );

          const completed = matchedRows[0];
          if (completed === undefined) {
            return this.emptyMatchEnvelope(
              `No open reminder matched "${command.query}".`,
              false,
            );
          }

          return this.emptyMatchEnvelope(
            `Completed reminder "${readStr(completed, 'text')}" in Relate.`,
          );
        });

      case 'upsert_guest':
        return this.enqueueWrite(() => {
          const now = new Date().toISOString();
          const guestKey = slugifyKey(command.name);

          const rows = this.runInTransaction(() =>
            this.query(
              `MERGE (t:Topic {name: 'VIP'})
               MERGE (g:Guest {key: $guestKey})
               ON CREATE SET g.name = $name,
                             g.allergies = coalesce($allergies, 'None noted'),
                             g.preferences = coalesce($preferences, ''),
                             g.vipTier = coalesce($vipTier, 'regular'),
                             g.recoveryContext = coalesce($recoveryContext, ''),
                             g.updatedAt = $now
               ON MATCH SET  g.name = $name,
                             g.allergies = coalesce($allergies, g.allergies),
                             g.preferences = coalesce($preferences, g.preferences),
                             g.vipTier = coalesce($vipTier, g.vipTier),
                             g.recoveryContext = coalesce($recoveryContext, g.recoveryContext),
                             g.updatedAt = $now
               MERGE (g)-[:ABOUT]->(t)
               RETURN g.key AS key, g.name AS name, g.allergies AS allergies,
                      g.preferences AS preferences, g.vipTier AS vipTier,
                      g.recoveryContext AS recoveryContext, g.updatedAt AS updatedAt`,
              {
                guestKey,
                name: command.name,
                allergies: command.allergies ?? null,
                preferences: command.preferences ?? null,
                vipTier: command.vipTier ?? null,
                recoveryContext: command.recoveryContext ?? null,
                now,
              },
            ),
          );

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

          return {
            ...this.emptyMatchEnvelope(
              `Saved guest profile for ${guest.name} in Relate (allergies: ${guest.allergies}; preferences: ${guest.preferences || 'none'}).`,
            ),
            matchedGuests: [guest],
          };
        });

      case 'upsert_supplier':
        return this.enqueueWrite(() => {
          const supKey = slugifyKey(command.name);
          const rows = this.runInTransaction(() =>
            this.query(
              `MERGE (t:Topic {name: 'Suppliers'})
               MERGE (s:Supplier {key: $supKey})
               ON CREATE SET s.name = $name,
                             s.category = $category,
                             s.contact = coalesce($contact, ''),
                             s.schedule = coalesce($schedule, ''),
                             s.notes = coalesce($notes, '')
               ON MATCH SET  s.name = $name,
                             s.category = $category,
                             s.contact = coalesce($contact, s.contact),
                             s.schedule = coalesce($schedule, s.schedule),
                             s.notes = coalesce($notes, s.notes)
               MERGE (s)-[:ABOUT]->(t)
               RETURN s.key AS key, s.name AS name, s.category AS category,
                      s.contact AS contact, s.schedule AS schedule, s.notes AS notes`,
              {
                supKey,
                name: command.name,
                category: command.category,
                contact: command.contact ?? null,
                schedule: command.schedule ?? null,
                notes: command.notes ?? null,
              },
            ),
          );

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
            ...this.emptyMatchEnvelope(`Saved supplier ${supplier.name} (${supplier.category}) in Relate.`),
            matchedSuppliers: [supplier],
          };
        });

      case 'search_memory': {
        const limit = command.limit ?? 8;
        const rawQuery = command.query.trim();
        const lowerNeedle = rawQuery.toLowerCase();

        // Combine Relate full-text index SEARCH with multi-hop Cypher entity & topic traversal
        const factRows = this.searchFacts(rawQuery, lowerNeedle, limit);
        const noteRows = this.searchNotes(rawQuery, lowerNeedle, limit);
        const guestRows = this.searchGuests(rawQuery, lowerNeedle, limit);
        const remRows = this.query(
          `MATCH (r:Reminder)
           OPTIONAL MATCH (r)-[:ABOUT]->(t:Topic)
           OPTIONAL MATCH (r)-[:ASSIGNED_TO]->(a:Staff)
           OPTIONAL MATCH (cause:Note)-[:TRIGGERS]->(r)
           WHERE toLower(r.text) CONTAINS $needle
              OR toLower(coalesce(t.name, '')) CONTAINS $needle
              OR toLower(coalesce(cause.text, '')) CONTAINS $needle
           RETURN r.id AS id, r.text AS text, coalesce(t.name, 'FrontOfHouse') AS topic,
                  r.status AS status, r.dueText AS dueText, r.priority AS priority,
                  coalesce(a.name, 'Owner') AS assignedTo, cause.text AS triggeredByNote,
                  r.createdAt AS createdAt
           ORDER BY r.createdAt DESC
           LIMIT $limit`,
          { needle: lowerNeedle, limit },
        );
        const supRows = this.query(
          `MATCH (s:Supplier)
           WHERE toLower(s.name) CONTAINS $needle
              OR toLower(s.category) CONTAINS $needle
              OR toLower(s.notes) CONTAINS $needle
           RETURN s.key AS key, s.name AS name, s.category AS category,
                  s.contact AS contact, s.schedule AS schedule, s.notes AS notes
           LIMIT $limit`,
          { needle: lowerNeedle, limit },
        );

        const matchedReminders: MemoryReminder[] = remRows.map((row) => ({
          id: readStr(row, 'id'),
          text: readStr(row, 'text'),
          topic: toMemoryTopic(readStr(row, 'topic', 'FrontOfHouse')),
          status: readStr(row, 'status') === 'completed' ? 'completed' : 'open',
          dueText: readStr(row, 'dueText'),
          priority: toPriority(readStr(row, 'priority', 'medium')),
          assignedTo: readStr(row, 'assignedTo', 'Owner'),
          triggeredByNote: readNullableStr(row, 'triggeredByNote'),
          createdAt: readStr(row, 'createdAt'),
        }));

        const matchedSuppliers: MemorySupplier[] = supRows.map((row) => ({
          key: readStr(row, 'key'),
          name: readStr(row, 'name'),
          category: readStr(row, 'category'),
          contact: readStr(row, 'contact'),
          schedule: readStr(row, 'schedule'),
          notes: readStr(row, 'notes'),
        }));

        const totalHits =
          factRows.length +
          noteRows.length +
          guestRows.length +
          matchedReminders.length +
          matchedSuppliers.length;

        return {
          ok: true,
          summary:
            totalHits > 0
              ? `Found ${String(totalHits)} connected Relate graph record(s) matching "${rawQuery}".`
              : `No specific graph records matched "${rawQuery}"; returning active shift & business briefing.`,
          briefing: this.getBriefing(),
          matchedFacts: factRows,
          matchedNotes: noteRows,
          matchedReminders,
          matchedGuests: guestRows,
          matchedSuppliers,
        };
      }

      case 'ingest_turn':
        return this.emptyMatchEnvelope(
          'Turn ingestion is orchestrated by core AI SDK memoryManager.',
        );
    }
  }

  private searchFacts(rawQuery: string, lowerNeedle: string, limit: number): MemoryFact[] {
    const byId = new Map<string, MemoryFact>();

    try {
      const ftRows = this.query(
        `MATCH (f:Fact)
         SEARCH f IN (FULLTEXT INDEX fact_ft FOR $q LIMIT $limit) SCORE AS score
         WHERE f.closedAt IS NULL
         OPTIONAL MATCH (f)-[:ABOUT]->(t:Topic)
         OPTIONAL MATCH (s:Staff)-[:LOGGED]->(f)
         OPTIONAL MATCH (f)-[:SUPERSEDES]->(prev:Fact)
         RETURN f.id AS id, f.slot AS slot, f.text AS text,
                coalesce(t.name, 'BusinessProfile') AS topic,
                coalesce(s.name, 'Owner') AS loggedBy,
                f.recordedAt AS recordedAt, prev.text AS supersededText
         ORDER BY score DESC`,
        { q: rawQuery, limit },
      );
      for (const row of ftRows) {
        const id = readStr(row, 'id');
        byId.set(id, {
          id,
          slot: readStr(row, 'slot'),
          text: readStr(row, 'text'),
          topic: toMemoryTopic(readStr(row, 'topic', 'BusinessProfile')),
          loggedBy: readStr(row, 'loggedBy', 'Owner'),
          recordedAt: readStr(row, 'recordedAt'),
          supersededText: readNullableStr(row, 'supersededText'),
        });
      }
    } catch (err: unknown) {
      logger.debug('Full-text fact search fell back to Cypher substring traversal', describeCoreError(err));
    }

    const hopRows = this.query(
      `MATCH (f:Fact)
       WHERE f.closedAt IS NULL
       OPTIONAL MATCH (f)-[:ABOUT]->(t:Topic)
       OPTIONAL MATCH (s:Staff)-[:LOGGED]->(f)
       OPTIONAL MATCH (f)-[:SUPERSEDES]->(prev:Fact)
       WHERE toLower(f.text) CONTAINS $needle
          OR toLower(f.slot) CONTAINS $needle
          OR toLower(coalesce(t.name, '')) CONTAINS $needle
       RETURN f.id AS id, f.slot AS slot, f.text AS text,
              coalesce(t.name, 'BusinessProfile') AS topic,
              coalesce(s.name, 'Owner') AS loggedBy,
              f.recordedAt AS recordedAt, prev.text AS supersededText
       ORDER BY f.recordedAt DESC
       LIMIT $limit`,
      { needle: lowerNeedle, limit },
    );
    for (const row of hopRows) {
      const id = readStr(row, 'id');
      if (!byId.has(id)) {
        byId.set(id, {
          id,
          slot: readStr(row, 'slot'),
          text: readStr(row, 'text'),
          topic: toMemoryTopic(readStr(row, 'topic', 'BusinessProfile')),
          loggedBy: readStr(row, 'loggedBy', 'Owner'),
          recordedAt: readStr(row, 'recordedAt'),
          supersededText: readNullableStr(row, 'supersededText'),
        });
      }
    }
    return [...byId.values()].slice(0, limit);
  }

  private searchNotes(rawQuery: string, lowerNeedle: string, limit: number): MemoryNote[] {
    const byId = new Map<string, MemoryNote>();

    try {
      const ftRows = this.query(
        `MATCH (n:Note)
         SEARCH n IN (FULLTEXT INDEX note_ft FOR $q LIMIT $limit) SCORE AS score
         OPTIONAL MATCH (n)-[:ABOUT]->(t:Topic)
         OPTIONAL MATCH (s:Staff)-[:LOGGED]->(n)
         RETURN n.id AS id, n.text AS text,
                coalesce(t.name, 'FrontOfHouse') AS topic,
                n.severity AS severity, n.shiftLabel AS shiftLabel,
                coalesce(s.name, 'Owner') AS loggedBy,
                COLLECT { MATCH (n)-[:MENTIONS]->(m) WHERE m.name IS NOT NULL RETURN m.name } AS mentions,
                n.createdAt AS createdAt
         ORDER BY score DESC`,
        { q: rawQuery, limit },
      );
      for (const row of ftRows) {
        const id = readStr(row, 'id');
        byId.set(id, {
          id,
          text: readStr(row, 'text'),
          topic: toMemoryTopic(readStr(row, 'topic', 'FrontOfHouse')),
          severity: toSeverity(readStr(row, 'severity', 'info')),
          shiftLabel: readStr(row, 'shiftLabel', 'Shift'),
          loggedBy: readStr(row, 'loggedBy', 'Owner'),
          mentions: readStrArray(row, 'mentions'),
          createdAt: readStr(row, 'createdAt'),
        });
      }
    } catch (err: unknown) {
      logger.debug('Full-text note search fell back to Cypher traversal', describeCoreError(err));
    }

    const hopRows = this.query(
      `MATCH (n:Note)
       OPTIONAL MATCH (n)-[:ABOUT]->(t:Topic)
       OPTIONAL MATCH (s:Staff)-[:LOGGED]->(n)
       WHERE toLower(n.text) CONTAINS $needle
          OR toLower(coalesce(t.name, '')) CONTAINS $needle
          OR EXISTS { MATCH (n)-[:MENTIONS]->(m) WHERE toLower(coalesce(m.name, '')) CONTAINS $needle }
       RETURN n.id AS id, n.text AS text,
              coalesce(t.name, 'FrontOfHouse') AS topic,
              n.severity AS severity, n.shiftLabel AS shiftLabel,
              coalesce(s.name, 'Owner') AS loggedBy,
              COLLECT { MATCH (n)-[:MENTIONS]->(m) WHERE m.name IS NOT NULL RETURN m.name } AS mentions,
              n.createdAt AS createdAt
       ORDER BY n.createdAt DESC
       LIMIT $limit`,
      { needle: lowerNeedle, limit },
    );
    for (const row of hopRows) {
      const id = readStr(row, 'id');
      if (!byId.has(id)) {
        byId.set(id, {
          id,
          text: readStr(row, 'text'),
          topic: toMemoryTopic(readStr(row, 'topic', 'FrontOfHouse')),
          severity: toSeverity(readStr(row, 'severity', 'info')),
          shiftLabel: readStr(row, 'shiftLabel', 'Shift'),
          loggedBy: readStr(row, 'loggedBy', 'Owner'),
          mentions: readStrArray(row, 'mentions'),
          createdAt: readStr(row, 'createdAt'),
        });
      }
    }
    return [...byId.values()].slice(0, limit);
  }

  private searchGuests(rawQuery: string, lowerNeedle: string, limit: number): MemoryGuest[] {
    const byKey = new Map<string, MemoryGuest>();

    try {
      const ftRows = this.query(
        `MATCH (g:Guest)
         SEARCH g IN (FULLTEXT INDEX guest_ft FOR $q LIMIT $limit) SCORE AS score
         RETURN g.key AS key, g.name AS name, g.allergies AS allergies,
                g.preferences AS preferences, g.vipTier AS vipTier,
                g.recoveryContext AS recoveryContext, g.updatedAt AS updatedAt
         ORDER BY score DESC`,
        { q: rawQuery, limit },
      );
      for (const row of ftRows) {
        const key = readStr(row, 'key');
        byKey.set(key, {
          key,
          name: readStr(row, 'name'),
          allergies: readStr(row, 'allergies', 'None noted'),
          preferences: readStr(row, 'preferences'),
          vipTier: toVipTier(readStr(row, 'vipTier', 'regular')),
          recoveryContext: readStr(row, 'recoveryContext'),
          updatedAt: readStr(row, 'updatedAt'),
        });
      }
    } catch (err: unknown) {
      logger.debug('Full-text guest search fell back to Cypher substring match', describeCoreError(err));
    }

    const subRows = this.query(
      `MATCH (g:Guest)
       WHERE toLower(g.name) CONTAINS $needle
          OR toLower(g.allergies) CONTAINS $needle
          OR toLower(g.preferences) CONTAINS $needle
       RETURN g.key AS key, g.name AS name, g.allergies AS allergies,
              g.preferences AS preferences, g.vipTier AS vipTier,
              g.recoveryContext AS recoveryContext, g.updatedAt AS updatedAt
       LIMIT $limit`,
      { needle: lowerNeedle, limit },
    );
    for (const row of subRows) {
      const key = readStr(row, 'key');
      if (!byKey.has(key)) {
        byKey.set(key, {
          key,
          name: readStr(row, 'name'),
          allergies: readStr(row, 'allergies', 'None noted'),
          preferences: readStr(row, 'preferences'),
          vipTier: toVipTier(readStr(row, 'vipTier', 'regular')),
          recoveryContext: readStr(row, 'recoveryContext'),
          updatedAt: readStr(row, 'updatedAt'),
        });
      }
    }
    return [...byKey.values()].slice(0, limit);
  }

  public close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      if (this.storePath !== ':memory:') {
        this.db.checkpoint();
      }
    } catch (err: unknown) {
      logger.warn('Failed to checkpoint Relate memory store during close', describeCoreError(err));
    }
    try {
      this.conn.close();
    } catch (err: unknown) {
      logger.warn('Failed to close Relate connection', describeCoreError(err));
    }
    try {
      this.db.close();
    } catch (err: unknown) {
      logger.warn('Failed to close Relate database handle', describeCoreError(err));
    }
  }
}
