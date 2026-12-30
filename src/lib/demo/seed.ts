import type { Tables } from './store';
import { shortId } from '../ids';
import { DEFAULT_SETTINGS } from '../settings-defaults';

const HOUR = 60 * 60 * 1000;

/** Sample data for one visitor. Everything is invented; the phone numbers are reserved for fiction. */
export function seed(id: () => string): Tables {
  const start = Date.now();
  const ago = (hours: number) => new Date(start - hours * HOUR).toISOString();

  const groups = [
    ['Fahrdienst', 'Fahrten zu Arzt, Schule und Tagespflege', '#2563eb'],
    ['Menüservice', 'Essen auf Rädern', '#d97706'],
    ['Haustechnik', 'Werkstatt und Hausmeister', '#4d7c0f'],
    ['Verwaltung', 'Poolfahrzeuge der Geschäftsstelle', '#6b7280'],
  ].map(([name, description, color], i) => ({ id: id(), name, description, color, created_at: ago(900 - i) }));
  const [ride, meal, tech, office] = groups;

  const vehicles = ([
    ['MUS-DE 101', 'VW Caddy, Rollstuhlrampe', ride, 'Rampe jährlich prüfen lassen.'],
    ['MUS-DE 102', 'VW Caddy, Rollstuhlrampe', ride, ''],
    ['MUS-DE 105', 'Ford Transit, 9 Sitze', ride, 'Winterreifen liegen in Halle 2.'],
    ['MUS-DE 106', 'Mercedes Sprinter, 2 Rollstuhlplätze', ride, ''],
    ['MUS-DE 210', 'Fiat Doblò, Wärmebox', meal, 'Tour Nord'],
    ['MUS-DE 211', 'Fiat Doblò, Wärmebox', meal, 'Tour Süd'],
    ['MUS-DE 212E', 'Renault Kangoo Elektro', meal, 'Ladekarte im Handschuhfach'],
    ['MUS-DE 330', 'VW Transporter Pritsche', tech, 'Anhängerkupplung 2,5 t'],
    ['MUS-DE 331', 'Anhänger, 750 kg', tech, ''],
    ['MUS-DE 401E', 'VW ID.3', office, 'Buchung über den Kalender'],
    ['MUS-DE 402', 'Skoda Octavia Kombi', office, ''],
    ['MUS-DE 19', 'Opel Corsa (abgemeldet)', office, 'Verkauf geplant'],
  ] as const).map(([license_plate, name, group, notes], i) => ({
    id: id(), public_id: shortId(8), license_plate, name, group_id: group.id,
    vin: `WDEMO00000000${1000 + i}`, notes, label_headline: null, active: i !== 11, created_at: ago(800 - i),
  }));

  const linkRow = (type: string, label: string, icon: string, description: string, content: Record<string, string> = {}) =>
    ({ type, label, icon: `lucide:${icon}`, description, url: null, value: null, body: null, storage_path: null, mime: null, ...content });
  const contents: [ReturnType<typeof linkRow>, 'global' | (typeof groups)[number] | (typeof vehicles)[number][]][] = [
    [linkRow('link', 'Fahrzeugcheck vor der Abfahrt', 'ClipboardCheck', 'Licht, Reifen, Flüssigkeiten', { url: 'https://example.com/fahrzeugcheck' }), 'global'],
    [linkRow('link', 'Fahrtenbuch', 'BookOpen', 'Fahrt eintragen', { url: 'https://example.com/fahrtenbuch' }), 'global'],
    [linkRow('phone', 'Pannenhilfe', 'LifeBuoy', 'Tag und Nacht erreichbar', { value: '+49 30 23125 100' }), 'global'],
    [linkRow('pdf', 'Was tun nach einem Unfall?', 'AlertTriangle', 'Schritt für Schritt', { storage_path: 'demo/unfall.pdf', mime: 'application/pdf' }), 'global'],
    [linkRow('image', 'Hier liegt die Sicherheitsausrüstung', 'Image', '', { storage_path: 'demo/ausruestung.png', mime: 'image/png' }), ride],
    [linkRow('text', 'Rollstuhl sichern', 'Info', '', { body: 'Immer vier Gurte anlegen und die Bremse feststellen.\nBeckengurt nicht vergessen.' }), ride],
    [linkRow('phone', 'Leitstelle Fahrdienst', 'Phone', 'Mo bis Fr, 6 bis 18 Uhr', { value: '+49 30 23125 110' }), ride],
    [linkRow('link', 'Tourenplan heute', 'Navigation', 'Reihenfolge der Kunden', { url: 'https://example.com/tourenplan' }), meal],
    [linkRow('text', 'Temperatur prüfen', 'Utensils', '', { body: 'Warme Speisen mindestens 65 °C.\nMessung vor der ersten Auslieferung notieren.' }), meal],
    [linkRow('address', 'Vertragswerkstatt', 'Wrench', 'Autohaus Muster', { value: 'Musterstraße 1, 12345 Musterstadt' }), tech],
    [linkRow('email', 'Schaden melden', 'Camera', 'Am besten gleich mit Foto', { value: 'fuhrpark@example.com' }), 'global'],
    [linkRow('text', 'Laden', 'Info', '', { body: 'Bitte ab 30 % Restladung anstecken. Die Ladekarte liegt im Handschuhfach.' }), [vehicles[6], vehicles[9]]],
  ];
  const links = contents.map(([row], i) => ({ id: id(), ...row, sort_order: i + 1, created_at: ago(700 - i), updated_at: ago(200 - i) }));
  const placement = (link_id: string, target: Record<string, string | null>) =>
    ({ id: id(), link_id, group_id: null, vehicle_id: null, position: 0, enabled: true, created_at: ago(600), ...target });
  const link_placements = contents.flatMap(([, target], i) => {
    if (target === 'global') return [placement(links[i].id, { scope: 'global' })];
    if (Array.isArray(target)) return target.map((v) => placement(links[i].id, { scope: 'vehicle', vehicle_id: v.id }));
    return [placement(links[i].id, { scope: 'group', group_id: target.id })];
  });

  // About a month of scans, mostly during the day and more for busy vehicles.
  const weight = [9, 7, 6, 4, 8, 7, 5, 3, 1, 3, 2];
  const pool = weight.flatMap((n, i) => Array<number>(n).fill(i));
  const scans = Array.from({ length: 340 }, () => {
    const at = new Date(start - Math.random() ** 1.2 * 30 * 24 * HOUR);
    if (start - at.getTime() > 24 * HOUR) at.setUTCHours(5 + Math.floor(Math.random() * 12));
    return { id: id(), vehicle_id: vehicles[pool[Math.floor(Math.random() * pool.length)]].id, created_at: at.toISOString(), user_agent: null, referrer: null, ip_hash: null };
  }).sort((a, b) => a.created_at.localeCompare(b.created_at));

  return {
    settings: [{ ...DEFAULT_SETTINGS, app_name: 'Fuhrpark Musterstadt', updated_at: ago(300) }],
    // The password hash is only a random marker for the session. Nobody can log in with a password.
    admin_users: [{ id: id(), email: 'demo@example.com', name: 'Demo-Zugang', role: 'editor', password_hash: shortId(32), password_salt: null,
      provider: 'local', oidc_sub: null, active: true, created_at: ago(900), last_login: ago(0), reset_token_hash: null, reset_expires: null }],
    groups, vehicles, links, link_placements, group_link_order: [], icons: [], scans,
  };
}
