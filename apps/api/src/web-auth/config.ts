/**
 * Configuración del login de la INTERFAZ WEB (Google / GitHub). Es independiente
 * de la autenticación Bearer de la API (auth-config.ts), que no cambia.
 *
 * Reglas de acceso por proveedor (ACCESS_GOOGLE / ACCESS_GITHUB):
 *   - sin definir o vacía → ese proveedor está DESACTIVADO (nadie entra por él).
 *   - `*`                 → cualquier cuenta de ese proveedor con email verificado.
 *   - `a@x.com,b@y.com`   → solo esos emails (se admiten corchetes opcionales).
 *
 * Que "sin definir" signifique "desactivado" y no "abierto" es deliberado: un
 * .env mal copiado nunca deja la aplicación abierta a cualquiera.
 */

export type ProviderId = 'google' | 'github';
export const PROVIDER_IDS: readonly ProviderId[] = ['google', 'github'];

export type AccessRule =
  | { mode: 'off' }
  | { mode: 'all' }
  | { mode: 'list'; emails: ReadonlySet<string> };

export interface ProviderConfig {
  id: ProviderId;
  clientId: string;
  clientSecret: string;
  access: Exclude<AccessRule, { mode: 'off' }>;
}

export interface WebAuthConfig {
  providers: Record<ProviderId, ProviderConfig | null>;
  /** Secreto con el que se firman las cookies de sesión. */
  sessionSecret: string;
  /** Se generó al arrancar (solo dev): las sesiones se pierden al reiniciar. */
  ephemeralSecret: boolean;
  /** Origen público de las rutas /auth/* (por defecto, el de la web), sin slash final. */
  apiPublicUrl: string;
  /** URL pública de la web, sin slash final. Destino tras el login. */
  webPublicUrl: string;
  secureCookies: boolean;
  /** Duración de la sesión en segundos. */
  sessionTtlSec: number;
}

export class WebAuthConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebAuthConfigError';
  }
}

type Env = Record<string, string | undefined>;

export const MIN_SECRET_LENGTH = 32;
const DEFAULT_SESSION_TTL_SEC = 7 * 24 * 3600;

const EMAIL_RE = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;

/** Interpreta el valor de ACCESS_GOOGLE / ACCESS_GITHUB. */
export function parseAccessRule(raw: string | undefined, varName = 'ACCESS'): AccessRule {
  let v = (raw ?? '').trim();
  if (!v) return { mode: 'off' };
  if (v.startsWith('[') && v.endsWith(']')) v = v.slice(1, -1).trim();
  v = v.replace(/^["']|["']$/g, '').trim();
  if (!v) return { mode: 'off' };
  if (v === '*') return { mode: 'all' };

  const emails = v
    .split(',')
    .map((e) => e.trim().replace(/^["']|["']$/g, '').toLowerCase())
    .filter(Boolean);
  const invalid = emails.filter((e) => !EMAIL_RE.test(e));
  if (invalid.length > 0) {
    throw new WebAuthConfigError(
      `${varName} contiene valores que no son emails: ${invalid.join(', ')}. Usa "*" o una lista separada por comas.`,
    );
  }
  if (emails.length === 0) return { mode: 'off' };
  return { mode: 'list', emails: new Set(emails) };
}

/** ¿Alguno de los emails VERIFICADOS de la cuenta está autorizado? */
export function isAllowed(rule: AccessRule, verifiedEmails: readonly string[]): boolean {
  if (rule.mode === 'off' || verifiedEmails.length === 0) return false;
  if (rule.mode === 'all') return true;
  return verifiedEmails.some((e) => rule.emails.has(e.trim().toLowerCase()));
}

/** Email con el que se identifica la sesión: el autorizado si hay lista, si no el primero. */
export function pickEmail(rule: AccessRule, verifiedEmails: readonly string[]): string {
  if (rule.mode === 'list') {
    const hit = verifiedEmails.find((e) => rule.emails.has(e.trim().toLowerCase()));
    if (hit) return hit.trim().toLowerCase();
  }
  return (verifiedEmails[0] ?? '').trim().toLowerCase();
}

const stripSlash = (u: string) => u.trim().replace(/\/+$/, '');

export function resolveWebAuthConfig(env: Env, opts: { production: boolean; randomSecret?: () => string }): WebAuthConfig {
  const providers: Record<ProviderId, ProviderConfig | null> = { google: null, github: null };
  const specs: Array<{ id: ProviderId; accessVar: string; idVar: string; secretVar: string }> = [
    { id: 'google', accessVar: 'ACCESS_GOOGLE', idVar: 'GOOGLE_CLIENT_ID', secretVar: 'GOOGLE_CLIENT_SECRET' },
    { id: 'github', accessVar: 'ACCESS_GITHUB', idVar: 'GITHUB_CLIENT_ID', secretVar: 'GITHUB_CLIENT_SECRET' },
  ];

  for (const s of specs) {
    const access = parseAccessRule(env[s.accessVar], s.accessVar);
    if (access.mode === 'off') continue;
    const clientId = env[s.idVar]?.trim();
    const clientSecret = env[s.secretVar]?.trim();
    if (!clientId || !clientSecret) {
      throw new WebAuthConfigError(
        `${s.accessVar} está definido pero faltan ${s.idVar} y/o ${s.secretVar}. Créalos en la consola del proveedor (ver README) o deja ${s.accessVar} vacío para desactivarlo.`,
      );
    }
    providers[s.id] = { id: s.id, clientId, clientSecret, access };
  }

  const anyEnabled = PROVIDER_IDS.some((p) => providers[p]);
  let sessionSecret = env.TAMAYA_SESSION_SECRET?.trim() ?? '';
  let ephemeralSecret = false;
  if (sessionSecret && sessionSecret.length < MIN_SECRET_LENGTH) {
    throw new WebAuthConfigError(
      `TAMAYA_SESSION_SECRET es demasiado corto (mínimo ${MIN_SECRET_LENGTH} caracteres). Genera uno con \`openssl rand -hex 32\`.`,
    );
  }
  if (!sessionSecret) {
    if (anyEnabled && opts.production) {
      throw new WebAuthConfigError(
        'Falta TAMAYA_SESSION_SECRET: en producción es obligatorio para firmar las sesiones del login. Genera uno con `openssl rand -hex 32`.',
      );
    }
    sessionSecret = (opts.randomSecret ?? (() => '')) ();
    ephemeralSecret = true;
  }

  // Las rutas /auth/* se sirven por el MISMO origen que la web (el proxy/nginx de
  // la web las reenvía a la API, que puede ser interna). Por eso el callback de
  // OAuth es `${WEB_PUBLIC_URL}/auth/<proveedor>/callback`. API_PUBLIC_URL solo
  // hace falta si se quiere exponer la API en otro origen.
  const webPublicUrl = stripSlash(env.WEB_PUBLIC_URL || 'http://localhost:5173');
  const apiPublicUrl = stripSlash(env.API_PUBLIC_URL || webPublicUrl);
  const ttlH = Number(env.TAMAYA_SESSION_TTL_HOURS);
  const sessionTtlSec = Number.isFinite(ttlH) && ttlH > 0 ? Math.round(ttlH * 3600) : DEFAULT_SESSION_TTL_SEC;

  return {
    providers,
    sessionSecret,
    ephemeralSecret,
    apiPublicUrl,
    webPublicUrl,
    secureCookies: apiPublicUrl.startsWith('https://'),
    sessionTtlSec,
  };
}
