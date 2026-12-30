import { cookies } from 'next/headers';
import * as client from 'openid-client';
import { getOidcConfig, oidcRedirectUri } from '@/lib/oidc';
import { publicOrigin } from '@/lib/origin';

export const dynamic = 'force-dynamic';

export async function GET() {
  const origin = await publicOrigin();
  let ctx;
  try {
    ctx = await getOidcConfig();
  } catch {
    return Response.redirect(`${origin}/admin/login?error=oidc_config`, 302);
  }
  if (!ctx) return Response.redirect(`${origin}/admin/login?error=oidc_disabled`, 302);

  const { config, settings } = ctx;
  const codeVerifier = client.randomPKCECodeVerifier();
  const state = client.randomState();
  const nonce = client.randomNonce();

  const jar = await cookies();
  const opts = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' as const, path: '/', maxAge: 600 };
  jar.set('oidc_verifier', codeVerifier, opts);
  jar.set('oidc_state', state, opts);
  jar.set('oidc_nonce', nonce, opts);

  const url = client.buildAuthorizationUrl(config, {
    redirect_uri: oidcRedirectUri(origin),
    scope: settings.oidc_scopes || 'openid email profile',
    state,
    nonce,
    code_challenge: await client.calculatePKCECodeChallenge(codeVerifier),
    code_challenge_method: 'S256',
  });

  return Response.redirect(url.href, 302);
}
