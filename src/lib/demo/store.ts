import { cache } from 'react';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { demoFile } from './files';
import { seed } from './seed';

/**
 * Data store for the public demo. It answers the subset of the Supabase client
 * API this app uses, from memory and one JSON file per visitor.
 *
 * The first 8 hex digits of every row id name the visitor's area. The
 * backoffice only ever reaches the area named by the signed session cookie. A
 * scanned landing page has no session, so it is found through its public id.
 */

export type Row = Record<string, any>;
export type Tables = Record<string, Row[]>;
interface Area { created: number; mtime: number; tables: Tables }

const LIFETIME = 24 * 60 * 60 * 1000;
const MAX_AREAS = 300;
const MAX_ROWS: Record<string, number> = { vehicles: 500, links: 200, groups: 100, link_placements: 5000, group_link_order: 5000, scans: 3000 };
const MAX_TEXT = 2000;
const TAG = /^[0-9a-f]{8}$/;

// On globalThis: Next.js may load this module more than once per process.
const g = globalThis as unknown as { __demoAreas?: Map<string, Area> };
const areas = (g.__demoAreas ??= new Map<string, Area>());

function dir(): string {
  const path = process.env.DEMO_DATA_DIR || join(tmpdir(), 'qr-demo');
  mkdirSync(path, { recursive: true, mode: 0o700 });
  return path;
}

const fileOf = (tag: string) => join(dir(), `${tag}.json`);

export function removeArea(tag: string): void {
  if (!TAG.test(tag)) return;
  areas.delete(tag);
  try { unlinkSync(fileOf(tag)); } catch { /* already gone */ }
}

/** Returns the area, re-reading its file if another server process changed it. */
function load(tag: string): Area | null {
  if (!TAG.test(tag)) return null;
  let area = areas.get(tag) ?? null;
  try {
    const mtime = statSync(fileOf(tag)).mtimeMs;
    if (!area || area.mtime !== mtime) {
      area = { ...(JSON.parse(readFileSync(fileOf(tag), 'utf8')) as Omit<Area, 'mtime'>), mtime };
      areas.set(tag, area);
    }
  } catch {
    areas.delete(tag);
    return null;
  }
  if (Date.now() - area.created > LIFETIME) {
    removeArea(tag);
    return null;
  }
  return area;
}

function save(tag: string, area: Area): void {
  const tmp = join(dir(), `${tag}.${randomBytes(4).toString('hex')}.tmp`);
  writeFileSync(tmp, JSON.stringify({ created: area.created, tables: area.tables }), { mode: 0o600 });
  renameSync(tmp, fileOf(tag));
  area.mtime = statSync(fileOf(tag)).mtimeMs;
  areas.set(tag, area);
}

function allTags(): string[] {
  return readdirSync(dir()).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
}

const newId = (tag: string) => tag + randomUUID().slice(8);

/** Creates a prefilled area and returns its user, ready for createSession(). */
export function createArea(): { id: string; password_hash: string } {
  const tags = allTags().filter((t) => load(t)); // load() drops expired areas
  tags.sort((a, b) => areas.get(a)!.created - areas.get(b)!.created);
  while (tags.length >= MAX_AREAS) removeArea(tags.shift()!);

  let tag: string;
  do tag = randomBytes(4).toString('hex'); while (tags.includes(tag));
  const tables = seed(() => newId(tag));
  save(tag, { created: Date.now(), mtime: 0, tables });
  const user = tables.admin_users[0];
  return { id: user.id, password_hash: user.password_hash };
}

// ---------------------------------------------------------------------------
// Which area does a query belong to?
// ---------------------------------------------------------------------------
/** Area of the landing page being rendered; cache() makes this one object per request. */
const pageArea = cache((): { tag: string | null } => ({ tag: null }));

async function sessionTag(): Promise<string | null> {
  const { sessionUserId } = await import('../auth');
  return (await sessionUserId())?.slice(0, 8) ?? null;
}

type Test = { col: string; op: string; value: any };

