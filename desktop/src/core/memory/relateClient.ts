import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  Database,
  RelateError,
  type Connection,
  type ParamValue,
  type Row,
} from '@relate/relate';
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
  type ProactiveReminderEvent,
} from '@pos/shared/memory';
import { createCoreLogger, describeCoreError } from '../logger';
import { normalizeReminderDueTime } from '../shared/time';
import { FACT_VECTOR_DIMENSIONS, computeSemanticVector16 } from './semanticVector';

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

export function buildProactiveReminderSpeech(reminder: MemoryReminder): string {
  const base = `Hey, not to scare you, but you said I should remind you about something: ${reminder.text}`;
  if (reminder.triggeredByNote !== null && reminder.triggeredByNote !== '') {
    return `${base} That came from the shift note: ${reminder.triggeredByNote}`;
  }
  return base;
}

/**
 * Official Relate 1.6.0 Schema (`https://relatedb.ai/docs/guides/agents/model-agent-memory.md`
 * & `https://relatedb.ai/skills/relate-agent-memory/references/provenance.md`):
 * - `:Entity` base uniqueness constraint + domain label constraints
 * - `:Episode` provenance nodes (`(:Fact)-[:FROM]->(:Episode)-[:MENTIONS]->(:Entity)`)
 * - Bi-temporal `:Fact` nodes (`validFrom`, `validTo`, `recordedAt`, `closedAt` as `datetime(...)`)
 * - `VECTOR INDEX fact_embedding` with `WITH [f.closedAt]` pre-filter
 * - `FULLTEXT INDEX` on `:Fact`, `:Note`, `:Guest`
 * - `:Session` + `:ToolCall` `NODE KEY (c.session, c.seq)` + `:HAS_CALL` typed timestamp constraints
 */
const SCHEMA_DDL: readonly string[] = [
  'CREATE CONSTRAINT entity_key IF NOT EXISTS FOR (e:Entity) REQUIRE e.entityKey IS UNIQUE',
  'CREATE CONSTRAINT episode_id IF NOT EXISTS FOR (ep:Episode) REQUIRE ep.id IS UNIQUE',
  'CREATE CONSTRAINT session_id IF NOT EXISTS FOR (s:Session) REQUIRE s.id IS UNIQUE',
  'CREATE CONSTRAINT call_key IF NOT EXISTS FOR (c:ToolCall) REQUIRE (c.session, c.seq) IS NODE KEY',
  'CREATE CONSTRAINT has_call_ts IF NOT EXISTS FOR ()-[h:HAS_CALL]-() REQUIRE h.ts IS :: INTEGER',
  'CREATE CONSTRAINT has_call_ts_nn IF NOT EXISTS FOR ()-[h:HAS_CALL]-() REQUIRE h.ts IS NOT NULL',
  'CREATE CONSTRAINT business_key IF NOT EXISTS FOR (b:Business) REQUIRE b.key IS UNIQUE',
  'CREATE CONSTRAINT staff_key IF NOT EXISTS FOR (s:Staff) REQUIRE s.key IS UNIQUE',
  'CREATE CONSTRAINT topic_name IF NOT EXISTS FOR (t:Topic) REQUIRE t.name IS UNIQUE',
  'CREATE CONSTRAINT guest_key IF NOT EXISTS FOR (g:Guest) REQUIRE g.key IS UNIQUE',
  'CREATE CONSTRAINT supplier_key IF NOT EXISTS FOR (sup:Supplier) REQUIRE sup.key IS UNIQUE',
  'CREATE CONSTRAINT fact_id IF NOT EXISTS FOR (f:Fact) REQUIRE f.id IS UNIQUE',
  'CREATE CONSTRAINT note_id IF NOT EXISTS FOR (n:Note) REQUIRE n.id IS UNIQUE',
  'CREATE CONSTRAINT reminder_id IF NOT EXISTS FOR (r:Reminder) REQUIRE r.id IS UNIQUE',
  'CREATE INDEX fact_slot IF NOT EXISTS FOR (f:Fact) ON (f.slot)',
  'CREATE INDEX reminder_status IF NOT EXISTS FOR (r:Reminder) ON (r.status)',
  `CREATE VECTOR INDEX fact_embedding IF NOT EXISTS FOR (f:Fact) ON (f.embedding) WITH [f.closedAt] OPTIONS {indexConfig: {\`vector.dimensions\`: ${String(FACT_VECTOR_DIMENSIONS)}, \`vector.similarity_function\`: 'cosine'}}`,
  'CREATE FULLTEXT INDEX fact_ft IF NOT EXISTS FOR (f:Fact) ON EACH [f.text, f.slot]',
  'CREATE FULLTEXT INDEX note_ft IF NOT EXISTS FOR (n:Note) ON EACH [n.text, n.shiftLabel]',
  'CREATE FULLTEXT INDEX guest_ft IF NOT EXISTS FOR (g:Guest) ON EACH [g.name, g.allergies, g.preferences, g.recoveryContext]',
];

/**
 * Single-writer embedded Relate (`@relate/relate`) graph client owning `./data/memory.rl`.
 * Implements the official `relatedb.ai` agent memory model:
 * multi-label `:Entity` nodes, `:Episode` provenance, bi-temporal `:Fact` intervals,
 * `VECTOR INDEX` + `FULLTEXT INDEX` hybrid recall, and `:Session`/`:ToolCall` audit traces.
 */
export class RelateMemoryClient {
  private readonly storePath: string;
  private readonly db: Database;
  private readonly conn: Connection;
  private readonly sessionId: string;
  private callSeq = 0;
  private writeChain: Promise<unknown> = Promise.resolve();
  private closed = false;

  public constructor(storePath: string) {
    if (storePath !== ':memory:') {
      mkdirSync(dirname(storePath), { recursive: true });
    }
    this.storePath = storePath;
    this.sessionId = `session-${crypto.randomUUID()}`;
    this.db = Database.open(storePath, { readOnly: false });
    this.conn = this.db.connect();
    this.conn.setStatementTimeout(5_000);
    this.applySchemaAndPrepareGraph();
  }

