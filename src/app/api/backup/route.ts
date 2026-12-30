import { backupLines } from '@/lib/backup';
import { requireAdmin } from '@/lib/guard';

export const dynamic = 'force-dynamic';

/** Downloads all data and files. Admins only: the backup contains password hashes and stored secrets. */
export async function GET() {
  await requireAdmin();
  const lines = backupLines();
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await lines.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      } catch (e) {
        console.error('Sicherung:', e);
        controller.error(e); // aborts the download instead of ending it as if complete
      }
    },
  });
  return new Response(stream, {
    headers: {
      'content-type': 'application/x-ndjson',
      'content-disposition': `attachment; filename="fuhrpark-qr-sicherung-${new Date().toISOString().slice(0, 10)}.jsonl"`,
      'cache-control': 'no-store',
    },
  });
}
