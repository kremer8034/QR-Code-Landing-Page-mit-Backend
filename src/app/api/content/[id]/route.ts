import { getSupabaseAdmin } from '@/lib/supabase';
import { CONTENT_MIMES } from '@/lib/upload';
import { isUuid } from '@/lib/validate';
import type { LinkItem } from '@/lib/types';

export const dynamic = 'force-dynamic';

/**
 * Streams an uploaded content file (PDF or image) inline from the private
 * 'content' bucket. Served without a Content-Disposition: attachment header so
 * PDFs render in an embedded viewer rather than downloading.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isUuid(id)) return new Response('not found', { status: 404 });
  const supabase = getSupabaseAdmin();

  const { data } = await supabase
    .from('links')
    .select('storage_path, mime, type')
    .eq('id', id)
    .maybeSingle();
  const item = data as Pick<LinkItem, 'storage_path' | 'mime' | 'type'> | null;

  if (!item || !item.storage_path) return new Response('not found', { status: 404 });

  const { data: file, error } = await supabase.storage.from('content').download(item.storage_path);
  if (error || !file) return new Response('not found', { status: 404 });

  const buffer = Buffer.from(await file.arrayBuffer());
  // Anything but the known document and image formats is only offered as a download.
  const mime = item.mime && CONTENT_MIMES.has(item.mime) ? item.mime : null;
  return new Response(new Uint8Array(buffer), {
    headers: {
      'content-type': mime ?? 'application/octet-stream',
      'content-disposition': mime ? 'inline' : 'attachment',
      'cache-control': 'private, max-age=300',
    },
  });
}