  private query(cypher: string, params?: Record<string, ParamValue>): Row[] {
    const res = params !== undefined ? this.conn.query(cypher, params) : this.conn.query(cypher);
    return res.rows;
  }

  /**
   * Executes a write transaction with Relate's official typed retry policy (ADR-0745):
   * retries at most once ONLY when `err instanceof RelateError && err.retryable === true`.
   */
  private runInTransaction<T>(work: () => T): T {
    let attempts = 0;
    for (;;) {
      attempts += 1;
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
          logger.warn(
            'Rollback after Relate transaction failure also threw',
            describeCoreError(rbErr),
          );
        }
        if (err instanceof RelateError && err.retryable && attempts < 2) {
          logger.warn('Retrying retryable Relate write conflict', {
            code: err.code,
            kind: err.kind,
          });
          continue;
        }
        throw err;
      }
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

  /**
   * Appends a `:ToolCall` audit node inside the active transaction (`provenance.md`),
   * linking `(:Session)-[:HAS_CALL {ts}]->(:ToolCall)-[:TOUCHED]->(target)` atomically.
   */
  private recordToolCallAuditInTx(params: {
    readonly tool: string;
    readonly ask: string;
    readonly status: 'committed' | 'read' | 'rolled_back';
    readonly rows: number;
    readonly touchedFactIds?: readonly string[];
    readonly touchedNoteIds?: readonly string[];
    readonly touchedReminderIds?: readonly string[];
    readonly touchedEntityKeys?: readonly string[];
  }): void {
    this.callSeq += 1;
    const seq = this.callSeq;
    const ts = Date.now();
    this.query(
      `MERGE (s:Session {id: $sessionId})
       ON CREATE SET s.startedAt = datetime($nowIso)
       CREATE (s)-[:HAS_CALL {ts: $ts}]->(c:ToolCall {
         session: $sessionId,
         seq: $seq,
         name: $tool,
         ask: $ask,
         status: $status,
         rows: $rows
       })
       WITH c
       CALL (c) {
         UNWIND $factIds AS fid
         MATCH (f:Fact {id: fid})
         MERGE (c)-[:TOUCHED]->(f)
       }
       CALL (c) {
         UNWIND $noteIds AS nid
         MATCH (n:Note {id: nid})
         MERGE (c)-[:TOUCHED]->(n)
       }
       CALL (c) {
         UNWIND $remIds AS rid
         MATCH (r:Reminder {id: rid})
         MERGE (c)-[:TOUCHED]->(r)
       }
       CALL (c) {
         UNWIND $entityKeys AS ekey
         MATCH (e:Entity {entityKey: ekey})
         MERGE (c)-[:TOUCHED]->(e)
       }`,
      {
        sessionId: this.sessionId,
        nowIso: new Date(ts).toISOString(),
        ts,
        seq,
        tool: params.tool,
        ask: params.ask.slice(0, 300),
        status: params.status,
        rows: params.rows,
        factIds: [...(params.touchedFactIds ?? [])],
        noteIds: [...(params.touchedNoteIds ?? [])],
        remIds: [...(params.touchedReminderIds ?? [])],
        entityKeys: [...(params.touchedEntityKeys ?? [])],
      },
    );
  }

