import type { RowDataPacket } from 'mysql2/promise';
import { dbReady, fromDb, insertSql, transaction } from './db';
import { BUCKETS, loadFile, writeFile, type Bucket } from './files';
import { TABLES } from './schema';

/**
 * Backup format: one JSON object per line. The first line identifies the file,
 * then come the rows of every table and finally the uploaded files (base64).
 */
const FORMAT = 'fuhrpark-qr-backup';
const PAGE = 500;

export async function* backupLines(): AsyncGenerator<string> {
  const pool = await dbReady();
  yield `${JSON.stringify({ format: FORMAT, version: 1, created_at: new Date().toISOString() })}\n`;
  for (const [table, def] of Object.entries(TABLES)) {
    const key = 'id' in def.columns ? 'id' : 'group_id, link_id';
    for (let offset = 0; ; offset += PAGE) {
      const [rows] = await pool.query<RowDataPacket[]>(`SELECT * FROM \`${table}\` ORDER BY ${key} LIMIT ${offset}, ${PAGE}`);
      if (rows.length) yield rows.map((r) => `${JSON.stringify({ table, row: fromDb(table, r) })}\n`).join('');
      if (rows.length < PAGE) break;
    }
  }
  const [files] = await pool.query<RowDataPacket[]>('SELECT bucket, path FROM files WHERE seq = 0 ORDER BY bucket, path');
  for (const f of files) {
    const file = await loadFile(f.bucket as Bucket, f.path);
    if (file) yield `${JSON.stringify({ file: { bucket: f.bucket, path: f.path, mime: file.mime, data: file.bytes.toString('base64') } })}\n`;
  }
}

/** Loads a backup into an empty installation: everything or, on any error, nothing. */
export async function restoreBackup(text: string): Promise<void> {
  const [head, ...entries] = text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
  if (head?.format !== FORMAT || head.version !== 1) throw new Error('Keine Sicherung dieser App');

  const byTable = new Map<string, Record<string, unknown>[]>();
  const files: { bucket: Bucket; path: string; mime: string; data: string }[] = [];
  for (const e of entries) {
    if (e.file) files.push(e.file);
    else if (Object.hasOwn(TABLES, e.table)) {
      if (!byTable.has(e.table)) byTable.set(e.table, []);
      byTable.get(e.table)!.push(e.row);
    } else throw new Error(`Unbekannte Tabelle: ${e.table}`);
  }
  if (!byTable.get('admin_users')?.length) throw new Error('Die Sicherung enthält kein Benutzerkonto');

  await transaction(async (c) => {
    // The locked settings row keeps two restores from running at the same time.
    await c.query('SELECT id FROM settings WHERE id = 1 FOR UPDATE');
    const [[users]] = await c.query<RowDataPacket[]>('SELECT COUNT(*) AS n FROM admin_users');
    if (Number(users.n) > 0) throw new Error('Die App ist bereits eingerichtet');
    for (const table of Object.keys(TABLES)) {
      const rows = byTable.get(table) ?? [];
      for (let i = 0; i < rows.length; i += PAGE) {
        const [sql, params] = insertSql(table, rows.slice(i, i + PAGE), table === 'settings');
        await c.query(sql, params);
      }
    }
    for (const f of files) {
      if (!BUCKETS.includes(f.bucket)) throw new Error('Unbekannter Dateibereich');
      await writeFile(c, f.bucket, f.path, Buffer.from(f.data, 'base64'), f.mime);
    }
  });
}
