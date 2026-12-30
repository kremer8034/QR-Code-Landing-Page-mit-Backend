import { redirect } from 'next/navigation';
import { createSession, validateSession } from '@/lib/auth';
import { isDemo } from '@/lib/demo/mode';
import { createArea } from '@/lib/demo/store';
import { allow, clientIp } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';

/** Entry to the public demo: creates the visitor's area and signs them in. */
export async function GET() {
  if (!isDemo()) return new Response('not found', { status: 404 });
  if (!(await validateSession())) {
    if (!allow(`demo:${await clientIp()}`, 30, 60 * 60 * 1000)) {
      return new Response('Zu viele Aufrufe. Bitte in einer Stunde noch einmal versuchen.', {
        status: 429,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }
    await createSession(createArea());
  }
  redirect('/admin');
}
