import { getDb } from '@/lib/db';
import { loadFile } from '@/lib/files';
import { logoPath } from '@/lib/file-url';
import { getSettings, resolveBaseUrl } from '@/lib/settings';
import { buildLabelPdf } from '@/lib/labels';
import { publicOrigin } from '@/lib/origin';
import { requireSession } from '@/lib/guard';
import { isUuid } from '@/lib/validate';
import type { Vehicle } from '@/lib/types';

export const dynamic = 'force-dynamic';

async function loadLogo(logoUrl: string | null): Promise<Uint8Array | null> {
  const path = logoPath(logoUrl);
  if (!path) return null;
  try {
    return (await loadFile('branding', path))?.bytes ?? null;
  } catch {
    return null;
  }
}

async function generate(rawIds: unknown[]) {
  const ids = [...new Set(rawIds.map(String).map((s) => s.trim()).filter(isUuid))];
  const db = getDb();
  const map = new Map<string, Vehicle>();
  // In chunks, to keep each query small.
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await db.from('vehicles').select('*').in('id', ids.slice(i, i + 100));
    for (const v of (data as Vehicle[]) ?? []) map.set(v.id, v);
  }
  // Preserve the requested order.
  const vehicles = ids.map((id) => map.get(id)).filter(Boolean) as Vehicle[];
  if (vehicles.length === 0) return new Response('keine Fahrzeuge', { status: 400 });

  const settings = await getSettings();
  const baseUrl = resolveBaseUrl(settings, await publicOrigin());
  const logo = await loadLogo(settings.logo_url);

  const pdf = await buildLabelPdf(vehicles, settings, baseUrl, logo);
  const filename = vehicles.length === 1
    ? `Etikett_${(vehicles[0].license_plate || vehicles[0].public_id).replace(/[^a-zA-Z0-9_-]+/g, '_')}.pdf`
    : `Etiketten_${vehicles.length}_Fahrzeuge.pdf`;

  return new Response(new Uint8Array(pdf), {
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${filename}"`,
    },
  });
}

export async function GET(request: Request) {
  await requireSession();
  const { searchParams } = new URL(request.url);
  return generate((searchParams.get('ids') ?? '').split(','));
}

export async function POST(request: Request) {
  await requireSession();
  const form = await request.formData();
  return generate(String(form.get('ids') ?? '').split(','));
}
