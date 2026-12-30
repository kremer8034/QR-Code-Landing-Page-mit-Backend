import * as client from 'openid-client';
import { getSettings } from './settings';
import type { Settings } from './types';

export function oidcRedirectUri(origin: string): string {
  return `${origin.replace(/\/+$/, '')}/admin/oidc/callback`;
}

export async function getOidcConfig(): Promise<{ config: client.Configuration; settings: Settings } | null> {
  const settings = await getSettings();
  if (!settings.oidc_enabled || !settings.oidc_issuer || !settings.oidc_client_id) return null;

  const secret = settings.oidc_client_secret;
  const config = await client.discovery(
    new URL(settings.oidc_issuer),
    settings.oidc_client_id,
    undefined,
    secret ? client.ClientSecretBasic(secret) : client.None(),
  );
  return { config, settings };
}

/** Is the address in one of the comma-separated domains? An empty list allows none. */
export function emailDomainAllowed(email: string, domains: string | null): boolean {
  const domain = email.split('@')[1] ?? '';
  return (domains ?? '')
    .split(',')
    .map((d) => d.trim().toLowerCase().replace(/^@/, ''))
    .filter(Boolean)
    .includes(domain);
}
