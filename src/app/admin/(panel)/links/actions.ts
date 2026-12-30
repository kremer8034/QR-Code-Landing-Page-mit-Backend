'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getSupabaseAdmin } from '@/lib/supabase';
import { requireSession } from '@/lib/guard';
import { checkUpload, hasFile, RASTER } from '@/lib/upload';
import { CONTENT_TYPES, defaultIconFor } from '@/lib/content';
import { isDemo } from '@/lib/demo/mode';
import { isUuid, sanitizeWebUrl } from '@/lib/validate';
import type { ContentType } from '@/lib/types';

const FILE_TYPES: ContentType[] = ['pdf', 'image'];

/** Stores the submitted file. Leaves the action with an error message if that fails. */
async function uploadContentFile(entry: FormDataEntryValue | null, type: ContentType): Promise<{ path: string; mime: string } | null> {
  if (isDemo() && hasFile(entry)) redirect('/admin/links?error=demo');
  if (!hasFile(entry)) return null;
  const file = await checkUpload(entry, type === 'pdf' ? ['pdf'] : RASTER);
  if (!file) redirect('/admin/links?error=file');
  const path = `${type}/${file.name}`;
  const { error } = await getSupabaseAdmin().storage.from('content').upload(path, file.bytes, { contentType: file.mime });
  if (error) {
    console.error('content upload failed:', error.message);
    redirect('/admin/links?error=upload');
  }
  return { path, mime: file.mime };
}

function contentType(formData: FormData): ContentType {
  const type = String(formData.get('type') ?? 'link');
  return CONTENT_TYPES.some((t) => t.type === type) ? (type as ContentType) : 'link';
}

/**
 * Build the type-specific payload columns from the submitted form.
 * Returns null when a link URL is present but invalid/unsafe.
 */
function payloadForType(type: ContentType, formData: FormData):
  | { url: string | null; value: string | null; body: string | null }
  | { invalid: 'url' } {
  let url: string | null = null;
  if (type === 'link') {
    url = sanitizeWebUrl(String(formData.get('url') ?? ''));
    if (!url) return { invalid: 'url' }; // empty or dangerous scheme (e.g. javascript:)
  }
  return {
    url,
    value: ['phone', 'email', 'address'].includes(type) ? String(formData.get('value') ?? '').trim() : null,
    body: type === 'text' ? String(formData.get('body') ?? '').trim() : null,
  };
}

export async function createLink(formData: FormData) {
  await requireSession();
  const supabase = getSupabaseAdmin();
  const type = contentType(formData);

  // Append new elements at the end of the current order.
  const { data: maxRow } = await supabase
    .from('links')
    .select('sort_order')
    .order('sort_order', { ascending: false })
    .limit(1)
    .maybeSingle();
  const nextOrder = ((maxRow as { sort_order: number } | null)?.sort_order ?? 0) + 1;

  const payload = payloadForType(type, formData);
  if ('invalid' in payload) redirect('/admin/links?error=url');

  const row: Record<string, unknown> = {
    type,
    label: String(formData.get('label') ?? '').trim(),
    description: String(formData.get('description') ?? '').trim(),
    icon: String(formData.get('icon') ?? defaultIconFor(type)),
    storage_path: null,
    mime: null,
    sort_order: nextOrder,
    ...payload,
  };

  if (FILE_TYPES.includes(type)) {
    const uploaded = await uploadContentFile(formData.get('file'), type);
    if (!uploaded) redirect('/admin/links?error=file');
    row.storage_path = uploaded.path;
    row.mime = uploaded.mime;
  }

  const { data, error } = await supabase.from('links').insert(row).select('id').single();
  if (error || !data) redirect('/admin/links?error=create');

  await applyScopes(data.id, formData);
  revalidatePath('/admin/links');
  redirect('/admin/links?saved=1');
}

export async function updateLink(formData: FormData) {
  await requireSession();
  const supabase = getSupabaseAdmin();
  const id = String(formData.get('id') ?? '');
  if (!isUuid(id)) redirect('/admin/links');
  const type = contentType(formData);

  const payload = payloadForType(type, formData);
  if ('invalid' in payload) redirect('/admin/links?error=url');

  const patch: Record<string, unknown> = {
    type,
    label: String(formData.get('label') ?? '').trim(),
    description: String(formData.get('description') ?? '').trim(),
    icon: String(formData.get('icon') ?? defaultIconFor(type)),
    updated_at: new Date().toISOString(),
    ...payload,
  };

  const { data: old } = await supabase.from('links').select('type, storage_path').eq('id', id).maybeSingle();
  const oldPath = (old as { storage_path: string | null } | null)?.storage_path ?? null;

  if (FILE_TYPES.includes(type)) {
    const uploaded = await uploadContentFile(formData.get('file'), type);
    if (uploaded) {
      patch.storage_path = uploaded.path;
      patch.mime = uploaded.mime;
    } else if (!oldPath || old?.type !== type) {
      redirect('/admin/links?error=file'); // e.g. switched from PDF to image without a new file
    }
  } else {
    patch.storage_path = null;
    patch.mime = null;
  }

  const { error } = await supabase.from('links').update(patch).eq('id', id);
  if (error) redirect('/admin/links?error=create');

  // Remove the replaced file only once the entry no longer points to it.
  if (oldPath && 'storage_path' in patch) await supabase.storage.from('content').remove([oldPath]);

  await applyScopes(id, formData);
  revalidatePath('/admin/links');
  redirect('/admin/links?saved=1');
}

