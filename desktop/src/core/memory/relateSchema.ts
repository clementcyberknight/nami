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

export function applySchemaAndPrepareGraph(runner: RelateSchemaRunner): void {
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
     MERGE (chef:Entity:Staff {key: 'elena-vance'})
     SET chef.entityKey = 'staff:elena-vance', chef.name = 'Elena Vance', chef.role = 'Head Chef'
     MERGE (lead:Entity:Staff {key: 'devon-brooks'})
     SET lead.entityKey = 'staff:devon-brooks', lead.name = 'Devon Brooks', lead.role = 'Floor Lead'`,
    {
      bName: 'Maya Kitchen',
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
}

function seedFactsAndEpisodes(runner: RelateSchemaRunner): void {
  const t0Valid = '2026-11-15T00:00:00.000Z';
  const t0Record = '2026-12-01T09:00:00.000Z';
  const t1Valid = '2026-12-07T00:00:00.000Z';
  const t1Record = '2026-12-09T08:15:00.000Z';
  const t2Record = '2026-12-09T10:30:00.000Z';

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

  runner.query(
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

  runner.query(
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
}

export function seedConnectedRestaurantGraph(runner: RelateSchemaRunner): void {
  const t1Record = '2026-12-09T08:15:00.000Z';
  const t2Record = '2026-12-09T10:30:00.000Z';

  seedTopicsAndCoreEntities(runner, t2Record);
  seedFactsAndEpisodes(runner);
  seedGuestsNotesAndReminders(runner, t1Record, t2Record);

  runner.recordToolCallAuditInTx({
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
