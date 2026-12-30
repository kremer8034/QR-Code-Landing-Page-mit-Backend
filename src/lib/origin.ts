import { headers } from 'next/headers';

/** APP_BASE_URL without trailing slash, or null when unset. */
export function configuredOrigin(): string | null {
  const value = process.env.APP_BASE_URL?.trim().replace(/\/+$/, '');
  return value || null;
}

/**
 * Public origin of this installation. APP_BASE_URL wins: behind a reverse proxy
 * `request.url` holds the internal address (e.g. http://localhost:3000), and the
 * Host header is supplied by the client.
 */
export async function publicOrigin(): Promise<string> {
  const configured = configuredOrigin();
  if (configured) return configured;
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host');
  if (!host) return '';
  const local = /^(localhost|127\.0\.0\.1)(:|$)/.test(host);
  const proto = h.get('x-forwarded-proto')?.split(',')[0].trim() ?? (local ? 'http' : 'https');
  return `${proto}://${host}`;
}
