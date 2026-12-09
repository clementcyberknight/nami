import { z } from 'zod';
import type { ParamValue, Row } from '@relate/relate';
import {
  MEMORY_TOPICS,
  type MemoryBriefing,
  type MemoryCommandResult,
  type MemoryFact,
  type MemoryGuest,
  type MemoryNote,
  type MemoryReminder,
  type MemorySupplier,
  type MemoryTopic,
} from '@pos/shared/memory';

export type RelateQueryFn = (cypher: string, params?: Record<string, ParamValue>) => Row[];

export interface RelateAuditParams {
  readonly tool: string;
  readonly ask: string;
  readonly status: 'committed' | 'read' | 'rolled_back';
  readonly rows: number;
  readonly touchedFactIds?: readonly string[];
  readonly touchedNoteIds?: readonly string[];
  readonly touchedReminderIds?: readonly string[];
  readonly touchedEntityKeys?: readonly string[];
}

export interface RelateSchemaRunner {
  readonly storePath: string;
  readonly execDdl: (ddl: string) => void;
  readonly query: RelateQueryFn;
  readonly runInTransaction: <T>(work: () => T) => T;
  readonly recordToolCallAuditInTx: (params: RelateAuditParams) => void;
}

export interface RelateQueryRunner {
  readonly storePath: string;
  readonly query: RelateQueryFn;
}

export interface RelateMutationRunner {
  readonly sessionId: string;
  readonly query: RelateQueryFn;
  readonly runInTransaction: <T>(work: () => T) => T;
  readonly recordToolCallAuditInTx: (params: RelateAuditParams) => void;
  readonly getBriefing: () => MemoryBriefing;
  readonly emptyMatchEnvelope: (summary: string, ok?: boolean) => MemoryCommandResult;
}

export interface ReminderMapOptions {
  readonly dueFallback?: string;
  readonly defaultPriority?: 'high' | 'medium' | 'low';
  readonly defaultCreatedAt?: string;
  readonly statusOverride?: 'open' | 'completed';
}

export function slugifyKey(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return slug !== '' ? slug : 'entity';
}

const stringSchema = z.string();
const finiteNumberSchema = z.number();
const bigintSchema = z.bigint();

export function readStr(row: Row, col: string, fallback = ''): string {
  const parsed = stringSchema.safeParse(row[col]);

  return parsed.success ? parsed.data : fallback;
}

export function readNullableStr(row: Row, col: string): string | null {
  const parsed = stringSchema.safeParse(row[col]);

  return parsed.success && parsed.data !== '' ? parsed.data : null;
}

export function readInt(row: Row, col: string): number {
  const val = row[col];
  const parsedNum = finiteNumberSchema.safeParse(val);

  if (parsedNum.success) return Math.trunc(parsedNum.data);
  const parsedBigint = bigintSchema.safeParse(val);

  if (parsedBigint.success) return Number(parsedBigint.data);

  return 0;
}

export function readStrArray(row: Row, col: string): string[] {
  const val = row[col];

  if (!Array.isArray(val)) return [];
  const result: string[] = [];

  for (const item of val) {
    const parsed = stringSchema.safeParse(item);

    if (parsed.success && parsed.data !== '') {
      result.push(parsed.data);
    }
  }

  return result;
}

export function toMemoryTopic(raw: string): MemoryTopic {
  const found = MEMORY_TOPICS.find((topic) => topic.toLowerCase() === raw.toLowerCase());

  return found ?? 'BusinessProfile';
}

export function toSeverity(raw: string): 'info' | 'warning' | 'urgent' {
  if (raw === 'warning' || raw === 'urgent') return raw;

  return 'info';
}

export function toPriority(raw: string): 'high' | 'medium' | 'low' {
  if (raw === 'high' || raw === 'low') return raw;

  return 'medium';
}

