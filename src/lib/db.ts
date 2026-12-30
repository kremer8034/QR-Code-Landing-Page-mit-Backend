import { randomUUID } from 'node:crypto';
import mysql, { type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';
import { SCHEMA_SQL, TABLES } from './schema';

/**
 * Server-only access to the MariaDB/MySQL database. Queries are written with a
 * small builder and never throw: like `{ data, error }`, so callers decide what
 * a failure means. Values are always escaped by the driver; table and column
 * names must be listed in schema.ts.
 */

type Value = string | number | boolean | null;
type Row = Record<string, any>;
export interface Result {
  data: any;
  error: { message: string } | null;
  count: number | null;
}

const globalForDb = globalThis as unknown as { qrfmPool?: Pool; qrfmReady?: Promise<void> };

export function isDbConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL || (process.env.DB_NAME && process.env.DB_USER));
}

function getPool(): Pool {
  if (globalForDb.qrfmPool) return globalForDb.qrfmPool;
  if (!isDbConfigured()) throw new Error('Die Datenbank ist nicht konfiguriert (DB_HOST, DB_NAME, DB_USER, DB_PASSWORD).');
  const host = process.env.DB_HOST || '127.0.0.1';
  const pool = mysql.createPool({
    ...(process.env.DB_NAME && process.env.DB_USER
      ? {
          // "localhost" may resolve to IPv6, which database users are often not allowed to use.
          host: host === 'localhost' ? '127.0.0.1' : host,
          port: Number(process.env.DB_PORT) || 3306,
          user: process.env.DB_USER,
          password: process.env.DB_PASSWORD ?? '',
          database: process.env.DB_NAME,
        }
      : { uri: process.env.DATABASE_URL }),
    charset: 'utf8mb4_unicode_ci',
    timezone: 'Z',
    dateStrings: true,
    connectionLimit: 5,
    maxIdle: 2,
    idleTimeout: 20_000, // shared hosting closes idle connections quickly
    connectTimeout: 10_000,
  });
  // CURRENT_TIMESTAMP must be UTC, like every date the app writes. Queued before the first query.
  pool.pool.on('connection', (c) => {
    c.query("SET time_zone = '+00:00', sql_mode = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION'");
  });
  return (globalForDb.qrfmPool = pool);
}

/** Creates missing tables once per process. A failure is retried on the next access. */
async function ready(): Promise<Pool> {
  const pool = getPool();
  globalForDb.qrfmReady ??= (async () => {
    for (const sql of SCHEMA_SQL) await pool.query(sql);
    await pool.query('INSERT IGNORE INTO settings (id) VALUES (1)');
  })().catch((e) => {
    globalForDb.qrfmReady = undefined;
    throw e;
  });
  await globalForDb.qrfmReady;
  return pool;
}

export async function transaction<T>(work: (c: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await (await ready()).getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

// ---------------------------------------------------------------------------
// Names and values
// ---------------------------------------------------------------------------
function tableDef(table: string) {
  if (!Object.hasOwn(TABLES, table)) throw new Error(`Unbekannte Tabelle: ${table}`);
  return TABLES[table];
}

function col(table: string, name: string): string {
  if (!Object.hasOwn(tableDef(table).columns, name)) throw new Error(`Unbekannte Spalte: ${table}.${name}`);
  return `\`${name}\``;
}

function toDb(table: string, name: string, value: unknown): Value {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
    throw new Error(`Ungültiger Wert für ${table}.${name}`);
  }
  if (tableDef(table).columns[name] === 'date') return new Date(String(value)).toISOString().slice(0, 23).replace('T', ' ');
  return value;
}

export function fromDb(table: string, row: Row): Row {
  const types = tableDef(table).columns;
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (v !== null && types[k] === 'bool') out[k] = Boolean(v);
    else if (v !== null && types[k] === 'date') out[k] = `${String(v).replace(' ', 'T')}Z`;
    else out[k] = v;
  }
  return out;
}