  private applySchemaAndPrepareGraph(): void {
    for (const ddl of SCHEMA_DDL) {
      this.conn.query(ddl);
    }
    const countRow = this.query('MATCH (n) RETURN count(n) AS n')[0];
    const existingNodes = countRow !== undefined ? readInt(countRow, 'n') : 0;
    if (existingNodes > 0) {
      this.migrateExistingGraphIfNeeded();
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

  /**
   * Idempotently upgrades pre-existing `.rl` stores in place without deleting any data
   * (`AGENTS.md §6.3`), backfilling `:Entity` labels, bi-temporal `datetime(...)` properties,
   * 16-dim `vector(...)` embeddings, and `:Episode` provenance links.
   */
  private migrateExistingGraphIfNeeded(): void {
    const needsEntityMigration =
      readInt(
        this.query(
          `MATCH (n)
           WHERE (n:Business OR n:Staff OR n:Topic OR n:Supplier OR n:Guest) AND NOT n:Entity
           RETURN count(n) AS c`,
        )[0] ?? {},
        'c',
      ) > 0;

    const unembeddedFacts = this.query(
      'MATCH (f:Fact) WHERE f.embedding IS NULL OR f.validFrom IS NULL RETURN f.id AS id, f.text AS text, toString(f.recordedAt) AS rec, CASE WHEN f.closedAt IS NULL THEN null ELSE toString(f.closedAt) END AS cls',
    );

    if (!needsEntityMigration && unembeddedFacts.length === 0) {
      return;
    }

    this.runInTransaction(() => {
      this.query(
        "MATCH (b:Business) WHERE NOT b:Entity SET b:Entity, b.entityKey = 'business:' + b.key",
      );
      this.query(
        "MATCH (s:Staff) WHERE NOT s:Entity SET s:Entity, s.entityKey = 'staff:' + s.key",
      );
      this.query(
        "MATCH (t:Topic) WHERE NOT t:Entity SET t:Entity, t.entityKey = 'topic:' + toLower(t.name)",
      );
      this.query(
        "MATCH (sup:Supplier) WHERE NOT sup:Entity SET sup:Entity, sup.entityKey = 'supplier:' + sup.key",
      );
      this.query(
        "MATCH (g:Guest) WHERE NOT g:Entity SET g:Entity, g.entityKey = 'guest:' + g.key",
      );

      if (unembeddedFacts.length > 0) {
        this.query(
          `MERGE (ep:Episode {id: 'ep-seed-baseline'})
           ON CREATE SET ep.session = 'seed', ep.kind = 'seed',
                         ep.at = datetime('2026-12-09T08:15:00.000Z'),
                         ep.text = 'Initial restaurant operational memory baseline'`,
        );

        for (const row of unembeddedFacts) {
          const fid = readStr(row, 'id');
          const ftext = readStr(row, 'text');
          const rec = readStr(row, 'rec', '2026-12-09T08:15:00.000Z');
          const cls = readNullableStr(row, 'cls');
          const vec = computeSemanticVector16(ftext);

          this.query(
            `MATCH (f:Fact {id: $fid}), (ep:Episode {id: 'ep-seed-baseline'})
             SET f.recordedAt = datetime($rec),
                 f.validFrom = coalesce(f.validFrom, datetime($rec)),
                 f.closedAt = CASE WHEN $cls IS NULL THEN null ELSE datetime($cls) END,
                 f.validTo = CASE WHEN $cls IS NULL THEN null ELSE coalesce(f.validTo, datetime($cls)) END,
                 f.embedding = vector($vec, ${String(FACT_VECTOR_DIMENSIONS)}, FLOAT32)
             MERGE (f)-[:FROM]->(ep)`,
            {
              fid,
              rec,
              cls,
              vec,
            },
          );
        }
      }
    });
  }

  private seedConnectedRestaurantGraph(): void {
    const t0Valid = '2026-11-15T00:00:00.000Z';
    const t0Record = '2026-12-01T09:00:00.000Z';
    const t1Valid = '2026-12-07T00:00:00.000Z';
    const t1Record = '2026-12-09T08:15:00.000Z';
    const t2Record = '2026-12-09T10:30:00.000Z';

    this.query(
      `UNWIND $topics AS topicName
       MERGE (t:Entity:Topic {name: topicName})
       SET t.entityKey = 'topic:' + toLower(topicName)`,
      { topics: [...MEMORY_TOPICS] },
    );

    this.query(
      `MERGE (b:Entity:Business {key: 'primary'})
       SET b.entityKey = 'business:primary',
           b.name = $bName, b.revenueRange = $rev, b.teamSize = $team, b.updatedAt = $now
       MERGE (owner:Entity:Staff {key: 'owner'})
       SET owner.entityKey = 'staff:owner', owner.name = 'Owner', owner.role = 'Owner'
       MERGE (owner)-[:OWNS]->(b)
       MERGE (chef:Entity:Staff {key: 'elena-vance'})
       SET chef.entityKey = 'staff:elena-vance', chef.name = 'Elena Vance', chef.role = 'Head Chef'
       MERGE (lead:Entity:Staff {key: 'devon-brooks'})
       SET lead.entityKey = 'staff:devon-brooks', lead.name = 'Devon Brooks', lead.role = 'Floor Lead'`,
      {
        bName: 'Maya Kitchen',
        rev: '$25k – $100k / mo',
        team: '6–15 staff',
        now: t2Record,
      },
    );

    this.query(
      `UNWIND $suppliers AS sup
       MERGE (s:Entity:Supplier {key: sup.key})
       SET s.entityKey = 'supplier:' + sup.key,
           s.name = sup.name, s.category = sup.category, s.contact = sup.contact,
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

    const oldBeefText =
      'Primary protein supplier is Creekstone Distributors (Wednesday afternoon delivery).';
    const newBeefText =
      'Primary chicken & smash-burger beef supplier is Hudson Valley Farms — deliveries Tue & Fri before 8:00 AM; always check cold-chain seal.';
    const prefText =
      'Owner prefers shift briefings summarized with cash drawer variance first, top category revenue second, and vendor/equipment alerts third.';
    const compText =
      'Floor leads may comp up to $25 for guest service recovery without owner PIN, provided a guest note is logged in Maya.';
    const prepText =
      'Weekday lunch par is 30 Grilled Chicken Bowls prepped by 11:15 AM; restock alert threshold is 8 bowls.';

    // Episodes + Bi-temporal Facts with 16-dim typed FLOAT32 vectors (`model-agent-memory.md`)
    this.query(
      `MATCH (owner:Staff {key: 'owner'}), (tSup:Topic {name: 'Suppliers'}),
             (tPref:Topic {name: 'OwnerPreferences'}), (tFoh:Topic {name: 'FrontOfHouse'}),
             (tKit:Topic {name: 'Kitchen'}), (hvf:Supplier {key: 'hudson-valley-farms'})
       CREATE (ep0:Episode {
         id: 'ep-seed-01',
         session: 'seed',
         kind: 'seed',
         at: datetime($t0Record),
         text: 'Initial vendor onboarding note for Creekstone Distributors'
       })
       CREATE (ep1:Episode {
         id: 'ep-seed-02',
         session: 'seed',
         kind: 'voice_turn',
         at: datetime($t1Record),
         text: 'Owner voice briefing: switched primary protein to Hudson Valley Farms effective Dec 7, plus briefing and comp SOPs'
       })
       CREATE (ep2:Episode {
         id: 'ep-seed-03',
         session: 'seed',
         kind: 'chat_turn',
         at: datetime($t2Record),
         text: 'Head Chef set weekday lunch prep par for Grilled Chicken Bowls'
       })
       MERGE (ep1)-[:MENTIONS]->(hvf)
       MERGE (ep1)-[:MENTIONS]->(owner)
       CREATE (fOld:Fact {
         id: 'fact-seed-beef-old',
         slot: 'supplier/primary-protein',
         text: $oldBeefText,
         validFrom: datetime($t0Valid),
         validTo: datetime($t1Valid),
         recordedAt: datetime($t0Record),
         closedAt: datetime($t1Record),
         embedding: vector($oldBeefVec, ${String(FACT_VECTOR_DIMENSIONS)}, FLOAT32)
       })
       CREATE (fNew:Fact {
         id: 'fact-seed-beef-current',
         slot: 'supplier/primary-protein',
         text: $newBeefText,
         validFrom: datetime($t1Valid),
         validTo: null,
         recordedAt: datetime($t1Record),
         closedAt: null,
         embedding: vector($newBeefVec, ${String(FACT_VECTOR_DIMENSIONS)}, FLOAT32)
       })
       CREATE (fPref:Fact {
         id: 'fact-seed-owner-briefing',
         slot: 'owner/closing-report-style',
         text: $prefText,
         validFrom: datetime($t1Record),
         validTo: null,
         recordedAt: datetime($t1Record),
         closedAt: null,
         embedding: vector($prefVec, ${String(FACT_VECTOR_DIMENSIONS)}, FLOAT32)
       })
       CREATE (fComp:Fact {
         id: 'fact-seed-comp-policy',
         slot: 'policy/service-recovery-comp',
         text: $compText,
         validFrom: datetime($t1Record),
         validTo: null,
         recordedAt: datetime($t1Record),
         closedAt: null,
         embedding: vector($compVec, ${String(FACT_VECTOR_DIMENSIONS)}, FLOAT32)
       })
       CREATE (fPrep:Fact {
         id: 'fact-seed-lunch-par',
         slot: 'kitchen/lunch-prep-par',
         text: $prepText,
         validFrom: datetime($t2Record),
         validTo: null,
         recordedAt: datetime($t2Record),
         closedAt: null,
         embedding: vector($prepVec, ${String(FACT_VECTOR_DIMENSIONS)}, FLOAT32)
       })
       MERGE (fOld)-[:FROM]->(ep0)
       MERGE (fNew)-[:FROM]->(ep1)
       MERGE (fPref)-[:FROM]->(ep1)
       MERGE (fComp)-[:FROM]->(ep1)
       MERGE (fPrep)-[:FROM]->(ep2)
       MERGE (owner)-[:LOGGED]->(fOld)
       MERGE (fOld)-[:ABOUT]->(tSup)
       MERGE (owner)-[:LOGGED]->(fNew)
       MERGE (fNew)-[:ABOUT]->(tSup)
       MERGE (fNew)-[:ABOUT]->(hvf)
       MERGE (fNew)-[:MENTIONS]->(hvf)
       MERGE (fNew)-[:SUPERSEDES]->(fOld)
       MERGE (owner)-[:LOGGED]->(fPref)
       MERGE (fPref)-[:ABOUT]->(tPref)
       MERGE (owner)-[:LOGGED]->(fComp)
       MERGE (fComp)-[:ABOUT]->(tFoh)
       MERGE (owner)-[:LOGGED]->(fPrep)
       MERGE (fPrep)-[:ABOUT]->(tKit)`,
      {
        t0Valid,
        t0Record,
        t1Valid,
        t1Record,
        t2Record,
        oldBeefText,
        newBeefText,
        prefText,
        compText,
        prepText,
        oldBeefVec: computeSemanticVector16(oldBeefText),
        newBeefVec: computeSemanticVector16(newBeefText),
        prefVec: computeSemanticVector16(prefText),
        compVec: computeSemanticVector16(compText),
        prepVec: computeSemanticVector16(prepText),
      },
    );

    // Regular & VIP Guests (`:Entity:Guest`)
    this.query(
      `MATCH (tVip:Topic {name: 'VIP'})
       MERGE (g1:Entity:Guest {key: 'sarah-jenkins'})
       SET g1.entityKey = 'guest:sarah-jenkins',
           g1.name = 'Sarah Jenkins',
           g1.allergies = 'SEVERE peanut & shellfish allergy — dedicated clean tongs and prep board',
           g1.preferences = 'Window booth #4, Sparkling Yuzu no ice, Grilled Chicken Bowl dressing on side',
           g1.vipTier = 'vip',
           g1.recoveryContext = 'Waited 22 min last Friday; comp a Matcha Cold Foam on her next visit',
           g1.updatedAt = $t2Record
       MERGE (g1)-[:ABOUT]->(tVip)
       MERGE (g2:Entity:Guest {key: 'marcus-vance'})
       SET g2.entityKey = 'guest:marcus-vance',
           g2.name = 'Marcus Vance',
           g2.allergies = 'Dairy intolerance (oat milk only, no butter on bun)',
           g2.preferences = 'Iced Oat Latte double shot and Double Smash Burger no cheese',
           g2.vipTier = 'owner_circle',
           g2.recoveryContext = 'Neighborhood regular & friend of owner; always print itemized thermal receipt',
           g2.updatedAt = $t2Record
       MERGE (g2)-[:ABOUT]->(tVip)`,
      { t2Record },
    );

    // Connected Shift Notes -> [:TRIGGERS] -> Open Reminders
    this.query(
      `MATCH (chef:Staff {key: 'elena-vance'}), (lead:Staff {key: 'devon-brooks'}),
             (owner:Staff {key: 'owner'}),
             (tSup:Topic {name: 'Suppliers'}), (tKit:Topic {name: 'Kitchen'}),
             (oat:Supplier {key: 'oatside-roasters'}),
             (ep1:Episode {id: 'ep-seed-02'}), (ep2:Episode {id: 'ep-seed-03'})
       CREATE (n1:Note {
         id: 'note-seed-oatside-short',
         text: 'Oatside Roasters shorted 1 case of barista oat milk on morning invoice #OR-418; driver signed shortage slip.',
         severity: 'warning',
         shiftLabel: 'Morning Prep',
         createdAt: $t1Record
       })
       CREATE (r1:Reminder {
         id: 'rem-seed-oatside-credit',
         text: 'Verify $38 credit from Oatside Roasters for shorted oat milk case on invoice #OR-418 before Monday order.',
         status: 'open',
         dueText: 'Tomorrow 9:00 AM',
         dueAt: null,
         spokenAt: null,
         priority: 'high',
         createdAt: $t1Record,
         completedAt: null
       })
       MERGE (n1)-[:FROM]->(ep1)
       MERGE (r1)-[:FROM]->(ep1)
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
         createdAt: $t2Record
       })
       CREATE (r2:Reminder {
         id: 'rem-seed-espresso-gasket',
         text: 'Swap group-head #2 silicone gasket after closing flush tonight.',
         status: 'open',
         dueText: 'Tonight 10:00 PM',
         dueAt: null,
         spokenAt: null,
         priority: 'medium',
         createdAt: $t2Record,
         completedAt: null
       })
       MERGE (n2)-[:FROM]->(ep2)
       MERGE (r2)-[:FROM]->(ep2)
       MERGE (lead)-[:LOGGED]->(n2)
       MERGE (n2)-[:ABOUT]->(tKit)
       MERGE (n2)-[:TRIGGERS]->(r2)
       MERGE (lead)-[:LOGGED]->(r2)
       MERGE (r2)-[:ASSIGNED_TO]->(lead)
       MERGE (r2)-[:ABOUT]->(tKit)`,
      { t1Record, t2Record },
    );

    this.recordToolCallAuditInTx({
      tool: 'seed_graph',
      ask: 'Initialize canonical Relate 1.6.0 restaurant memory graph',
      status: 'committed',
      rows: 4,
      touchedFactIds: [
        'fact-seed-beef-current',
        'fact-seed-owner-briefing',
        'fact-seed-comp-policy',
        'fact-seed-lunch-par',
      ],
    });
  }

  public getStats(): MemoryGraphStats {
    const nodeRow = this.query('MATCH (n) RETURN count(n) AS c')[0];
    const relRow = this.query('MATCH ()-[r]->() RETURN count(r) AS c')[0];
    const factRow = this.query('MATCH (f:Fact) WHERE f.closedAt IS NULL RETURN count(f) AS c')[0];
    const remRow = this.query("MATCH (r:Reminder {status: 'open'}) RETURN count(r) AS c")[0];
    const guestRow = this.query('MATCH (g:Guest) RETURN count(g) AS c')[0];
    const noteRow = this.query('MATCH (n:Note) RETURN count(n) AS c')[0];
    const epRow = this.query('MATCH (ep:Episode) RETURN count(ep) AS c')[0];
    const callRow = this.query('MATCH (c:ToolCall) RETURN count(c) AS c')[0];

    return {
      storePath: this.storePath,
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
  public findViolatingFactSlots(): string[] {
    const rows = this.query(
      `MATCH (f:Fact)
       WHERE f.closedAt IS NULL
       WITH f.slot AS slot, count(*) AS current
       WHERE current > 1
       RETURN slot`,
    );
    return rows.map((r) => readStr(r, 'slot')).filter((s) => s !== '');
  }

  /**
   * Claims any open `:Reminder` nodes whose `dueAt <= datetime($nowIso)` and `spokenAt IS NULL`,
   * atomically stamping `spokenAt` inside a serialized transaction so Maya speaks each due
   * reminder out loud proactively exactly once without user click.
   */
  public claimDueReminders(now: Date = new Date()): Promise<ProactiveReminderEvent[]> {
    if (this.closed) return Promise.resolve([]);
    const nowIso = now.toISOString();

    const candidateRows = this.query(
      `MATCH (r:Reminder {status: 'open'})
       WHERE r.dueAt IS NOT NULL AND r.spokenAt IS NULL AND r.dueAt <= datetime($nowIso)
       RETURN r.id AS id
       LIMIT 5`,
      { nowIso },
    );
    if (candidateRows.length === 0) {
      return Promise.resolve([]);
    }

    return this.enqueueWrite(() => {
      if (this.closed) return [];
      return this.runInTransaction(() => {
        const claimedRows = this.query(
          `MATCH (r:Reminder {status: 'open'})
           WHERE r.dueAt IS NOT NULL AND r.spokenAt IS NULL AND r.dueAt <= datetime($nowIso)
           WITH r ORDER BY r.dueAt ASC LIMIT 5
           SET r.spokenAt = datetime($nowIso)
           WITH r
           OPTIONAL MATCH (r)-[:ABOUT]->(t:Topic)
           OPTIONAL MATCH (r)-[:ASSIGNED_TO]->(assignee:Staff)
           OPTIONAL MATCH (cause:Note)-[:TRIGGERS]->(r)
           RETURN r.id AS id, r.text AS text,
                  coalesce(t.name, 'FrontOfHouse') AS topic,
                  r.dueText AS dueText,
                  toString(r.dueAt) AS dueAtIso,
                  toString(r.spokenAt) AS spokenAtIso,
                  r.priority AS priority,
                  coalesce(assignee.name, 'Owner') AS assignedTo,
                  cause.text AS triggeredByNote,
                  r.createdAt AS createdAt`,
          { nowIso },
        );

        if (claimedRows.length === 0) return [];

        const events: ProactiveReminderEvent[] = claimedRows.map((row) => {
          const reminder: MemoryReminder = {
            id: readStr(row, 'id'),
            text: readStr(row, 'text'),
            topic: toMemoryTopic(readStr(row, 'topic', 'FrontOfHouse')),
            status: 'open',
            dueText: readStr(row, 'dueText', 'Now'),
            dueAtIso: readNullableStr(row, 'dueAtIso'),
            spokenAtIso: readNullableStr(row, 'spokenAtIso'),
            priority: toPriority(readStr(row, 'priority', 'high')),
            assignedTo: readStr(row, 'assignedTo', 'Owner'),
            triggeredByNote: readNullableStr(row, 'triggeredByNote'),
            createdAt: readStr(row, 'createdAt', nowIso),
          };
          return {
            reminder,
            spokenPrompt: buildProactiveReminderSpeech(reminder),
          };
        });

        this.recordToolCallAuditInTx({
          tool: 'proactive_reminder_speak',
          ask: `Claimed ${String(events.length)} due reminder(s) at ${nowIso}`,
          status: 'committed',
          rows: events.length,
          touchedReminderIds: events.map((e) => e.reminder.id),
        });

        return events;
      });
    });
  }

  private mapFactRow(row: Row): MemoryFact {
    const history = readStrArray(row, 'supersedesHistory');
    const directSuperseded = readNullableStr(row, 'supersededText') ?? history[0] ?? null;
    return {
      id: readStr(row, 'id'),
      slot: readStr(row, 'slot'),
      text: readStr(row, 'text'),
      topic: toMemoryTopic(readStr(row, 'topic', 'BusinessProfile')),
      loggedBy: readStr(row, 'loggedBy', 'Owner'),
      recordedAt: readStr(row, 'recordedAt'),
      validFrom: readStr(row, 'validFrom', readStr(row, 'recordedAt')),
      validTo: readNullableStr(row, 'validTo'),
      supersededText: directSuperseded,
      supersedesHistory: history,
      aboutEntities: readStrArray(row, 'aboutEntities'),
      episodeKind: readNullableStr(row, 'episodeKind'),
      evidenceText: readNullableStr(row, 'evidenceText'),
    };
  }

  private queryActiveFacts(limit = 15): MemoryFact[] {
    const rows = this.query(
      `MATCH (f:Fact)
       WHERE f.closedAt IS NULL
       OPTIONAL MATCH (f)-[:ABOUT]->(t:Topic)
       OPTIONAL MATCH (s:Staff)-[:LOGGED]->(f)
       OPTIONAL MATCH (f)-[:FROM]->(ep:Episode)
       OPTIONAL MATCH (f)-[:SUPERSEDES]->(prev:Fact)
       RETURN f.id AS id, f.slot AS slot, f.text AS text,
              coalesce(t.name, 'BusinessProfile') AS topic,
              coalesce(s.name, 'Owner') AS loggedBy,
              toString(f.recordedAt) AS recordedAt,
              CASE WHEN f.validFrom IS NULL THEN toString(f.recordedAt) ELSE toString(f.validFrom) END AS validFrom,
              CASE WHEN f.validTo IS NULL THEN null ELSE toString(f.validTo) END AS validTo,
              prev.text AS supersededText,
              COLLECT { MATCH (f)-[:SUPERSEDES]->{1,10}(old:Fact) RETURN old.text } AS supersedesHistory,
              COLLECT { MATCH (f)-[:ABOUT]->(e:Entity) WHERE e.name IS NOT NULL RETURN e.name ORDER BY e.name } AS aboutEntities,
              ep.kind AS episodeKind,
              ep.text AS evidenceText
       ORDER BY f.recordedAt DESC
       LIMIT $limit`,
      { limit },
    );
    return rows.map((row) => this.mapFactRow(row));
  }

  private queryOpenReminders(limit = 12): MemoryReminder[] {
    const rows = this.query(
      `MATCH (r:Reminder {status: 'open'})
       OPTIONAL MATCH (r)-[:ABOUT]->(t:Topic)
       OPTIONAL MATCH (r)-[:ASSIGNED_TO]->(assignee:Staff)
       OPTIONAL MATCH (cause:Note)-[:TRIGGERS]->(r)
       RETURN r.id AS id, r.text AS text,
              coalesce(t.name, 'FrontOfHouse') AS topic,
              r.status AS status, r.dueText AS dueText,
              CASE WHEN r.dueAt IS NULL THEN null ELSE toString(r.dueAt) END AS dueAtIso,
              CASE WHEN r.spokenAt IS NULL THEN null ELSE toString(r.spokenAt) END AS spokenAtIso,
              r.priority AS priority,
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
      dueAtIso: readNullableStr(row, 'dueAtIso'),
      spokenAtIso: readNullableStr(row, 'spokenAtIso'),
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
            this.recordToolCallAuditInTx({
              tool: 'sync_owner_business',
              ask: `${command.ownerName} · ${command.businessName}`,
              status: 'committed',
              rows: 1,
              touchedEntityKeys: ['business:primary', 'staff:owner'],
            });
          });
          return this.emptyMatchEnvelope(
            `Synced owner "${command.ownerName}" and business "${command.businessName}" into Relate graph.`,
          );
        });

      case 'remember_fact':
        return this.enqueueWrite(() => {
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

          const replacedText = this.runInTransaction(() => {
            const supersededRows = this.query(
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
                sessionId: this.sessionId,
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
            this.recordToolCallAuditInTx({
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
            ...this.emptyMatchEnvelope(summary),
            matchedFacts: [createdFact],
          };
        });

      case 'log_note':
        return this.enqueueWrite(() => {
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

          this.runInTransaction(() => {
            this.query(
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
                sessionId: this.sessionId,
                noteId,
                text: command.text,
                severity,
                shiftLabel,
                now,
              },
            );

            if (command.supplierName !== undefined && command.supplierName !== '') {
              mentions.push(command.supplierName);
              const supKey = slugifyKey(command.supplierName);
              this.query(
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
                  supName: command.supplierName,
                },
              );
            }

            if (command.guestName !== undefined && command.guestName !== '') {
              mentions.push(command.guestName);
              const guestKey = slugifyKey(command.guestName);
              this.query(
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
              touchedReminderIds.push(remId);
              const normalizedDue = normalizeReminderDueTime(
                command.followUpDueText,
                command.followUpReminderText,
                nowDate,
              );
              this.query(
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
                  noteId,
                  topic: command.topic,
                  staffKey,
                  episodeId,
                  remId,
                  remText: command.followUpReminderText,
                  dueText: normalizedDue.dueText,
                  dueAtIso: normalizedDue.dueAtIso,
                  priority: severity === 'urgent' || severity === 'warning' ? 'high' : 'medium',
                  now,
                },
              );
            }

            this.recordToolCallAuditInTx({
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
            ...this.emptyMatchEnvelope(
              `Logged shift note in Relate under ${command.topic}${mentions.length > 0 ? ` (linked to ${mentions.join(', ')})` : ''}.`,
            ),
            matchedNotes: [note],
          };
        });

      case 'create_reminder':
        return this.enqueueWrite(() => {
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

          this.runInTransaction(() => {
            this.query(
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
                sessionId: this.sessionId,
                remId,
                text: command.text,
                dueText: normalizedDue.dueText,
                dueAtIso: normalizedDue.dueAtIso,
                priority,
                now,
              },
            );
            this.recordToolCallAuditInTx({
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
            ...this.emptyMatchEnvelope(
              `Created reminder "${command.text}" (due ${normalizedDue.dueText}, ${priority} priority) in Relate.`,
            ),
            matchedReminders: [reminder],
          };
        });

      case 'complete_reminder':
        return this.enqueueWrite(() => {
          const now = new Date().toISOString();
          const needle = command.query.trim().toLowerCase();
          const matchedRows = this.runInTransaction(() => {
            const rows = this.query(
              `MATCH (r:Reminder {status: 'open'})
               WHERE toLower(r.id) = $needle OR toLower(r.text) CONTAINS $needle
               WITH r ORDER BY r.createdAt DESC LIMIT 1
               SET r.status = 'completed', r.completedAt = $now
               RETURN r.id AS id, r.text AS text`,
              { needle, now },
            );
            const hit = rows[0];
            this.recordToolCallAuditInTx({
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
          const guestEntityKey = `guest:${guestKey}`;
          const episodeId = `ep-${crypto.randomUUID()}`;

          const rows = this.runInTransaction(() => {
            const res = this.query(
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
               RETURN g.key AS key, g.name AS name, g.allergies AS allergies,
                      g.preferences AS preferences, g.vipTier AS vipTier,
                      g.recoveryContext AS recoveryContext, g.updatedAt AS updatedAt`,
              {
                guestKey,
                guestEntityKey,
                name: command.name,
                allergies: command.allergies ?? null,
                preferences: command.preferences ?? null,
                vipTier: command.vipTier ?? null,
                recoveryContext: command.recoveryContext ?? null,
                episodeId,
                sessionId: this.sessionId,
                episodeText: `Updated guest memory for ${command.name}`,
                now,
              },
            );
            this.recordToolCallAuditInTx({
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
            ...this.emptyMatchEnvelope(
              `Saved guest profile for ${guest.name} in Relate (allergies: ${guest.allergies}; preferences: ${prefLabel}).`,
            ),
            matchedGuests: [guest],
          };
        });

      case 'upsert_supplier':
        return this.enqueueWrite(() => {
          const supKey = slugifyKey(command.name);
          const supEntityKey = `supplier:${supKey}`;
          const rows = this.runInTransaction(() => {
            const res = this.query(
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
               RETURN s.key AS key, s.name AS name, s.category AS category,
                      s.contact AS contact, s.schedule AS schedule, s.notes AS notes`,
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
            this.recordToolCallAuditInTx({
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
            category:
              s !== undefined ? readStr(s, 'category', command.category) : command.category,
            contact: s !== undefined ? readStr(s, 'contact') : '',
            schedule: s !== undefined ? readStr(s, 'schedule') : '',
            notes: s !== undefined ? readStr(s, 'notes') : '',
          };

          return {
            ...this.emptyMatchEnvelope(
              `Saved supplier ${supplier.name} (${supplier.category}) in Relate.`,
            ),
            matchedSuppliers: [supplier],
          };
        });

      case 'query_slot_as_of': {
        // Canonical bi-temporal query (`bitemporal.md`): what was true on T vs what Maya believed on T
        const slot = command.slot.trim().toLowerCase();
        const asOfRow = this.query(
          `MATCH (f:Fact {slot: $slot})
           WITH datetime($on) AS t, collect(f) AS facts
           RETURN [x IN facts WHERE x.validFrom <= t AND (x.validTo IS NULL OR t < x.validTo) | x.text] AS trueOn,
                  [x IN facts WHERE x.recordedAt <= t AND (x.closedAt IS NULL OR t < x.closedAt) | x.text] AS believedOn`,
          { slot, on: command.asOfIso },
        )[0];

        const trueOn = asOfRow !== undefined ? readStrArray(asOfRow, 'trueOn') : [];
        const believedOn = asOfRow !== undefined ? readStrArray(asOfRow, 'believedOn') : [];

        const lineageRows = this.query(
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

        const matchedFacts = lineageRows.map((r) => this.mapFactRow(r));
        const trueLabel = trueOn[0] ?? 'none';
        const believedLabel = believedOn[0] ?? 'none';

        return {
          ok: true,
          summary: `Bi-temporal audit for slot "${slot}" as of ${command.asOfIso}: trueOn="${trueLabel}" | believedOn="${believedLabel}".`,
          briefing: this.getBriefing(),
          matchedFacts,
          matchedNotes: [],
          matchedReminders: [],
          matchedGuests: [],
          matchedSuppliers: [],
        };
      }

      case 'search_memory': {
        const limit = command.limit ?? 8;
        const rawQuery = command.query.trim();
        const lowerNeedle = rawQuery.toLowerCase();

        const factRows = this.searchFactsHybrid(rawQuery, lowerNeedle, limit);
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
                  r.status AS status, r.dueText AS dueText,
                  CASE WHEN r.dueAt IS NULL THEN null ELSE toString(r.dueAt) END AS dueAtIso,
                  CASE WHEN r.spokenAt IS NULL THEN null ELSE toString(r.spokenAt) END AS spokenAtIso,
                  r.priority AS priority,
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
          dueAtIso: readNullableStr(row, 'dueAtIso'),
          spokenAtIso: readNullableStr(row, 'spokenAtIso'),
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

  /**
   * Hybrid Recall (`model-agent-memory.md` + `hybrid-recall`):
   * 1. `FULLTEXT INDEX fact_ft` lexical BM25 match
   * 2. `VECTOR INDEX fact_embedding` with in-index `WHERE f.closedAt IS NULL` filter (score >= 0.72)
   * 3. Multi-hop `:Entity` / `:Topic` Cypher traversal
   */
  private searchFactsHybrid(rawQuery: string, lowerNeedle: string, limit: number): MemoryFact[] {
    const byId = new Map<string, MemoryFact>();

    // 1. Full-text index search
    try {
      const ftRows = this.query(
        `MATCH (f:Fact)
         SEARCH f IN (FULLTEXT INDEX fact_ft FOR $q LIMIT $limit) SCORE AS score
         WHERE f.closedAt IS NULL
         OPTIONAL MATCH (f)-[:ABOUT]->(t:Topic)
         OPTIONAL MATCH (s:Staff)-[:LOGGED]->(f)
         OPTIONAL MATCH (f)-[:FROM]->(ep:Episode)
         OPTIONAL MATCH (f)-[:SUPERSEDES]->(prev:Fact)
         RETURN f.id AS id, f.slot AS slot, f.text AS text,
                coalesce(t.name, 'BusinessProfile') AS topic,
                coalesce(s.name, 'Owner') AS loggedBy,
                toString(f.recordedAt) AS recordedAt,
                toString(f.validFrom) AS validFrom,
                CASE WHEN f.validTo IS NULL THEN null ELSE toString(f.validTo) END AS validTo,
                prev.text AS supersededText,
                COLLECT { MATCH (f)-[:SUPERSEDES]->{1,10}(old:Fact) RETURN old.text } AS supersedesHistory,
                COLLECT { MATCH (f)-[:ABOUT]->(e:Entity) WHERE e.name IS NOT NULL RETURN e.name ORDER BY e.name } AS aboutEntities,
                ep.kind AS episodeKind,
                ep.text AS evidenceText
         ORDER BY score DESC`,
        { q: rawQuery, limit },
      );
      for (const row of ftRows) {
        const fact = this.mapFactRow(row);
        byId.set(fact.id, fact);
      }
    } catch (err: unknown) {
      logger.debug('Full-text fact search fell back to vector + Cypher traversal', describeCoreError(err));
    }

    // 2. Vector index semantic recall (`SEARCH f IN (VECTOR INDEX fact_embedding FOR $vector WHERE f.closedAt IS NULL LIMIT $k)`)
    try {
      const qVec = computeSemanticVector16(rawQuery);
      const vecRows = this.query(
        `MATCH (f:Fact)
         SEARCH f IN (VECTOR INDEX fact_embedding FOR $vector WHERE f.closedAt IS NULL LIMIT $limit) SCORE AS score
         WHERE score >= 0.72
         OPTIONAL MATCH (f)-[:ABOUT]->(t:Topic)
         OPTIONAL MATCH (s:Staff)-[:LOGGED]->(f)
         OPTIONAL MATCH (f)-[:FROM]->(ep:Episode)
         OPTIONAL MATCH (f)-[:SUPERSEDES]->(prev:Fact)
         RETURN f.id AS id, f.slot AS slot, f.text AS text,
                coalesce(t.name, 'BusinessProfile') AS topic,
                coalesce(s.name, 'Owner') AS loggedBy,
                toString(f.recordedAt) AS recordedAt,
                toString(f.validFrom) AS validFrom,
                CASE WHEN f.validTo IS NULL THEN null ELSE toString(f.validTo) END AS validTo,
                prev.text AS supersededText,
                COLLECT { MATCH (f)-[:SUPERSEDES]->{1,10}(old:Fact) RETURN old.text } AS supersedesHistory,
                COLLECT { MATCH (f)-[:ABOUT]->(e:Entity) WHERE e.name IS NOT NULL RETURN e.name ORDER BY e.name } AS aboutEntities,
                ep.kind AS episodeKind,
                ep.text AS evidenceText
         ORDER BY score DESC`,
        { vector: qVec, limit },
      );
      for (const row of vecRows) {
        const fact = this.mapFactRow(row);
        if (!byId.has(fact.id)) {
          byId.set(fact.id, fact);
        }
      }
    } catch (err: unknown) {
      logger.debug('Vector index fact search skipped', describeCoreError(err));
    }

    // 3. Entity & substring multi-hop traversal
    const hopRows = this.query(
      `MATCH (f:Fact)
       WHERE f.closedAt IS NULL
       OPTIONAL MATCH (f)-[:ABOUT]->(t:Topic)
       OPTIONAL MATCH (s:Staff)-[:LOGGED]->(f)
       OPTIONAL MATCH (f)-[:FROM]->(ep:Episode)
       OPTIONAL MATCH (f)-[:SUPERSEDES]->(prev:Fact)
       WHERE toLower(f.text) CONTAINS $needle
          OR toLower(f.slot) CONTAINS $needle
          OR EXISTS { MATCH (f)-[:ABOUT]->(e:Entity) WHERE toLower(coalesce(e.name, '')) CONTAINS $needle }
       RETURN f.id AS id, f.slot AS slot, f.text AS text,
              coalesce(t.name, 'BusinessProfile') AS topic,
              coalesce(s.name, 'Owner') AS loggedBy,
              toString(f.recordedAt) AS recordedAt,
              toString(f.validFrom) AS validFrom,
              CASE WHEN f.validTo IS NULL THEN null ELSE toString(f.validTo) END AS validTo,
              prev.text AS supersededText,
              COLLECT { MATCH (f)-[:SUPERSEDES]->{1,10}(old:Fact) RETURN old.text } AS supersedesHistory,
              COLLECT { MATCH (f)-[:ABOUT]->(e:Entity) WHERE e.name IS NOT NULL RETURN e.name ORDER BY e.name } AS aboutEntities,
              ep.kind AS episodeKind,
              ep.text AS evidenceText
       ORDER BY f.recordedAt DESC
       LIMIT $limit`,
      { needle: lowerNeedle, limit },
    );
    for (const row of hopRows) {
      const fact = this.mapFactRow(row);
      if (!byId.has(fact.id)) {
        byId.set(fact.id, fact);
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
