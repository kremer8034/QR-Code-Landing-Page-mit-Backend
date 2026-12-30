import { countAdminUsers } from '@/lib/auth';
import { restoreBackup } from '@/lib/backup';
import { allow, clientIp } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';

const back = (path: string) => new Response(null, { status: 303, headers: { location: path } });

/** Restores a backup during first-time setup. Closed as soon as an account exists. */
export async function POST(request: Request) {
  const users = await countAdminUsers().catch(() => -1);
  if (users !== 0) return back('/admin/login');
  if (!allow(`restore:${await clientIp()}`, 10, 15 * 60 * 1000)) return back('/admin/setup?error=restore');
  try {
    const file = (await request.formData()).get('backup');
    if (!(file instanceof File)) return back('/admin/setup?error=restore');
    await restoreBackup(await file.text());
  } catch (e) {
    console.error('Wiederherstellung:', e instanceof Error ? e.message : e);
    return back('/admin/setup?error=restore');
  }
  return back('/admin/login?restored=1');
}
