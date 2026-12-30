'use server';

import { redirect } from 'next/navigation';
import { authenticate, countAdminUsers, createSession, destroySession, hashPassword } from '@/lib/auth';
import { allow, clientIp, resetLimit } from '@/lib/ratelimit';
import { getSupabaseAdmin } from '@/lib/supabase';

export async function loginAction(formData: FormData) {
  const email = String(formData.get('email') ?? '');
  const password = String(formData.get('password') ?? '');

  const window = 15 * 60 * 1000;
  const ipKey = `login:ip:${await clientIp()}`;
  const mailKey = `login:mail:${email.trim().toLowerCase().slice(0, 200)}`;
  if (!allow(ipKey, 20, window) || !allow(mailKey, 10, window)) redirect('/admin/login?error=limit');

  const user = await authenticate(email, password);
  if (!user) {
    redirect('/admin/login?error=invalid');
  }
  resetLimit(ipKey);
  resetLimit(mailKey);
  await createSession(user);
  redirect('/admin');
}

export async function setupAction(formData: FormData) {
  // On a database error assume accounts exist: setup must stay closed.
  const existing = await countAdminUsers().catch(() => 1);
  if (existing > 0) {
    redirect('/admin/login');
  }

  const name = String(formData.get('name') ?? '').trim();
  const email = String(formData.get('email') ?? '').trim().toLowerCase();
  const password = String(formData.get('password') ?? '');

  if (!email || password.length < 10) {
    redirect('/admin/setup?error=weak');
  }

  const { hash, salt } = await hashPassword(password);
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('admin_users')
    .insert({ name, email, role: 'admin', password_hash: hash, password_salt: salt, provider: 'local' })
    .select('id, password_hash')
    .single();

  if (error || !data) {
    redirect('/admin/setup?error=failed');
  }

  await createSession(data);
  redirect('/admin');
}

export async function logoutAction() {
  await destroySession();
  redirect('/admin/login');
}
