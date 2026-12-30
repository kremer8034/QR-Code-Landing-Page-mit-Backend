'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import * as XLSX from 'xlsx';
import { getSupabaseAdmin } from '@/lib/supabase';
import { requireSession } from '@/lib/guard';
import { fetchAll } from '@/lib/paginate';
import { shortId } from '@/lib/ids';
import { isDemo } from '@/lib/demo/mode';

async function uniquePublicId(): Promise<string> {
  const supabase = getSupabaseAdmin();
  for (let i = 0; i < 8; i++) {
    const id = shortId(8);
    const { data } = await supabase.from('vehicles').select('id').eq('public_id', id).maybeSingle();
    if (!data) return id;
  }
  return shortId(12);
}

export async function createVehicle(formData: FormData) {
  await requireSession();
  const supabase = getSupabaseAdmin();
  const public_id = await uniquePublicId();

  const groupId = String(formData.get('group_id') ?? '');
  const { data, error } = await supabase
    .from('vehicles')
    .insert({
      public_id,
      license_plate: String(formData.get('license_plate') ?? '').trim(),
      name: String(formData.get('name') ?? '').trim(),
      vin: String(formData.get('vin') ?? '').trim(),
      notes: String(formData.get('notes') ?? '').trim(),
      label_headline: (String(formData.get('label_headline') ?? '').trim() || null),
      group_id: groupId || null,
      active: formData.get('active') !== null,
    })
    .select('id')
    .single();

  if (error || !data) redirect('/admin/vehicles?error=create');
  revalidatePath('/admin/vehicles');
  redirect(`/admin/vehicles/${data.id}?created=1`);
}

export async function updateVehicle(formData: FormData) {
  await requireSession();
  const supabase = getSupabaseAdmin();
  const id = String(formData.get('id') ?? '');
  if (!id) redirect('/admin/vehicles');

  const groupId = String(formData.get('group_id') ?? '');
  const { error } = await supabase
    .from('vehicles')
    .update({
      license_plate: String(formData.get('license_plate') ?? '').trim(),
      name: String(formData.get('name') ?? '').trim(),
      vin: String(formData.get('vin') ?? '').trim(),
      notes: String(formData.get('notes') ?? '').trim(),
      label_headline: (String(formData.get('label_headline') ?? '').trim() || null),
      group_id: groupId || null,
      active: formData.get('active') !== null,
    })
    .eq('id', id);
  if (error) redirect('/admin/vehicles?error=save');

  revalidatePath('/admin/vehicles');
  revalidatePath(`/admin/vehicles/${id}`);
  redirect(`/admin/vehicles/${id}?saved=1`);
}

export async function deleteVehicle(formData: FormData) {
  await requireSession();
  const supabase = getSupabaseAdmin();
  const id = String(formData.get('id') ?? '');
  if (id) await supabase.from('vehicles').delete().eq('id', id);
  revalidatePath('/admin/vehicles');
  redirect('/admin/vehicles?deleted=1');
}

function utf8OrNull(buf: Buffer): string | null {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return null;
  }
}

function pick(row: Record<string, any>, keys: string[]): string {
  for (const k of Object.keys(row)) {
    const norm = k.toString().trim().toLowerCase();
    if (keys.includes(norm)) return String(row[k] ?? '').trim();
  }
  return '';
}

/**
 * Bulk import vehicles from an uploaded Excel/CSV file. Recognised column
 * headers (case-insensitive): Kennzeichen/license_plate, Name/Bezeichnung,
 * Gruppe/group, VIN/FIN, Notiz/notes.
 */
export async function importVehicles(formData: FormData) {
  await requireSession();
  const file = formData.get('file');
  if (!(file instanceof File) || file.size === 0) redirect('/admin/vehicles/import?error=nofile');
  if (isDemo() && file.size > 200_000) redirect('/admin/vehicles/import?error=demo');

  const buf = Buffer.from(await (file as File).arrayBuffer());
  let rows: Record<string, any>[] = [];
  try {
    // Without a byte order mark SheetJS reads CSV as Windows-1252, which garbles
    // umlauts in UTF-8 files.
    const isBinary = buf.subarray(0, 2).equals(Buffer.from('PK')) || buf[0] === 0xd0;
    const text = isBinary ? null : utf8OrNull(buf);
    // raw: keep plates and VINs as typed instead of turning them into numbers or dates.
    const wb = text !== null ? XLSX.read(text, { type: 'string', raw: true }) : XLSX.read(buf, { type: 'buffer' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
  } catch {
    redirect('/admin/vehicles/import?error=parse');
  }

  const supabase = getSupabaseAdmin();

  // Map group names -> ids, creating missing groups in one batch.
  const { data: existingGroups } = await supabase.from('groups').select('id, name');
  const groupMap = new Map<string, string>(
    (existingGroups as { id: string; name: string }[] ?? []).map((g) => [g.name.toLowerCase(), g.id]),
  );

  const wantedGroups = new Map<string, string>(); // key -> original name
  for (const row of rows) {
    const g = pick(row, ['gruppe', 'group', 'abteilung']);
    if (g && !groupMap.has(g.toLowerCase())) wantedGroups.set(g.toLowerCase(), g);
  }
  if (wantedGroups.size) {
    const { data: newGroups } = await supabase
      .from('groups')
      .insert([...wantedGroups.values()].map((name) => ({ name })))
      .select('id, name');
    for (const g of (newGroups as { id: string; name: string }[] ?? [])) {
      groupMap.set(g.name.toLowerCase(), g.id);
    }
  }

  // Generate unique public_ids in memory (one query for existing ids).
  const existingVeh = await fetchAll<{ public_id: string }>((a, b) =>
    supabase.from('vehicles').select('public_id').order('id').range(a, b),
  );
  const usedIds = new Set<string>(existingVeh.map((v) => v.public_id));
  const freshId = (): string => {
    let id = shortId(8);
    while (usedIds.has(id)) id = shortId(8);
    usedIds.add(id);
    return id;
  };

  const toInsert: Record<string, unknown>[] = [];
  let skipped = 0;
  for (const row of rows) {
    const plate = pick(row, ['kennzeichen', 'license_plate', 'kfz-kennzeichen', 'kfz', 'plate']);
    const name = pick(row, ['name', 'bezeichnung', 'fahrzeug', 'modell']);
    if (!plate && !name) {
      skipped++;
      continue;
    }
    const groupName = pick(row, ['gruppe', 'group', 'abteilung']);
    const groupId = groupName ? groupMap.get(groupName.toLowerCase()) ?? null : null;
    toInsert.push({
      public_id: freshId(),
      license_plate: plate,
      name,
      vin: pick(row, ['vin', 'fin', 'fahrgestellnummer']),
      notes: pick(row, ['notiz', 'notes', 'bemerkung', 'kommentar']),
      group_id: groupId,
    });
  }

  let created = 0;
  // Insert in chunks to keep each request small.
  for (let i = 0; i < toInsert.length; i += 200) {
    const chunk = toInsert.slice(i, i + 200);
    const { data, error } = await supabase.from('vehicles').insert(chunk).select('id');
    if (error) skipped += chunk.length;
    else created += (data as unknown[])?.length ?? chunk.length;
  }

  revalidatePath('/admin/vehicles');
  redirect(`/admin/vehicles?imported=${created}&skipped=${skipped}`);
}
