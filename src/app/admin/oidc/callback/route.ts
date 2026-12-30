import { cookies } from 'next/headers';
import * as client from 'openid-client';
import { emailDomainAllowed, getOidcConfig, oidcRedirectUri } from '@/lib/oidc';
import { publicOrigin } from '@/lib/origin';
import { getSupabaseAdmin } from '@/lib/supabase';
import { createSession } from '@/lib/auth';
import type { AdminUser } from '@/lib/types';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const origin = await publicOrigin();

  let ctx;
  try {
    ctx = await getOidcConfig();
  } catch {
    return Response.redirect(`${origin}/admin/login?error=oidc_config`, 302);
  }
  if (!ctx) return Response.redirect(`${origin}/admin/login?error=oidc_disabled`, 302);
  const { config, settings } = ctx;

  const jar = await cookies();
  const codeVerifier = jar.get('oidc_verifier')?.value;
  const expectedState = jar.get('oidc_state')?.value;
  const expectedNonce = jar.get('oidc_nonce')?.value;
  jar.delete('oidc_nonce');
  jar.delete('oidc_verifier');
  jar.delete('oidc_state');
  if (!codeVerifier || !expectedState || !expectedNonce) {
    return Response.redirect(`${origin}/admin/login?error=oidc_state`, 302);
  }

  // The token request must repeat the public redirect URI, not the internal one.
  const callbackUrl = new URL(oidcRedirectUri(origin));
  callbackUrl.search = new URL(request.url).search;

  let claims: Record<string, unknown>;
  try {
    const tokens = await client.authorizationCodeGrant(config, callbackUrl, {
      pkceCodeVerifier: codeVerifier,
      expectedState,
      expectedNonce,
      idTokenExpected: true,
    });
    claims = { ...tokens.claims() };
    // Many providers deliver e-mail and name only through the userinfo endpoint.
    if (!claims.email && config.serverMetadata().userinfo_endpoint) {
      claims = { ...(await client.fetchUserInfo(config, tokens.access_token, String(claims.sub))), ...claims };
    }
  } catch {
    return Response.redirect(`${origin}/admin/login?error=oidc_exchange`, 302);
  }

  const sub = String(claims.sub ?? '');
  const email = String(claims.email ?? '').trim().toLowerCase();
  // Some providers omit the claim; only an explicit "false" is untrusted.
  const emailTrusted = Boolean(email) && claims.email_verified !== false && claims.email_verified !== 'false';
  const name =
    String(claims.displayName ?? claims.name ?? `${claims.given_name ?? ''} ${claims.family_name ?? ''}`).trim();
  if (!sub) return Response.redirect(`${origin}/admin/login?error=oidc_claims`, 302);

  const supabase = getSupabaseAdmin();

  // Match by oidc_sub first, then by email (to link an existing local account).
  let user: AdminUser | null = null;
  {
    const { data } = await supabase.from('admin_users').select('*').eq('oidc_sub', sub).maybeSingle();
    user = (data as AdminUser) ?? null;
  }
  if (!user && emailTrusted) {
    const { data } = await supabase.from('admin_users').select('*').eq('email', email).maybeSingle();
    user = (data as AdminUser) ?? null;
    // An account already tied to another SSO identity must not be taken over.
    if (user?.oidc_sub) return Response.redirect(`${origin}/admin/login?error=oidc_nouser`, 302);
    if (user) {
      await supabase.from('admin_users').update({ oidc_sub: sub, provider: 'oidc' }).eq('id', user.id);
      user = { ...user, provider: 'oidc' };
    }
  }

  // Optionally auto-provision a new backoffice user.
  if (!user) {
    if (!settings.oidc_auto_create) {
      return Response.redirect(`${origin}/admin/login?error=oidc_nouser`, 302);
    }
    if (!emailTrusted || !emailDomainAllowed(email, settings.oidc_allowed_domains)) {
      return Response.redirect(`${origin}/admin/login?error=oidc_domain`, 302);
    }
    const { data } = await supabase
      .from('admin_users')
      .insert({ email, name, role: 'editor', provider: 'oidc', oidc_sub: sub })
      .select('*')
      .single();
    user = (data as AdminUser) ?? null;
  }

  if (!user || !user.active) {
    return Response.redirect(`${origin}/admin/login?error=oidc_inactive`, 302);
  }

  await supabase.from('admin_users').update({ last_login: new Date().toISOString() }).eq('id', user.id);
  await createSession(user);

  return Response.redirect(`${origin}/admin`, 302);
}