/**
 * Apply global + group + vehicle placements from the link form. The form sends
 * `scope_global` (checkbox), `group_ids` (multi-select) and `vehicle_ids`
 * (searchable multi-select). For each scope it fully replaces this link's
 * placements with the submitted selection.
 */
async function applyScopes(linkId: string, formData: FormData) {
  const supabase = getSupabaseAdmin();
  const wantGlobal = formData.get('scope_global') !== null;
  const groupIds = formData.getAll('group_ids').map(String).filter(Boolean);
  const vehicleIds = formData.getAll('vehicle_ids').map(String).filter(Boolean);

  // Replace all placements for this link with the submitted selection.
  await supabase.from('link_placements').delete().eq('link_id', linkId);

  const rows: Record<string, unknown>[] = [];
  if (wantGlobal) rows.push({ link_id: linkId, scope: 'global', position: 0, enabled: true });
  for (const gid of groupIds) {
    rows.push({ link_id: linkId, scope: 'group', group_id: gid, position: 0, enabled: true });
  }
  for (const vid of vehicleIds) {
    rows.push({ link_id: linkId, scope: 'vehicle', vehicle_id: vid, position: 0, enabled: true });
  }
  if (rows.length) await supabase.from('link_placements').insert(rows);
}

export async function deleteLink(formData: FormData) {
  await requireSession();
  const supabase = getSupabaseAdmin();
  const id = String(formData.get('id') ?? '');
  if (id) {
    const { data } = await supabase.from('links').select('storage_path').eq('id', id).maybeSingle();
    const path = (data as { storage_path: string | null } | null)?.storage_path;
    if (path) await supabase.storage.from('content').remove([path]);
    await supabase.from('links').delete().eq('id', id);
  }
  revalidatePath('/admin/links');
  redirect('/admin/links?deleted=1');
}

/** Move a content element up or down in the global display order. */
export async function moveLink(formData: FormData) {
  await requireSession();
  const supabase = getSupabaseAdmin();
  const id = String(formData.get('id') ?? '');
  const dir = String(formData.get('dir') ?? '');
  if (!id || (dir !== 'up' && dir !== 'down')) redirect('/admin/links');

  const { data } = await supabase.from('links').select('id, sort_order').order('sort_order').order('created_at');
  const list = (data as { id: string; sort_order: number }[]) ?? [];
  const idx = list.findIndex((l) => l.id === id);
  if (idx === -1) redirect('/admin/links');

  const swapIdx = dir === 'up' ? idx - 1 : idx + 1;
  if (swapIdx < 0 || swapIdx >= list.length) redirect('/admin/links'); // already at the edge

  [list[idx], list[swapIdx]] = [list[swapIdx], list[idx]];
  // Renumber, so entries that share a value also end up in a definite order.
  await Promise.all(
    list.flatMap((l, i) =>
      l.sort_order === i + 1 ? [] : [supabase.from('links').update({ sort_order: i + 1 }).eq('id', l.id)],
    ),
  );

  revalidatePath('/admin/links');
  redirect('/admin/links');
}

/** Set the vehicle-scoped link placements for a single vehicle. */
export async function setVehiclePlacements(formData: FormData) {
  await requireSession();
  const supabase = getSupabaseAdmin();
  const vehicleId = String(formData.get('vehicle_id') ?? '');
  if (!vehicleId) redirect('/admin/vehicles');
  const linkIds = formData.getAll('link_ids').map(String).filter(Boolean);

  await supabase.from('link_placements').delete().eq('vehicle_id', vehicleId).eq('scope', 'vehicle');
  if (linkIds.length) {
    await supabase.from('link_placements').insert(
      linkIds.map((lid, i) => ({ link_id: lid, scope: 'vehicle', vehicle_id: vehicleId, position: i, enabled: true })),
    );
  }
  revalidatePath(`/admin/vehicles/${vehicleId}`);
  redirect(`/admin/vehicles/${vehicleId}?links=1`);
}
