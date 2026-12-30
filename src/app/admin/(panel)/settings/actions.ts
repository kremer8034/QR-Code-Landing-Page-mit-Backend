'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getSupabaseAdmin, supabasePublicUrl } from '@/lib/supabase';
import { requireSession, requireAdmin } from '@/lib/guard';
import { hashPassword } from '@/lib/auth';
import { checkUpload, hasFile, RASTER } from '@/lib/upload';
import { isDemo } from '@/lib/demo/mode';
import { hexColor, isUuid, sanitizeWebUrl } from '@/lib/validate';

async function saveSettings(patch: Record<string, unknown>, tab: string) {
  const { error } = await getSupabaseAdmin().from('settings').upsert({ id: 1, ...patch });
  if (error) redirect(`/admin/settings?error=save&tab=${tab}`);
  revalidatePath('/admin/settings');
}

export async function updateBranding(formData: FormData) {
  await requireSession();
  const supabase = getSupabaseAdmin();

  const rawBase = String(formData.get('qr_base_url') ?? '').trim();
  const baseUrl = sanitizeWebUrl(rawBase)?.replace(/\/+$/, '') ?? null;
  if (isDemo() && (rawBase || hasFile(formData.get('logo')))) redirect('/admin/settings?error=demo');
  if (rawBase && !baseUrl) redirect('/admin/settings?error=baseurl');

  const patch: Record<string, unknown> = {
    app_name: String(formData.get('app_name') ?? '').trim() || 'Fuhrpark QR',
    primary_color: hexColor(formData.get('primary_color'), '#e2001a'),
    accent_color: hexColor(formData.get('accent_color'), '#222222'),
    qr_base_url: baseUrl,
    label_headline: String(formData.get('label_headline') ?? '').trim(),
    label_subtext: String(formData.get('label_subtext') ?? '').trim(),
    updated_at: new Date().toISOString(),
  };

  const logo = formData.get('logo');
  if (hasFile(logo)) {
    const file = await checkUpload(logo, [...RASTER, 'svg']);
    if (!file) redirect('/admin/settings?error=file');
    const path = `logo-${file.name}`;
    const { error } = await supabase.storage.from('branding').upload(path, file.bytes, { contentType: file.mime });
    if (error) redirect('/admin/settings?error=file');
    patch.logo_url = supabasePublicUrl('branding', path);
  }
  if (formData.get('remove_logo') !== null) patch.logo_url = null;

  await saveSettings(patch, 'branding');
  revalidatePath('/', 'layout');
  redirect('/admin/settings?saved=branding');
}

export async function updateOidc(formData: FormData) {
  await requireAdmin();

  const patch: Record<string, unknown> = {
    oidc_enabled: formData.get('oidc_enabled') !== null,
    oidc_issuer: String(formData.get('oidc_issuer') ?? '').trim() || null,
    oidc_client_id: String(formData.get('oidc_client_id') ?? '').trim() || null,
    oidc_scopes: String(formData.get('oidc_scopes') ?? 'openid email profile').trim() || 'openid email profile',
    oidc_button_label: String(formData.get('oidc_button_label') ?? '').trim() || 'Anmelden mit BRK.id',
    oidc_auto_create: formData.get('oidc_auto_create') !== null,
    oidc_allowed_domains: String(formData.get('oidc_allowed_domains') ?? '').trim() || null,
    updated_at: new Date().toISOString(),
  };

  // The secret is never sent back to the browser. Only overwrite it when a new
  // value is entered; an empty field keeps the stored secret unchanged.
  const secret = String(formData.get('oidc_client_secret') ?? '').trim();
  if (secret) patch.oidc_client_secret = secret;
  if (formData.get('oidc_clear_secret') !== null) patch.oidc_client_secret = null;

  await saveSettings(patch, 'sso');
  redirect('/admin/settings?saved=oidc&tab=sso');
}

