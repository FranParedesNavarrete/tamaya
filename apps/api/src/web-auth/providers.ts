import type { ProviderConfig, ProviderId } from './config.js';

export type FetchFn = typeof fetch;

export interface Profile {
  /** Emails VERIFICADOS de la cuenta. */
  emails: string[];
  name?: string;
  picture?: string;
}

export class ProviderError extends Error {
  constructor(message: string, readonly code: 'denied' | 'failed') {
    super(message);
    this.name = 'ProviderError';
  }
}

async function json<T>(res: Response, what: string): Promise<T> {
  if (!res.ok) throw new ProviderError(`${what}: HTTP ${res.status}`, 'failed');
  return (await res.json()) as T;
}

export function authorizeUrl(id: ProviderId, cfg: ProviderConfig, redirectUri: string, state: string): string {
  const q = new URLSearchParams({ client_id: cfg.clientId, redirect_uri: redirectUri, state });
  if (id === 'google') {
    q.set('response_type', 'code');
    q.set('scope', 'openid email profile');
    q.set('prompt', 'select_account');
    return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
  }
  q.set('scope', 'read:user user:email');
  return `https://github.com/login/oauth/authorize?${q}`;
}

/** Canjea el `code` y devuelve el perfil (solo emails verificados). */
export async function fetchProfile(
  id: ProviderId,
  cfg: ProviderConfig,
  redirectUri: string,
  code: string,
  f: FetchFn,
): Promise<Profile> {
  return id === 'google' ? googleProfile(cfg, redirectUri, code, f) : githubProfile(cfg, redirectUri, code, f);
}

async function googleProfile(cfg: ProviderConfig, redirectUri: string, code: string, f: FetchFn): Promise<Profile> {
  const tok = await json<{ access_token?: string }>(
    await f('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code, client_id: cfg.clientId, client_secret: cfg.clientSecret,
        redirect_uri: redirectUri, grant_type: 'authorization_code',
      }),
    }),
    'google token',
  );
  if (!tok.access_token) throw new ProviderError('google: sin access_token', 'failed');
  const u = await json<{ email?: string; email_verified?: boolean; name?: string; picture?: string }>(
    await f('https://openidconnect.googleapis.com/v1/userinfo', { headers: { authorization: `Bearer ${tok.access_token}` } }),
    'google userinfo',
  );
  return { emails: u.email && u.email_verified ? [u.email] : [], name: u.name, picture: u.picture };
}

async function githubProfile(cfg: ProviderConfig, redirectUri: string, code: string, f: FetchFn): Promise<Profile> {
  const tok = await json<{ access_token?: string; error?: string }>(
    await f('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: redirectUri }),
    }),
    'github token',
  );
  if (!tok.access_token) throw new ProviderError(`github: ${tok.error ?? 'sin access_token'}`, 'failed');
  const h = {
    authorization: `Bearer ${tok.access_token}`,
    accept: 'application/vnd.github+json',
    'user-agent': 'tamaya-login',
  };
  const user = await json<{ name?: string | null; login?: string; avatar_url?: string }>(await f('https://api.github.com/user', { headers: h }), 'github user');
  const mails = await json<Array<{ email: string; verified: boolean }>>(await f('https://api.github.com/user/emails', { headers: h }), 'github emails');
  return {
    emails: mails.filter((m) => m.verified).map((m) => m.email),
    name: user.name || user.login,
    picture: user.avatar_url,
  };
}
