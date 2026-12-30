import { createHash } from 'node:crypto';
import { recordScan } from '@/lib/queries';
import { allow, clientIp } from '@/lib/ratelimit';
import { isUuid } from '@/lib/validate';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => ({}));
    const vehicleId = typeof body.vehicleId === 'string' ? body.vehicleId : null;
    if (!vehicleId || !isUuid(vehicleId)) return new Response('bad request', { status: 400 });

    const ua = request.headers.get('user-agent')?.slice(0, 500);
    const referrer = request.headers.get('referer')?.slice(0, 500);
    const ip = await clientIp();
    if (!allow(`scan:${ip}`, 60, 60 * 1000)) return new Response('too many requests', { status: 429 });
    // Store only a salted hash of the IP (privacy: no raw IPs persisted).
    const ipHash = ip !== 'unknown'
      ? createHash('sha256').update(ip + (process.env.SESSION_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '')).digest('hex').slice(0, 32)
      : undefined;

    await recordScan(vehicleId, { ua, referrer, ipHash });
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 200 });
  }
}
