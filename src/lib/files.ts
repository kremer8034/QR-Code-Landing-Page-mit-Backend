import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { dbReady, transaction } from './db';

/**
 * Uploaded files. They live in the database next to the data, so they survive
 * every new deployment and are part of the same backup.
 * branding = logo, icons = own symbols (both public), content = PDFs and images.
 */
export type Bucket = 'branding' | 'icons' | 'content';
export const BUCKETS: Bucket[] = ['branding', 'icons', 'content'];

// Small enough for a server that only accepts 1 MB per statement (escaping doubles the size).
const CHUNK = 256 * 1024;

export async function writeFile(c: PoolConnection, bucket: Bucket, path: string, bytes: Uint8Array, mime: string) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i * CHUNK < buf.length; i++) {
    await c.query('INSERT INTO files (bucket, path, seq, mime, data) VALUES (?, ?, ?, ?, ?)', [
      bucket, path, i, mime, buf.subarray(i * CHUNK, (i + 1) * CHUNK),
    ]);
  }
}

/** Returns false (and logs why) when the file could not be stored. */
export async function saveFile(bucket: Bucket, path: string, bytes: Uint8Array, mime: string): Promise<boolean> {
  try {
    await transaction((c) => writeFile(c, bucket, path, bytes, mime));
    return true;
  } catch (e) {
    console.error('Datei speichern:', e instanceof Error ? e.message : e);
    return false;
  }
}

export async function loadFile(bucket: Bucket, path: string): Promise<{ bytes: Buffer; mime: string } | null> {
  const pool = await dbReady();
  const [rows] = await pool.query<RowDataPacket[]>(
    'SELECT mime, data FROM files WHERE bucket = ? AND path = ? ORDER BY seq', [bucket, path],
  );
  if (rows.length === 0) return null;
  return { bytes: Buffer.concat(rows.map((r) => r.data as Buffer)), mime: rows[0].mime };
}

export async function deleteFile(bucket: Bucket, path: string): Promise<void> {
  try {
    await (await dbReady()).query('DELETE FROM files WHERE bucket = ? AND path = ?', [bucket, path]);
  } catch (e) {
    console.error('Datei löschen:', e instanceof Error ? e.message : e);
  }
}