async function areaTag(q: Query): Promise<string | null> {
  if (q.action === 'insert' && q.table === 'scans') return String(q.rows[0]?.vehicle_id ?? '').slice(0, 8);
  if (q.action !== 'select' || q.table === 'admin_users') return sessionTag();

  const publicId = q.tests.find((t) => t.col === 'public_id' && t.op === 'eq')?.value;
  if (publicId) {
    const tag = allTags().find((t) => load(t)?.tables.vehicles.some((v) => v.public_id === publicId)) ?? null;
    pageArea().tag = tag;
    return tag;
  }
  if (pageArea().tag) return pageArea().tag;
  // Documents and pictures of a landing page, requested by a phone without session.
  const id = q.tests.find((t) => t.col === 'id' && t.op === 'eq')?.value;
  if (q.table === 'links' && id) return String(id).slice(0, 8);
  return sessionTag();
}

// ---------------------------------------------------------------------------
// Query builder
// ---------------------------------------------------------------------------
const now = () => new Date().toISOString();
const DEFAULTS: Record<string, () => Row> = {
  groups: () => ({ description: '', color: '#888888' }),
  vehicles: () => ({ license_plate: '', name: '', group_id: null, vin: '', notes: '', label_headline: null, active: true }),
  links: () => ({ type: 'link', url: null, value: null, body: null, storage_path: null, mime: null, description: '', icon: 'lucide:Link', sort_order: 0, updated_at: now() }),
  link_placements: () => ({ group_id: null, vehicle_id: null, position: 0, enabled: true }),
};
const REFERENCES: Record<string, string> = { group_id: 'groups', vehicle_id: 'vehicles', link_id: 'links' };

function matches(row: Row, t: Test): boolean {
  const v = row[t.col];
  switch (t.op) {
    case 'eq': return v === t.value || (v !== null && v !== undefined && String(v) === String(t.value));
    case 'in': return (t.value as unknown[]).includes(v);
    case 'gte': return v >= t.value;
    case 'ilike': return String(v ?? '').toLowerCase().includes(String(t.value).replace(/%/g, '').toLowerCase());
    default: throw new Error(`Demo: Filter ${t.op} fehlt`);
  }
}

function compare(a: any, b: any): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  if (typeof a === 'string' && typeof b === 'string' && !/^\d{4}-\d\d-\d\dT/.test(a)) return a.localeCompare(b, 'de');
  return a < b ? -1 : 1;
}

const clip = (row: Row): Row =>
  Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'string' ? v.slice(0, MAX_TEXT) : v]));

type Result = { data: any; error: { message: string } | null; count: number | null };
const failed = (message: string): Result => ({ data: null, error: { message }, count: null });

class Query implements PromiseLike<Result> {
  action: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  rows: Row[] = [];
  tests: Test[] = [];
  private any: Test[][] = [];
  private sorts: { col: string; asc: boolean }[] = [];
  private window: [number, number] | null = null;
  private one: 'single' | 'maybe' | null = null;
  private wantCount = false;
  private head = false;
  private conflict = ['id'];

  constructor(readonly table: string) {}

  select(_columns?: string, options?: { count?: string; head?: boolean }) {
    this.wantCount = Boolean(options?.count);
    this.head = Boolean(options?.head);
    return this;
  }
  insert(rows: Row | Row[]) { this.action = 'insert'; this.rows = [rows].flat(); return this; }
  update(patch: Row) { this.action = 'update'; this.rows = [patch]; return this; }
  upsert(rows: Row | Row[], options?: { onConflict?: string }) {
    this.action = 'upsert';
    this.rows = [rows].flat();
    if (options?.onConflict) this.conflict = options.onConflict.split(',');
    return this;
  }
  delete() { this.action = 'delete'; return this; }
  eq(col: string, value: unknown) { this.tests.push({ col, op: 'eq', value }); return this; }
  in(col: string, value: unknown[]) { this.tests.push({ col, op: 'in', value }); return this; }
  gte(col: string, value: unknown) { this.tests.push({ col, op: 'gte', value }); return this; }
  or(expression: string) {
    this.any.push(expression.split(',').map((part) => {
      const [col, op, ...rest] = part.split('.');
      return { col, op, value: rest.join('.') };
    }));
    return this;
  }
  order(col: string, options?: { ascending?: boolean }) { this.sorts.push({ col, asc: options?.ascending !== false }); return this; }
  range(from: number, to: number) { this.window = [from, to]; return this; }
  limit(n: number) { this.window = [0, n - 1]; return this; }
  single() { this.one = 'single'; return this; }
  maybeSingle() { this.one = 'maybe'; return this; }

  then<A = Result, B = never>(ok?: ((r: Result) => A | PromiseLike<A>) | null, no?: ((e: any) => B | PromiseLike<B>) | null) {
    return this.run().then(ok, no);
  }

