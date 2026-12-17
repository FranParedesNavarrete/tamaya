import { BASE } from './client';

/** Cabecera que exige la API en POST /auth/logout (evita logout cross-site). */
const CSRF = { 'X-Tamaya-CSRF': '1' };

export type ProviderId = 'google' | 'github';
export type Providers = Record<ProviderId, boolean>;

export interface WebUser {
  email: string;
  name?: string;
  picture?: string;
  provider: ProviderId;
}

/** Sesión actual del usuario. `null` si no ha iniciado sesión; lanza si la API no responde. */
export async function fetchSession(): Promise<WebUser | null> {
  const r = await fetch(`${BASE}/auth/me`, { credentials: 'include', cache: 'no-store' });
  if (r.status === 401) return null;
  if (!r.ok) throw new Error(`auth/me: ${r.status}`);
  return ((await r.json()) as { user: WebUser }).user;
}

export async function fetchProviders(): Promise<Providers> {
  const r = await fetch(`${BASE}/auth/providers`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`auth/providers: ${r.status}`);
  return (await r.json()) as Providers;
}

export async function logoutRequest(): Promise<void> {
  await fetch(`${BASE}/auth/logout`, { method: 'POST', credentials: 'include', headers: CSRF });
}

/** Navegación completa (no fetch): el proveedor redirige de vuelta a la web. */
export function loginUrl(provider: ProviderId, next: string): string {
  return `${BASE}/auth/${provider}/login?next=${encodeURIComponent(next)}`;
}
