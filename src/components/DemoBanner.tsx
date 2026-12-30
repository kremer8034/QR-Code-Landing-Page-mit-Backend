import { restartDemoAction } from '@/app/admin/auth-actions';
import { demoImprint, isDemo } from '@/lib/demo/mode';
import { Card, CardBody } from './ui';

function Imprint({ className }: { className?: string }) {
  const url = demoImprint();
  return url ? <a href={url} className={className}>Impressum</a> : null;
}

/** Strip above every backoffice page of the public demo. */
export function DemoBanner() {
  if (!isDemo()) return null;
  return (
    <div className="mb-6 rounded-2xl bg-gray-900 text-white px-5 py-3 text-sm flex flex-wrap items-center gap-x-6 gap-y-2">
      <p className="flex-1 min-w-64">
        <strong>Demo.</strong> Öffne ein Fahrzeug und scanne den QR-Code mit deinem Handy. Diesen Bereich bearbeitest nur du,
        er wird nach 24 Stunden gelöscht.
      </p>
      <form action={restartDemoAction}>
        <button className="underline font-semibold cursor-pointer">Neu anfangen</button>
      </form>
      <Imprint className="underline" />
    </div>
  );
}

/** Entry page of the public demo. A plain link: Next.js must not prefetch /demo. */
export function DemoStart() {
  return (
    <main className="min-h-screen flex items-center justify-center p-6 bg-gray-100">
      <Card className="max-w-md w-full">
        <CardBody className="p-8 space-y-4">
          <h1 className="text-2xl font-bold text-gray-900">Fuhrpark QR ausprobieren</h1>
          <p className="text-gray-600">
            Du bekommst einen eigenen Bereich mit erfundenen Fahrzeugen, Inhalten und Aufrufen. Du kannst alles ändern und die
            QR-Codes mit dem Handy scannen.
          </p>
          <p className="text-gray-600">Nach 24 Stunden wird dein Bereich gelöscht. Bitte trotzdem keine echten Daten eintragen.</p>
          <a href="/demo" className="block text-center rounded-xl px-4 py-2.5 font-semibold text-white bg-[#e2001a] hover:bg-[#b80015]">
            Demo starten
          </a>
          <p className="text-center text-sm text-gray-500"><Imprint className="underline" /></p>
        </CardBody>
      </Card>
    </main>
  );
}
