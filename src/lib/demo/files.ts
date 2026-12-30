import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { PICTURE } from './picture';

const STEPS: [string, string][] = [
  ['Ruhe bewahren und absichern', 'Warnblinker an, Warnweste anziehen, Warndreieck aufstellen.'],
  ['Verletzten helfen', 'Notruf 112 wählen. Erste Hilfe leisten.'],
  ['Unfall aufnehmen', 'Fotos machen, Namen und Kennzeichen der Beteiligten notieren.'],
  ['Nichts unterschreiben', 'Kein Schuldeingeständnis abgeben. Im Zweifel die Polizei rufen.'],
  ['Fuhrpark informieren', 'Schaden noch am selben Tag melden, auch wenn er klein ist.'],
];

async function accidentPdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle('Was tun nach einem Unfall?');
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([420, 595]);
  const red = rgb(0.886, 0, 0.102);
  page.drawRectangle({ x: 0, y: 505, width: 420, height: 90, color: red });
  page.drawText('Was tun nach einem Unfall?', { x: 32, y: 542, size: 23, font: bold, color: rgb(1, 1, 1) });
  STEPS.forEach(([title, text], i) => {
    const y = 450 - i * 78;
    page.drawCircle({ x: 48, y: y + 4, size: 16, color: red });
    page.drawText(String(i + 1), { x: 44, y: y - 1, size: 15, font: bold, color: rgb(1, 1, 1) });
    page.drawText(title, { x: 78, y: y + 5, size: 14, font: bold });
    page.drawText(text, { x: 78, y: y - 13, size: 10.5, font, color: rgb(0.3, 0.3, 0.3) });
  });
  page.drawText('Beispieldokument der Demo', { x: 32, y: 28, size: 9, font, color: rgb(0.5, 0.5, 0.5) });
  return pdf.save();
}

/** The files behind the sample contents. */
export async function demoFile(path: string): Promise<Uint8Array | null> {
  if (path === 'demo/unfall.pdf') return accidentPdf();
  if (path === 'demo/ausruestung.png') return Buffer.from(PICTURE, 'base64');
  return null;
}
