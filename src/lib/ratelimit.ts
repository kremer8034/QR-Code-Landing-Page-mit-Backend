import { headers } from 'next/headers';

// In-memory sliding window. It lives in one server process, which is enough to
// slow down password guessing; it is not a shared quota across instances.
const hits = new Map<string, number[]>();
const MAX_KEYS = 10_000;

/** Counts an attempt and returns false once `max` attempts in `windowMs` are used up. */
export function allow(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.delete(key); // re-insert so the map stays ordered by last use
  hits.set(key, recent);
  if (hits.size > MAX_KEYS) hits.delete(hits.keys().next().value as string);
  return true;
}

export function resetLimit(key: string): void {
  hits.delete(key);
}

export async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || 'unknown';
}