export async function updateSmtp(formData: FormData) {
  await requireAdmin();

  const port = parseInt(String(formData.get('smtp_port') ?? '587'), 10);
  const patch: Record<string, unknown> = {
    smtp_host: String(formData.get('smtp_host') ?? '').trim() || null,
    smtp_port: Number.isFinite(port) && port > 0 ? port : 587,
    smtp_secure: formData.get('smtp_secure') !== null,
    smtp_user: String(formData.get('smtp_user') ?? '').trim() || null,
    smtp_from: String(formData.get('smtp_from') ?? '').trim() || null,
    updated_at: new Date().toISOString(),
  };
  // Keep the stored password when the field is left empty.
  const pass = String(formData.get('smtp_password') ?? '');
  if (pass) patch.smtp_password = pass;
  if (formData.get('smtp_clear_password') !== null) patch.smtp_password = null;

  await saveSettings(patch, 'email');
  redirect('/admin/settings?saved=smtp&tab=email');
}

export async function sendTestEmail(formData: FormData) {
  const me = await requireAdmin();
  const to = String(formData.get('to') ?? '').trim() || me.email;
  const { sendMail } = await import('@/lib/mailer');
  const ok = await sendMail({
    to,
    subject: 'Testnachricht – Fuhrpark QR',
    text: 'Dies ist eine Testnachricht. Wenn Sie sie erhalten, ist der E-Mail-Versand korrekt konfiguriert.',
  });
  redirect(`/admin/settings?tab=email&${ok ? 'saved=testmail' : 'error=testmail'}`);
}

export async function createUser(formData: FormData) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const email = String(formData.get('email') ?? '').trim().toLowerCase();
  const password = String(formData.get('password') ?? '');
  if (!email || password.length < 10) redirect('/admin/settings?error=user&tab=users');
  const { hash, salt } = await hashPassword(password);
  const { error } = await supabase.from('admin_users').insert({
    email,
    name: String(formData.get('name') ?? '').trim(),
    role: String(formData.get('role') ?? 'editor') === 'admin' ? 'admin' : 'editor',
    password_hash: hash,
    password_salt: salt,
    provider: 'local',
  });
  if (error) redirect('/admin/settings?error=userexists&tab=users');
  revalidatePath('/admin/settings');
  redirect('/admin/settings?saved=user&tab=users');
}

export async function resetUserPassword(formData: FormData) {
  await requireAdmin();
  const supabase = getSupabaseAdmin();
  const id = String(formData.get('id') ?? '');
  const password = String(formData.get('password') ?? '');
  if (!id || password.length < 10) redirect('/admin/settings?error=user&tab=users');
  const { hash, salt } = await hashPassword(password);
  await supabase.from('admin_users').update({ password_hash: hash, password_salt: salt, reset_token_hash: null, reset_expires: null }).eq('id', id);
  redirect('/admin/settings?saved=user&tab=users');
}

export async function deleteUser(formData: FormData) {
  const me = await requireAdmin();
  const id = String(formData.get('id') ?? '');
  if (id && id !== me.id) {
    await getSupabaseAdmin().from('admin_users').delete().eq('id', id);
  }
  revalidatePath('/admin/settings');
  redirect('/admin/settings?saved=user&tab=users');
}

export async function uploadIcon(formData: FormData) {
  await requireSession();
  if (isDemo()) redirect('/admin/settings?error=demo&tab=icons');
  const supabase = getSupabaseAdmin();
  const file = formData.get('icon_file');
  const checked = await checkUpload(file, [...RASTER, 'svg']);
  if (!checked || !hasFile(file)) redirect('/admin/settings?error=icon&tab=icons');
  const path = `icon-${checked.name}`;
  const { error } = await supabase.storage.from('icons').upload(path, checked.bytes, { contentType: checked.mime });
  if (error) redirect('/admin/settings?error=icon&tab=icons');
  await supabase.from('icons').insert({
    name: String(formData.get('icon_name') ?? '').trim() || file.name,
    storage_path: path,
  });
  revalidatePath('/admin/settings');
  redirect('/admin/settings?saved=icon&tab=icons');
}

export async function deleteIcon(formData: FormData) {
  await requireSession();
  const supabase = getSupabaseAdmin();
  const id = String(formData.get('id') ?? '');
  if (isUuid(id)) {
    const { data } = await supabase.from('icons').delete().eq('id', id).select('storage_path').maybeSingle();
    if (data?.storage_path) await supabase.storage.from('icons').remove([data.storage_path]);
  }
  revalidatePath('/admin/settings');
  redirect('/admin/settings?saved=icon&tab=icons');
}
