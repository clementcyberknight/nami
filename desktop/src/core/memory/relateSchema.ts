import { MEMORY_TOPICS } from '@pos/shared/memory';
import { createCoreLogger } from '../logger';
import { FACT_VECTOR_DIMENSIONS, computeSemanticVector16 } from './semanticVector';
import {
  readInt,
  readNullableStr,
  readStr,
  type RelateSchemaRunner,
} from './relateRowMappers';

const logger = createCoreLogger('relate-memory-schema');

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
export const SCHEMA_DDL: readonly string[] = [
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

export function applySchemaAndPrepareGraph(
  runner: RelateSchemaRunner,
  seedDemoData = true,
): void {
  for (const ddl of SCHEMA_DDL) {
    runner.execDdl(ddl);
  }

  const countRow = runner.query('MATCH (n) RETURN count(n) AS n')[0];
  const existingNodes = countRow !== undefined ? readInt(countRow, 'n') : 0;

  if (existingNodes > 0) {
    migrateExistingGraphIfNeeded(runner);
    logger.info('Opened existing Relate memory graph', {
      storePath: runner.storePath,
      nodeCount: existingNodes,
    });

    return;
  }

  if (!seedDemoData) {
    runner.runInTransaction(() => {
      runner.query(
        `UNWIND $topics AS topicName
         MERGE (t:Entity:Topic {name: topicName})
         SET t.entityKey = 'topic:' + toLower(topicName)`,
        { topics: [...MEMORY_TOPICS] },
      );
    });
    logger.info('Initialized fresh unseeded Relate memory graph', {
      storePath: runner.storePath,
    });

    return;
  }

  runner.runInTransaction(() => {
    seedConnectedRestaurantGraph(runner);
  });
  logger.info('Initialized and seeded new Relate memory graph', { storePath: runner.storePath });
}

/**
 * Idempotently upgrades pre-existing `.rl` stores in place without deleting any data
 * (`AGENTS.md §6.3`), backfilling `:Entity` labels, bi-temporal `datetime(...)` properties,
 * 16-dim `vector(...)` embeddings, and `:Episode` provenance links.
 */
export function migrateExistingGraphIfNeeded(runner: RelateSchemaRunner): void {
  const needsEntityMigration =
    readInt(
      runner.query(
        `MATCH (n)
         WHERE (n:Business OR n:Staff OR n:Topic OR n:Supplier OR n:Guest) AND NOT n:Entity
         RETURN count(n) AS c`,
      )[0] ?? {},
      'c',
    ) > 0;

  const unembeddedFacts = runner.query(
    'MATCH (f:Fact) WHERE f.embedding IS NULL OR f.validFrom IS NULL RETURN f.id AS id, f.text AS text, toString(f.recordedAt) AS rec, CASE WHEN f.closedAt IS NULL THEN null ELSE toString(f.closedAt) END AS cls',
  );

  if (!needsEntityMigration && unembeddedFacts.length === 0) {
    return;
  }

  runner.runInTransaction(() => {
    runner.query(
      "MATCH (b:Business) WHERE NOT b:Entity SET b:Entity, b.entityKey = 'business:' + b.key",
    );
    runner.query(
      "MATCH (s:Staff) WHERE NOT s:Entity SET s:Entity, s.entityKey = 'staff:' + s.key",
    );
    runner.query(
      "MATCH (t:Topic) WHERE NOT t:Entity SET t:Entity, t.entityKey = 'topic:' + toLower(t.name)",
    );
    runner.query(
      "MATCH (sup:Supplier) WHERE NOT sup:Entity SET sup:Entity, sup.entityKey = 'supplier:' + sup.key",
    );
    runner.query(
      "MATCH (g:Guest) WHERE NOT g:Entity SET g:Entity, g.entityKey = 'guest:' + g.key",
    );

    if (unembeddedFacts.length > 0) {
      runner.query(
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

        runner.query(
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

function seedTopicsAndCoreEntities(runner: RelateSchemaRunner, nowIso: string): void {
  runner.query(
    `UNWIND $topics AS topicName
     MERGE (t:Entity:Topic {name: topicName})
     SET t.entityKey = 'topic:' + toLower(topicName)`,
    { topics: [...MEMORY_TOPICS] },
  );

  runner.query(
    `MERGE (b:Entity:Business {key: 'primary'})
     SET b.entityKey = 'business:primary',
         b.name = $bName, b.revenueRange = $rev, b.teamSize = $team, b.updatedAt = $now
     MERGE (owner:Entity:Staff {key: 'owner'})
     SET owner.entityKey = 'staff:owner', owner.name = 'Owner', owner.role = 'Owner'
     MERGE (owner)-[:OWNS]->(b)
     MERGE (manager:Entity:Staff {key: 'elena-vance'})
     SET manager.entityKey = 'staff:elena-vance', manager.name = 'Elena Vance', manager.role = 'Store Manager'
     MERGE (lead:Entity:Staff {key: 'devon-brooks'})
     SET lead.entityKey = 'staff:devon-brooks', lead.name = 'Devon Brooks', lead.role = 'Stock & Floor Lead'`,
    {
      bName: 'Nami Market',
      rev: '$25k – $100k / mo',
      team: '6–15 staff',
      now: nowIso,
    },
  );

  runner.query(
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
          key: 'valley-fresh-dairy',
          name: 'Valley Fresh Dairy & Bakery',
          category: 'Dairy & Fresh Bakery',
          contact: 'orders@valleyfresh.local · (555) 214-8820',
          schedule: 'Tuesdays & Fridays before 8:00 AM',
          notes: 'Primary organic milk, yogurt & sourdough supplier; verify <38°F cold-chain seal.',
        },
        {
          key: 'metro-beverage-co',
          name: 'Metro Beverage Distributors',
          category: 'Cold Brew, Water & Juices',
          contact: 'wholesale@metrobev.local · (555) 390-1142',
          schedule: 'Mondays & Thursdays 8:00 AM',
          notes: 'Supplies cold brew cans, sparkling water 6-packs, and pressed juice cases.',
        },
        {
          key: 'apex-household-pantry',
          name: 'Apex Household & Pantry',
          category: 'Pantry, Snacks & Paper Goods',
          contact: 'dispatch@apexwholesale.local · (555) 802-4419',
          schedule: 'Wednesdays 6:30 AM',
          notes: 'Olive oil, jasmine rice, kettle chips, and recycled paper towel packs.',
        },
      ],
    },
  );
}

function seedFactsAndEpisodes(runner: RelateSchemaRunner): void {
  const t0Valid = '2026-11-15T00:00:00.000Z';
  const t0Record = '2026-12-01T09:00:00.000Z';
  const t1Valid = '2026-12-07T00:00:00.000Z';
  const t1Record = '2026-12-09T08:15:00.000Z';
  const t2Record = '2026-12-09T10:30:00.000Z';

  const oldDairyText =
    'Primary dairy supplier is Creekstone Dairy Distributors (Wednesday afternoon delivery).';

  const newDairyText =
    'Primary dairy & bakery supplier is Valley Fresh Dairy & Bakery — deliveries Tue & Fri before 8:00 AM; always check cold-chain seal.';

  const prefText =
    'Owner prefers shift briefings summarized with cash drawer variance first, top category revenue second, and vendor/cooler alerts third.';

  const returnPolicyText =
    'Floor leads may process returns or issue up to $25 in store credit without owner PIN, provided a receipt or customer note is logged in Nami.';

  const restockParText =
    'Weekday opening par is 30 cartons of Organic Whole Milk 1L stocked by 8:30 AM; reorder alert threshold is 8 cartons.';

  runner.query(
    `MATCH (owner:Staff {key: 'owner'}), (tSup:Topic {name: 'Suppliers'}),
           (tPref:Topic {name: 'OwnerPreferences'}), (tFoh:Topic {name: 'FrontOfHouse'}),
           (tInv:Topic {name: 'Inventory'}), (vfd:Supplier {key: 'valley-fresh-dairy'})
     CREATE (ep0:Episode {
       id: 'ep-seed-01',
       session: 'seed',
       kind: 'seed',
       at: datetime($t0Record),
       text: 'Initial distributor onboarding note for Creekstone Dairy Distributors'
     })
     CREATE (ep1:Episode {
       id: 'ep-seed-02',
       session: 'seed',
       kind: 'voice_turn',
       at: datetime($t1Record),
       text: 'Owner voice briefing: switched primary dairy to Valley Fresh Dairy & Bakery effective Dec 7, plus briefing and return SOPs'
     })
     CREATE (ep2:Episode {
       id: 'ep-seed-03',
       session: 'seed',
       kind: 'chat_turn',
       at: datetime($t2Record),
       text: 'Store Manager set weekday opening shelf par for Organic Whole Milk 1L'
     })
     MERGE (ep1)-[:MENTIONS]->(vfd)
     MERGE (ep1)-[:MENTIONS]->(owner)
     CREATE (fOld:Fact {
       id: 'fact-seed-dairy-old',
       slot: 'supplier/primary-dairy',
       text: $oldDairyText,
       validFrom: datetime($t0Valid),
       validTo: datetime($t1Valid),
       recordedAt: datetime($t0Record),
       closedAt: datetime($t1Record),
       embedding: vector($oldDairyVec, ${String(FACT_VECTOR_DIMENSIONS)}, FLOAT32)
     })
     CREATE (fNew:Fact {
       id: 'fact-seed-dairy-current',
       slot: 'supplier/primary-dairy',
       text: $newDairyText,
       validFrom: datetime($t1Valid),
       validTo: null,
       recordedAt: datetime($t1Record),
       closedAt: null,
       embedding: vector($newDairyVec, ${String(FACT_VECTOR_DIMENSIONS)}, FLOAT32)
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
     CREATE (fReturn:Fact {
       id: 'fact-seed-return-policy',
       slot: 'policy/return-exchange',
       text: $returnPolicyText,
       validFrom: datetime($t1Record),
       validTo: null,
       recordedAt: datetime($t1Record),
       closedAt: null,
       embedding: vector($returnPolicyVec, ${String(FACT_VECTOR_DIMENSIONS)}, FLOAT32)
     })
     CREATE (fPar:Fact {
       id: 'fact-seed-milk-par',
       slot: 'inventory/milk-restock-par',
       text: $restockParText,
       validFrom: datetime($t2Record),
       validTo: null,
       recordedAt: datetime($t2Record),
       closedAt: null,
       embedding: vector($restockParVec, ${String(FACT_VECTOR_DIMENSIONS)}, FLOAT32)
     })
     MERGE (fOld)-[:FROM]->(ep0)
     MERGE (fNew)-[:FROM]->(ep1)
     MERGE (fPref)-[:FROM]->(ep1)
     MERGE (fReturn)-[:FROM]->(ep1)
     MERGE (fPar)-[:FROM]->(ep2)
     MERGE (owner)-[:LOGGED]->(fOld)
     MERGE (fOld)-[:ABOUT]->(tSup)
     MERGE (owner)-[:LOGGED]->(fNew)
     MERGE (fNew)-[:ABOUT]->(tSup)
     MERGE (fNew)-[:ABOUT]->(vfd)
     MERGE (fNew)-[:MENTIONS]->(vfd)
     MERGE (fNew)-[:SUPERSEDES]->(fOld)
     MERGE (owner)-[:LOGGED]->(fPref)
     MERGE (fPref)-[:ABOUT]->(tPref)
     MERGE (owner)-[:LOGGED]->(fReturn)
     MERGE (fReturn)-[:ABOUT]->(tFoh)
     MERGE (owner)-[:LOGGED]->(fPar)
     MERGE (fPar)-[:ABOUT]->(tInv)`,
    {
      t0Valid,
      t0Record,
      t1Valid,
      t1Record,
      t2Record,
      oldDairyText,
      newDairyText,
      prefText,
      returnPolicyText,
      restockParText,
      oldDairyVec: computeSemanticVector16(oldDairyText),
      newDairyVec: computeSemanticVector16(newDairyText),
      prefVec: computeSemanticVector16(prefText),
      returnPolicyVec: computeSemanticVector16(returnPolicyText),
      restockParVec: computeSemanticVector16(restockParText),
    },
  );
}

function seedGuestsNotesAndReminders(
  runner: RelateSchemaRunner,
  t1Record: string,
  t2Record: string,
): void {
  runner.query(
    `MATCH (tVip:Topic {name: 'VIP'})
     MERGE (g1:Entity:Guest {key: 'sarah-jenkins'})
     SET g1.entityKey = 'guest:sarah-jenkins',
         g1.name = 'Sarah Jenkins',
         g1.allergies = 'Peanut & shellfish allergy — bag nut-free bakery items separately',
         g1.preferences = 'Organic Whole Milk 1L, Artisan Sourdough Loaf, paper bags only',
         g1.vipTier = 'vip',
         g1.recoveryContext = 'Shorted 1 sourdough loaf on Friday pickup; apply $5 store credit on next visit',
         g1.updatedAt = $t2Record
     MERGE (g1)-[:ABOUT]->(tVip)
     MERGE (g2:Entity:Guest {key: 'marcus-vance'})
     SET g2.entityKey = 'guest:marcus-vance',
         g2.name = 'Marcus Vance',
         g2.allergies = 'Dairy sensitivity (prefers oat/non-dairy beverages)',
         g2.preferences = 'Cold Brew Coffee 330ml 6-packs and Sea Salt Kettle Chips',
         g2.vipTier = 'owner_circle',
         g2.recoveryContext = 'Neighborhood regular & friend of owner; always print itemized thermal receipt with SKU',
         g2.updatedAt = $t2Record
     MERGE (g2)-[:ABOUT]->(tVip)`,
    { t2Record },
  );

  runner.query(
    `MATCH (manager:Staff {key: 'elena-vance'}), (lead:Staff {key: 'devon-brooks'}),
           (owner:Staff {key: 'owner'}),
           (tSup:Topic {name: 'Suppliers'}), (tInv:Topic {name: 'Inventory'}),
           (metro:Supplier {key: 'metro-beverage-co'}),
           (ep1:Episode {id: 'ep-seed-02'}), (ep2:Episode {id: 'ep-seed-03'})
     CREATE (n1:Note {
       id: 'note-seed-metro-short',
       text: 'Metro Beverage Distributors shorted 1 case of Cold Brew Coffee 330ml on morning invoice #MB-418; driver signed shortage slip.',
       severity: 'warning',
       shiftLabel: 'Morning Receiving',
       createdAt: $t1Record
     })
     CREATE (r1:Reminder {
       id: 'rem-seed-metro-credit',
       text: 'Verify $38 credit from Metro Beverage Distributors for shorted cold brew case on invoice #MB-418 before Monday order.',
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
     MERGE (manager)-[:LOGGED]->(n1)
     MERGE (n1)-[:ABOUT]->(tSup)
     MERGE (n1)-[:MENTIONS]->(metro)
     MERGE (n1)-[:TRIGGERS]->(r1)
     MERGE (manager)-[:LOGGED]->(r1)
     MERGE (r1)-[:ASSIGNED_TO]->(owner)
     MERGE (r1)-[:ABOUT]->(tSup)

     CREATE (n2:Note {
       id: 'note-seed-cooler-gasket',
       text: 'Dairy display cooler #2 door gasket showed slight condensation leak at 9:45 AM; spare silicone strip is in stockroom drawer B.',
       severity: 'info',
       shiftLabel: 'Morning Shift',
       createdAt: $t2Record
     })
     CREATE (r2:Reminder {
       id: 'rem-seed-cooler-gasket',
       text: 'Swap dairy display cooler #2 silicone door strip after closing tonight.',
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
     MERGE (n2)-[:ABOUT]->(tInv)
     MERGE (n2)-[:TRIGGERS]->(r2)
     MERGE (lead)-[:LOGGED]->(r2)
     MERGE (r2)-[:ASSIGNED_TO]->(lead)
     MERGE (r2)-[:ABOUT]->(tInv)`,
    { t1Record, t2Record },
  );
}

export function seedConnectedRestaurantGraph(runner: RelateSchemaRunner): void {
  const t1Record = '2026-12-09T08:15:00.000Z';
  const t2Record = '2026-12-09T10:30:00.000Z';

  seedTopicsAndCoreEntities(runner, t2Record);
  seedFactsAndEpisodes(runner);
  seedGuestsNotesAndReminders(runner, t1Record, t2Record);

  runner.recordToolCallAuditInTx({
    tool: 'seed_graph',
    ask: 'Initialize canonical Relate 1.6.0 retail memory graph',
    status: 'committed',
    rows: 4,
    touchedFactIds: [
      'fact-seed-dairy-current',
      'fact-seed-owner-briefing',
      'fact-seed-return-policy',
      'fact-seed-milk-par',
    ],
  });
}