/** INSERT statement for one or more rows; columns missing in a row are NULL. */
export function insertSql(table: string, rows: Row[], update = false): [string, Value[][][]] {
  const names = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cols = names.map((n) => col(table, n));
  const values = rows.map((r) => names.map((n) => toDb(table, n, r[n])));
  const onDuplicate = update ? ` ON DUPLICATE KEY UPDATE ${cols.map((c) => `${c} = VALUES(${c})`).join(', ')}` : '';
  return [`INSERT INTO \`${table}\` (${cols.join(', ')}) VALUES ?${onDuplicate}`, [values]];
}

// ---------------------------------------------------------------------------
// Query builder
// ---------------------------------------------------------------------------
class Query implements PromiseLike<Result> {
  private action: 'select' | 'insert' | 'upsert' | 'update' | 'delete' = 'select';
  private columns: string | null = null;
  private countOnly = false;
  private rows: Row[] = [];
  private where: string[] = [];
  private params: unknown[] = [];
  private orderBy: string[] = [];
  private limitBy: [offset: number, count: number] | null = null;
  private one: 'single' | 'maybe' | null = null;
  private invalid: Error | null = null;

  constructor(private table: string) {
    this.check(() => tableDef(table));
  }

  /** Reports mistakes in names or values as the query's error instead of throwing while building. */
  private check(fn: () => void): this {
    try {
      fn();
    } catch (e) {
      this.invalid ??= e as Error;
    }
    return this;
  }

  select(columns = '*', opts?: { count?: 'exact'; head?: boolean }) {
    return this.check(() => {
      this.columns = columns === '*' ? '*' : columns.split(',').map((c) => col(this.table, c.trim())).join(', ');
      this.countOnly = Boolean(opts?.head);
    });
  }

  insert(rows: Row | Row[]) {
    this.action = 'insert';
    this.rows = Array.isArray(rows) ? rows : [rows];
    return this;
  }

  /** Inserts, or updates the given columns when the primary key already exists. */
  upsert(rows: Row | Row[]) {
    this.insert(rows);
    this.action = 'upsert';
    return this;
  }

  update(patch: Row) {
    this.action = 'update';
    this.rows = [patch];
    return this;
  }

  delete() {
    this.action = 'delete';
    return this;
  }

  eq(name: string, value: Value) {
    return this.check(() => {
      this.where.push(`${col(this.table, name)} = ?`);
      this.params.push(toDb(this.table, name, value));
    });
  }

  gte(name: string, value: Value) {
    return this.check(() => {
      this.where.push(`${col(this.table, name)} >= ?`);
      this.params.push(toDb(this.table, name, value));
    });
  }

  in(name: string, values: Value[]) {
    return this.check(() => {
      if (values.length === 0) {
        this.where.push('FALSE');
        return;
      }
      this.where.push(`${col(this.table, name)} IN (?)`);
      this.params.push(values.map((v) => toDb(this.table, name, v)));
    });
  }

  /** At least one of the columns has the given value. */
  anyOf(conditions: Record<string, Value>) {
    return this.check(() => {
      const parts = Object.entries(conditions).map(([name, value]) => {
        this.params.push(toDb(this.table, name, value));
        return `${col(this.table, name)} = ?`;
      });
      this.where.push(`(${parts.join(' OR ')})`);
    });
  }

  /** At least one of the columns contains the text (upper/lower case ignored). */
  search(names: string[], text: string) {
    return this.check(() => {
      const pattern = `%${text.replace(/[\\%_]/g, '\\$&')}%`;
      this.where.push(`(${names.map((n) => `${col(this.table, n)} LIKE ?`).join(' OR ')})`);
      for (const _ of names) this.params.push(pattern);
    });
  }

  order(name: string, opts?: { ascending?: boolean }) {
    return this.check(() => {
      this.orderBy.push(`${col(this.table, name)} ${opts?.ascending === false ? 'DESC' : 'ASC'}`);
    });
  }

