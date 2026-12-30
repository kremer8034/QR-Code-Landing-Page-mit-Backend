import { loadFile } from '@/lib/files';
import { decodeName } from '@/lib/file-url';

export const dynamic = 'force-dynamic';

/** Serves the logo and own symbols. PDFs and images of the content elements go through /api/content. */
export async function GET(_request: Request, { params }: { params: Promise<{ bucket: string; name: string }> }) {
  const { bucket, name } = await params;
  if (bucket !== 'branding' && bucket !== 'icons') return new Response('not found', { status: 404 });
  const file = await loadFile(bucket, decodeName(name)).catch(() => null);
  if (!file) return new Response('not found', { status: 404 });
  return new Response(new Uint8Array(file.bytes), {
    headers: {
      'content-type': file.mime,
      // Every upload gets a new random name, so the content of an address never changes.
      'cache-control': 'private, max-age=31536000, immutable',
    },
  });
}