export function toVipTier(raw: string): 'regular' | 'vip' | 'owner_circle' {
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

export const FACT_RETURN_PROJECTION = `
  f.id AS id, f.slot AS slot, f.text AS text,
  coalesce(t.name, 'BusinessProfile') AS topic,
  coalesce(s.name, 'Owner') AS loggedBy,
  toString(f.recordedAt) AS recordedAt,
  CASE WHEN f.validFrom IS NULL THEN toString(f.recordedAt) ELSE toString(f.validFrom) END AS validFrom,
  CASE WHEN f.validTo IS NULL THEN null ELSE toString(f.validTo) END AS validTo,
  prev.text AS supersededText,
  COLLECT { MATCH (f)-[:SUPERSEDES]->{1,10}(old:Fact) RETURN old.text } AS supersedesHistory,
  COLLECT { MATCH (f)-[:ABOUT]->(e:Entity) WHERE e.name IS NOT NULL RETURN e.name ORDER BY e.name } AS aboutEntities,
  ep.kind AS episodeKind,
  ep.text AS evidenceText`;

export const NOTE_RETURN_PROJECTION = `
  n.id AS id, n.text AS text,
  coalesce(t.name, 'FrontOfHouse') AS topic,
  n.severity AS severity, n.shiftLabel AS shiftLabel,
  coalesce(s.name, 'Owner') AS loggedBy,
  COLLECT { MATCH (n)-[:MENTIONS]->(m) WHERE m.name IS NOT NULL RETURN m.name } AS mentions,
  n.createdAt AS createdAt`;

export const REMINDER_RETURN_PROJECTION = `
  r.id AS id, r.text AS text,
  coalesce(t.name, 'FrontOfHouse') AS topic,
  r.status AS status, r.dueText AS dueText,
  CASE WHEN r.dueAt IS NULL THEN null ELSE toString(r.dueAt) END AS dueAtIso,
  CASE WHEN r.spokenAt IS NULL THEN null ELSE toString(r.spokenAt) END AS spokenAtIso,
  r.priority AS priority,
  coalesce(assignee.name, 'Owner') AS assignedTo,
  cause.text AS triggeredByNote,
  r.createdAt AS createdAt`;

export const GUEST_RETURN_PROJECTION = `
  g.key AS key, g.name AS name, g.allergies AS allergies,
  g.preferences AS preferences, g.vipTier AS vipTier,
  g.recoveryContext AS recoveryContext, g.updatedAt AS updatedAt`;

export const SUPPLIER_RETURN_PROJECTION = `
  s.key AS key, s.name AS name, s.category AS category,
  s.contact AS contact, s.schedule AS schedule, s.notes AS notes`;

export function mapFactRow(row: Row): MemoryFact {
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

export function mapReminderRow(row: Row, options: ReminderMapOptions = {}): MemoryReminder {
  const defaultPriority = options.defaultPriority ?? 'medium';
  const defaultCreatedAt = options.defaultCreatedAt ?? '';
  const dueFallback = options.dueFallback;

  const status =
    options.statusOverride ??
    (readStr(row, 'status') === 'completed' ? 'completed' : 'open');

  return {
    id: readStr(row, 'id'),
    text: readStr(row, 'text'),
    topic: toMemoryTopic(readStr(row, 'topic', 'FrontOfHouse')),
    status,
    dueText: dueFallback !== undefined ? readStr(row, 'dueText', dueFallback) : readStr(row, 'dueText'),
    dueAtIso: readNullableStr(row, 'dueAtIso'),
    spokenAtIso: readNullableStr(row, 'spokenAtIso'),
    priority: toPriority(readStr(row, 'priority', defaultPriority)),
    assignedTo: readStr(row, 'assignedTo', 'Owner'),
    triggeredByNote: readNullableStr(row, 'triggeredByNote'),
    createdAt: readStr(row, 'createdAt', defaultCreatedAt),
  };
}

export function mapNoteRow(row: Row): MemoryNote {
  return {
    id: readStr(row, 'id'),
    text: readStr(row, 'text'),
    topic: toMemoryTopic(readStr(row, 'topic', 'FrontOfHouse')),
    severity: toSeverity(readStr(row, 'severity', 'info')),
    shiftLabel: readStr(row, 'shiftLabel', 'Shift'),
    loggedBy: readStr(row, 'loggedBy', 'Owner'),
    mentions: readStrArray(row, 'mentions'),
    createdAt: readStr(row, 'createdAt'),
  };
}

export function mapGuestRow(row: Row): MemoryGuest {
  return {
    key: readStr(row, 'key'),
    name: readStr(row, 'name'),
    allergies: readStr(row, 'allergies', 'None noted'),
    preferences: readStr(row, 'preferences'),
    vipTier: toVipTier(readStr(row, 'vipTier', 'regular')),
    recoveryContext: readStr(row, 'recoveryContext'),
    updatedAt: readStr(row, 'updatedAt'),
  };
}

export function mapSupplierRow(row: Row): MemorySupplier {
  return {
    key: readStr(row, 'key'),
    name: readStr(row, 'name'),
    category: readStr(row, 'category'),
    contact: readStr(row, 'contact'),
    schedule: readStr(row, 'schedule'),
    notes: readStr(row, 'notes'),
  };
}