  limit(count: number) {
    this.limitBy = [0, Math.trunc(count)];
    return this;
  }

  /** Rows from..to, both included. */
  range(from: number, to: number) {
    this.limitBy = [Math.trunc(from), Math.trunc(to - from + 1)];
    return this;
  }

  /** Exactly one row, otherwise an error. */
  single() {
    this.one = 'single';
    return this;
  }

  /** The row or null. */
  maybeSingle() {
    this.one = 'maybe';
    return this;
  }

  then<A = Result, B = never>(
    onOk?: ((value: Result) => A | PromiseLike<A>) | null,
    onError?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    return this.run().then(onOk, onError);
  }

  private async run(): Promise<Result> {
    try {
      if (this.invalid) throw this.invalid;
      return await this.execute(await ready());
    } catch (e) {
      const message = e instanceof Error ? e.message || (e as { code?: string }).code || 'Fehler' : String(e);
      console.error(`Datenbank (${this.action} ${this.table}):`, message);
      return { data: null, error: { message }, count: null };
    }
  }

  private filter(): string {
    return this.where.length ? ` WHERE ${this.where.join(' AND ')}` : '';
  }

  private async read(pool: Pool): Promise<Row[]> {
    const order = this.orderBy.length ? ` ORDER BY ${this.orderBy.join(', ')}` : '';
    const limit = this.limitBy ? ` LIMIT ${this.limitBy[0]}, ${this.limitBy[1]}` : '';
    const sql = `SELECT ${this.columns ?? '*'} FROM \`${this.table}\`${this.filter()}${order}${limit}`;
    const [rows] = await pool.query<RowDataPacket[]>(sql, this.params);
    return rows.map((r) => fromDb(this.table, r));
  }

  private finish(rows: Row[]): Result {
    if (!this.one) return { data: rows, error: null, count: null };
    if (rows.length > 1 || (this.one === 'single' && rows.length === 0)) {
      throw new Error(`Eine Zeile erwartet, ${rows.length} gefunden`);
    }
    return { data: rows[0] ?? null, error: null, count: null };
  }

  private async execute(pool: Pool): Promise<Result> {
    const t = `\`${this.table}\``;
    const nothing: Result = { data: null, error: null, count: null };

    if (this.action === 'select') {
      if (this.countOnly) {
        const [rows] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS n FROM ${t}${this.filter()}`, this.params);
        return { data: null, error: null, count: Number(rows[0].n) };
      }
      return this.finish(await this.read(pool));
    }

    if (this.action === 'insert' || this.action === 'upsert') {
      if (this.rows.length === 0) return this.columns ? this.finish([]) : nothing;
      const uuid = tableDef(this.table).uuid;
      const rows: Row[] = uuid ? this.rows.map((r) => ({ id: randomUUID(), ...r })) : this.rows;
      const [sql, params] = insertSql(this.table, rows, this.action === 'upsert');
      await pool.query(sql, params);
      if (!this.columns || !uuid) return nothing;
      this.in('id', rows.map((r) => r.id));
      return this.finish(await this.read(pool));
    }

    // Changing or deleting without a condition would hit the whole table.
    if (this.where.length === 0) throw new Error('Bedingung fehlt');

    if (this.action === 'update') {
      const names = Object.keys(this.rows[0]);
      const set = names.map((n) => `${col(this.table, n)} = ?`).join(', ');
      const values = names.map((n) => toDb(this.table, n, this.rows[0][n]));
      await pool.query<ResultSetHeader>(`UPDATE ${t} SET ${set}${this.filter()}`, [...values, ...this.params]);
      return nothing;
    }

    const removed = this.columns ? await this.read(pool) : null;
    await pool.query<ResultSetHeader>(`DELETE FROM ${t}${this.filter()}`, this.params);
    return removed ? this.finish(removed) : nothing;
  }
}

export function getDb() {
  return { from: (table: string) => new Query(table) };
}

export { ready as dbReady };
