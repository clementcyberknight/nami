import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  Database,
  RelateError,
  type Connection,
  type ParamValue,
  type Row,
} from '@relate/relate';
import type {
  MemoryBriefing,
  MemoryCommand,
  MemoryCommandResult,
  MemoryGraphStats,
  ProactiveReminderEvent,
} from '@pos/shared/memory';
import { createCoreLogger, describeCoreError } from '../logger';
import { claimDueRemindersInTx, executeWriteCommand } from './relateMutations';
import {
  emptyMatchEnvelope,
  executeQuerySlotAsOf,
  executeSearchMemory,
  findViolatingFactSlots,
  getBriefing,
  getStats,
} from './relateQueries';
import type {
  RelateAuditParams,
  RelateMutationRunner,
  RelateQueryRunner,
  RelateSchemaRunner,
} from './relateRowMappers';
import { applySchemaAndPrepareGraph } from './relateSchema';

export { buildProactiveReminderSpeech } from './relateRowMappers';

const logger = createCoreLogger('relate-memory');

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
  private writeChain: Promise<void> = Promise.resolve();
  private closed = false;

  public constructor(
    storePath: string,
    options?: { readonly seedDemoData?: boolean },
  ) {
    if (storePath !== ':memory:') {
      mkdirSync(dirname(storePath), { recursive: true });
    }

    this.storePath = storePath;
    this.sessionId = `session-${crypto.randomUUID()}`;
    this.db = Database.open(storePath, { readOnly: false });
    this.conn = this.db.connect();
    this.conn.setStatementTimeout(5_000);
    applySchemaAndPrepareGraph(this.schemaRunner(), options?.seedDemoData ?? true);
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
  private recordToolCallAuditInTx(params: RelateAuditParams): void {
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

  private schemaRunner(): RelateSchemaRunner {
    return {
      storePath: this.storePath,
      execDdl: (ddl) => {
        this.conn.query(ddl);
      },
      query: (cypher, params) => this.query(cypher, params),
      runInTransaction: (work) => this.runInTransaction(work),
      recordToolCallAuditInTx: (params) => {
        this.recordToolCallAuditInTx(params);
      },
    };
  }

  private queryRunner(): RelateQueryRunner {
    return {
      storePath: this.storePath,
      query: (cypher, params) => this.query(cypher, params),
    };
  }

  private mutationRunner(): RelateMutationRunner {
    const qRunner = this.queryRunner();

    return {
      sessionId: this.sessionId,
      query: qRunner.query,
      runInTransaction: (work) => this.runInTransaction(work),
      recordToolCallAuditInTx: (params) => {
        this.recordToolCallAuditInTx(params);
      },
      getBriefing: () => getBriefing(qRunner),
      emptyMatchEnvelope: (summary, ok = true) => emptyMatchEnvelope(qRunner, summary, ok),
    };
  }

  public getStats(): MemoryGraphStats {
    return getStats(this.queryRunner());
  }

  /**
   * Verifies the official `relatedb.ai` single-active-fact-per-slot invariant:
   * `MATCH (f:Fact) WHERE f.closedAt IS NULL WITH f.slot AS slot, count(*) AS current WHERE current > 1`
   */
  public findViolatingFactSlots(): string[] {
    return findViolatingFactSlots(this.queryRunner());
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

      return this.runInTransaction(() => claimDueRemindersInTx(this.mutationRunner(), nowIso));
    });
  }

  public getBriefing(): MemoryBriefing {
    return getBriefing(this.queryRunner());
  }

  public async executeCommand(command: MemoryCommand): Promise<MemoryCommandResult> {
    if (this.closed) {
      throw new Error('RelateMemoryClient is closed');
    }

    const qRunner = this.queryRunner();

    switch (command.kind) {
      case 'get_briefing':
        return emptyMatchEnvelope(qRunner, 'Loaded connected Relate memory briefing.');
      case 'query_slot_as_of':
        return executeQuerySlotAsOf(qRunner, command);
      case 'search_memory':
        return executeSearchMemory(qRunner, command);
      case 'ingest_turn':
        return emptyMatchEnvelope(
          qRunner,
          'Turn ingestion is orchestrated by core AI SDK memoryManager.',
        );
      default:
        return this.enqueueWrite(() => executeWriteCommand(this.mutationRunner(), command));
    }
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
