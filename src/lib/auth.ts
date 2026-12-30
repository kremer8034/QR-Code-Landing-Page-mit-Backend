import { cookies } from 'next/headers';
import { createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { SignJWT, jwtVerify } from 'jose';
import { getSupabaseAdmin } from './supabase';
import type { AdminUser, SessionUser } from './types';

const COOKIE_NAME = 'qrfm_session';
const SESSION_DAYS = 7;

function sessionSecret(): Uint8Array {
  // Fallback so the app still works if SESSION_SECRET is unset. Never fall back
  // to a constant: the source is public, so anyone could forge a session.
  const secret = process.env.SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new Error('SESSION_SECRET ist nicht gesetzt.');
  return new TextEncoder().encode(secret);
}

// ---------------------------------------------------------------------------
// Password hashing (scrypt — no native dependencies, Docker-friendly)
// ---------------------------------------------------------------------------
const scryptAsync = promisify(scrypt) as (password: string, salt: string, length: number) => Promise<Buffer>;

export async function hashPassword(password: string): Promise<{ hash: string; salt: string }> {
  const salt = randomBytes(16).toString('hex');
  const hash = (await scryptAsync(password, salt, 64)).toString('hex');
  return { hash, salt };
}

export async function verifyPassword(password: string, hash: string, salt: string): Promise<boolean> {
  try {
    const derived = await scryptAsync(password, salt, 64);
    const stored = Buffer.from(hash, 'hex');
    if (derived.length !== stored.length) return false;
    return timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Session token (httpOnly cookie, signed JWT)
// ---------------------------------------------------------------------------
/** Changes with the password, so changing it ends all existing sessions. */
function passwordStamp(passwordHash: string | null): string {
  return createHmac('sha256', sessionSecret()).update(passwordHash ?? '').digest('hex').slice(0, 32);
}

export async function createSession(user: Pick<AdminUser, 'id' | 'password_hash'>): Promise<void> {
  const token = await new SignJWT({ pw: passwordStamp(user.password_hash) })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DAYS}d`)
    .sign(sessionSecret());

  (await cookies()).set(COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export async function destroySession(): Promise<void> {
  (await cookies()).delete(COOKIE_NAME);
}

async function readToken(): Promise<{ id: string; pw: string } | null> {
  const token = (await cookies()).get(COOKIE_NAME)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, sessionSecret(), { algorithms: ['HS256'] });
    return { id: String(payload.sub), pw: String(payload.pw ?? '') };
  } catch {
    return null;
  }
}

/** User id from the signed cookie, not yet checked against the database. */
export async function sessionUserId(): Promise<string | null> {
  return (await readToken())?.id ?? null;
}

/**
 * Verify the session cookie AND re-check the user against the database, so that
 * deleted/deactivated accounts lose access immediately and role changes take
 * effect without re-login. Returns the authoritative session user, or null.
 */
export async function validateSession(): Promise<SessionUser | null> {
  const session = await readToken();
  if (!session) return null;
  try {
    const supabase = getSupabaseAdmin();
    const { data } = await supabase
      .from('admin_users')
      .select('id, email, name, role, active, password_hash')
      .eq('id', session.id)
      .maybeSingle();
    const u = data as Pick<AdminUser, 'id' | 'email' | 'name' | 'role' | 'active' | 'password_hash'> | null;
    if (!u || !u.active || passwordStamp(u.password_hash) !== session.pw) return null;
    return { id: u.id, email: u.email, name: u.name, role: u.role };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// User lookup helpers
// ---------------------------------------------------------------------------
export async function countAdminUsers(): Promise<number> {
  const supabase = getSupabaseAdmin();
  const { count, error } = await supabase
    .from('admin_users')
    .select('id', { count: 'exact', head: true });
  // Never report 0 on a failed query: 0 opens the public first-time setup.
  if (error || count === null) throw new Error(`admin_users: ${error?.message ?? 'keine Anzahl'}`);
  return count;
}

export async function findUserByEmail(email: string): Promise<AdminUser | null> {
  const supabase = getSupabaseAdmin();
  // Exact, case-insensitive match. Emails are always stored lower-cased, so a
  // plain equality check avoids any LIKE/ilike wildcard interpretation of the
  // user-supplied value (e.g. "%").
  const normalized = email.trim().toLowerCase();
  const { data } = await supabase
    .from('admin_users')
    .select('*')
    .eq('email', normalized)
    .maybeSingle();
  return (data as AdminUser) ?? null;
}

export async function authenticate(email: string, password: string): Promise<AdminUser | null> {
  const user = await findUserByEmail(email);
  const usable = user?.active && user.provider === 'local' && user.password_hash && user.password_salt;
  // Hash in every case, so the response time does not reveal which accounts exist.
  const ok = await verifyPassword(password, usable ? user.password_hash! : '00'.repeat(64), usable ? user.password_salt! : 'x');
  if (!usable || !ok) return null;

  const supabase = getSupabaseAdmin();
  await supabase.from('admin_users').update({ last_login: new Date().toISOString() }).eq('id', user.id);
  return user;
}
