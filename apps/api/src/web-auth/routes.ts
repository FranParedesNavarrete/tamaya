import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { PROVIDER_IDS, isAllowed, pickEmail, type ProviderId, type WebAuthConfig } from './config.js';
import { authorizeUrl, fetchProfile, ProviderError, type FetchFn } from './providers.js';
import { parseCookies, serializeCookie, signToken, verifyToken, type SessionUser } from './session.js';

export const SESSION_COOKIE = 'tamaya_session';
export const OAUTH_COOKIE = 'tamaya_oauth';
const OAUTH_TTL_SEC = 600;
/** Cabecera obligatoria en POST /auth/logout: fuerza preflight CORS y evita logout cross-site. */
export const CSRF_HEADER = 'x-tamaya-csrf';

interface OAuthState { s: string; p: ProviderId; n: string }

const isProvider = (v: string): v is ProviderId => (PROVIDER_IDS as readonly string[]).includes(v);

/** Solo rutas internas ("/jobs"), nunca URLs absolutas ni "//host". */
export function safeNext(v: unknown): string {
  return typeof v === 'string' && /^\/(?![/\\])/.test(v) && v.length < 512 ? v : '/';
}

export function registerWebAuthRoutes(
  app: FastifyInstance,
  cfg: WebAuthConfig,
  deps: { fetch?: FetchFn; now?: () => number } = {},
): void {
  const f = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const redirectUri = (id: ProviderId) => `${cfg.apiPublicUrl}/auth/${id}/callback`;
  const fail = (reply: FastifyReply, code: string) =>
    reply
      .header('set-cookie', serializeCookie(OAUTH_COOKIE, '', { maxAgeSec: 0, secure: cfg.secureCookies }))
      .redirect(`${cfg.webPublicUrl}/login?error=${code}`);

  const hide = { schema: { hide: true } } as const;

  app.get('/auth/providers', hide, async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    return { google: !!cfg.providers.google, github: !!cfg.providers.github };
  });

  app.get<{ Params: { provider: string }; Querystring: { next?: string } }>('/auth/:provider/login', hide, async (req, reply) => {
    const id = req.params.provider;
    if (!isProvider(id) || !cfg.providers[id]) return reply.code(404).send({ error: 'Proveedor no disponible' });
    const state = randomBytes(24).toString('base64url');
    const payload: OAuthState = { s: state, p: id, n: safeNext(req.query.next) };
    return reply
      .header('set-cookie', serializeCookie(OAUTH_COOKIE, signToken('oauth', payload, cfg.sessionSecret, OAUTH_TTL_SEC, now()), { maxAgeSec: OAUTH_TTL_SEC, secure: cfg.secureCookies }))
      .redirect(authorizeUrl(id, cfg.providers[id]!, redirectUri(id), state));
  });

  app.get<{ Params: { provider: string }; Querystring: { code?: string; state?: string; error?: string } }>(
    '/auth/:provider/callback', hide, async (req, reply) => {
      const id = req.params.provider;
      const pcfg = isProvider(id) ? cfg.providers[id] : null;
      if (!isProvider(id) || !pcfg) return reply.code(404).send({ error: 'Proveedor no disponible' });

      const saved = verifyToken<OAuthState>(parseCookies(req.headers.cookie)[OAUTH_COOKIE], 'oauth', cfg.sessionSecret, now());
      if (req.query.error) return fail(reply, 'denied');
      if (!saved || saved.p !== id || !req.query.state || saved.s !== req.query.state || !req.query.code) {
        return fail(reply, 'state');
      }

      let profile;
      try {
        profile = await fetchProfile(id, pcfg, redirectUri(id), req.query.code, f);
      } catch (err) {
        req.log.error({ err: err instanceof Error ? err.message : String(err), provider: id }, 'login web: fallo con el proveedor');
        return fail(reply, err instanceof ProviderError ? err.code : 'failed');
      }

      if (profile.emails.length === 0) return fail(reply, 'unverified');
      if (!isAllowed(pcfg.access, profile.emails)) {
        req.log.warn({ provider: id, emails: profile.emails }, 'login web: cuenta no autorizada');
        return fail(reply, 'forbidden');
      }

      const user: SessionUser = { email: pickEmail(pcfg.access, profile.emails), name: profile.name, picture: profile.picture, provider: id };
      req.log.info({ provider: id, email: user.email }, 'login web: acceso concedido');
      reply.header('set-cookie', [
        serializeCookie(SESSION_COOKIE, signToken('session', user, cfg.sessionSecret, cfg.sessionTtlSec, now()), { maxAgeSec: cfg.sessionTtlSec, secure: cfg.secureCookies }),
        serializeCookie(OAUTH_COOKIE, '', { maxAgeSec: 0, secure: cfg.secureCookies }),
      ]);
      return reply.redirect(`${cfg.webPublicUrl}${saved.n}`);
    },
  );

  const currentUser = (req: FastifyRequest) =>
    verifyToken<SessionUser>(parseCookies(req.headers.cookie)[SESSION_COOKIE], 'session', cfg.sessionSecret, now());

  app.get('/auth/me', hide, async (req, reply) => {
    reply.header('cache-control', 'no-store');
    const user = currentUser(req);
    if (!user) return reply.code(401).send({ error: 'Sin sesión', code: 'NO_SESSION' });
    return { user };
  });

  app.post('/auth/logout', hide, async (req, reply) => {
    if (req.headers[CSRF_HEADER] !== '1') return reply.code(403).send({ error: 'Falta cabecera CSRF' });
    return reply
      .header('set-cookie', serializeCookie(SESSION_COOKIE, '', { maxAgeSec: 0, secure: cfg.secureCookies }))
      .send({ ok: true });
  });
}