  private hits(row: Row): boolean {
    return this.tests.every((t) => matches(row, t)) && this.any.every((tests) => tests.some((t) => matches(row, t)));
  }

  private async run(): Promise<Result> {
    const tag = await areaTag(this);
    const area = tag ? load(tag) : null;
    if (!tag || !area) {
      // An unknown visitor sees nothing. Accounts report an error instead of 0, which would open the setup page.
      if (this.action !== 'select' || (this.table === 'admin_users' && this.wantCount)) return failed('Kein Demo-Bereich');
      return { data: this.one ? null : [], error: null, count: 0 };
    }
    // From here on nothing is awaited, so requests cannot interleave.
    const t = area.tables;
    let found: Row[];
    if (this.action === 'select') {
      found = t[this.table].filter((r) => this.hits(r));
    } else {
      const result = this.write(tag, t);
      if (typeof result === 'string') return failed(result);
      found = result;
      save(tag, area);
    }
    const count = this.wantCount ? found.length : null;
    if (this.head) return { data: null, error: null, count };
    if (this.sorts.length) {
      found = [...found].sort((a, b) => {
        for (const s of this.sorts) {
          const c = compare(a[s.col], b[s.col]);
          if (c) return s.asc ? c : -c;
        }
        return 0;
      });
    }
    if (this.window) found = found.slice(this.window[0], this.window[1] + 1);
    const data = found.map((r) => ({ ...r }));
    if (!this.one) return { data, error: null, count };
    if (data.length === 0 && this.one === 'single') return failed('Keine Zeile');
    return { data: data[0] ?? null, error: null, count };
  }

  /** Applies the change and returns the affected rows, or an error message. */
  private write(tag: string, t: Tables): Row[] | string {
    const badReference = (row: Row) =>
      Object.entries(REFERENCES).some(([col, table]) => row[col] && !t[table].some((r) => r.id === row[col]));

    if (this.action === 'insert' || this.action === 'upsert') {
      const done: Row[] = [];
      for (const input of this.rows.map(clip)) {
        if (badReference(input)) return 'Verweis auf einen unbekannten Eintrag';
        const old = this.action === 'upsert' ? t[this.table].find((r) => this.conflict.every((c) => r[c] === input[c])) : undefined;
        if (old) {
          done.push(Object.assign(old, input));
          continue;
        }
        if (t[this.table].length >= (MAX_ROWS[this.table] ?? 0)) {
          if (this.table !== 'scans') return 'In der Demo ist die Höchstzahl erreicht';
          t.scans.shift();
        }
        const row = { id: newId(tag), created_at: now(), ...DEFAULTS[this.table]?.(), ...input };
        t[this.table].push(row);
        done.push(row);
      }
      return done;
    }

    const found = t[this.table].filter((r) => this.hits(r));
    if (this.action === 'update') {
      const patch = clip(this.rows[0]);
      if (badReference(patch)) return 'Verweis auf einen unbekannten Eintrag';
      found.forEach((r) => Object.assign(r, patch));
      return found;
    }

    const gone = new Set(found);
    t[this.table] = t[this.table].filter((r) => !gone.has(r));
    const ids = new Set(found.map((r) => r.id));
    const cascade = (table: string, col: string) => { t[table] = t[table].filter((r) => !ids.has(r[col])); };
    if (this.table === 'vehicles') { cascade('link_placements', 'vehicle_id'); cascade('scans', 'vehicle_id'); }
    if (this.table === 'links') { cascade('link_placements', 'link_id'); cascade('group_link_order', 'link_id'); }
    if (this.table === 'groups') {
      cascade('link_placements', 'group_id');
      cascade('group_link_order', 'group_id');
      t.vehicles.forEach((v) => { if (ids.has(v.group_id)) v.group_id = null; });
    }
    return found;
  }
}

/** Uploads are refused: the demo must not become a public file host. */
const storage = {
  from: () => ({
    upload: async () => ({ data: null, error: { message: 'In der Demo gesperrt' } }),
    remove: async () => ({ data: [], error: null }),
    download: async (path: string) => {
      const file = await demoFile(path);
      return file ? { data: new Blob([new Uint8Array(file)]), error: null } : { data: null, error: { message: 'Nicht gefunden' } };
    },
  }),
};

export function demoClient(): SupabaseClient {
  return { from: (table: string) => new Query(table), storage } as unknown as SupabaseClient;
}
