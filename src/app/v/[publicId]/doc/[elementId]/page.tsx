import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { getActiveVehicle, resolveVehicleLinks } from '@/lib/queries';
import { getSettings, themeStyle } from '@/lib/settings';

export const dynamic = 'force-dynamic';

export default async function DocViewer({
  params,
}: {
  params: Promise<{ publicId: string; elementId: string }>;
}) {
  const { publicId, elementId } = await params;
  const vehicle = await getActiveVehicle(publicId);
  if (!vehicle) notFound();
  const item = (await resolveVehicleLinks(vehicle)).find((r) => r.link.id === elementId)?.link;
  if (!item || item.type !== 'pdf' || !item.storage_path) notFound();

  const settings = await getSettings();

  return (
    <div className="h-screen flex flex-col bg-gray-800" style={themeStyle(settings) as React.CSSProperties}>
      <header
        className="flex items-center gap-3 px-4 py-3 text-white shrink-0"
        style={{ background: 'var(--brand)', color: 'var(--brand-fg)' }}
      >
        <Link href={`/v/${publicId}`} className="inline-flex items-center gap-1 font-medium">
          <ChevronLeft size={20} /> Zurück
        </Link>
        <span className="font-semibold truncate">{item.label || 'Dokument'}</span>
      </header>

      {/* Embedded inline preview. No download button is offered. */}
      <object data={`/api/content/${item.id}#toolbar=0`} type="application/pdf" className="flex-1 w-full">
        <iframe src={`/api/content/${item.id}#toolbar=0`} className="w-full h-full" title={item.label || 'Dokument'} />
      </object>
    </div>
  );
}
