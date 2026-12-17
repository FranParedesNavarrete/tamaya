/**
 * Tests del login web (Google/GitHub): reglas de acceso, sesión firmada y flujo
 * OAuth completo contra un fetch simulado. `npm test -w apps/api`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import {
  WebAuthConfigError, isAllowed, parseAccessRule, resolveWebAuthConfig, type WebAuthConfig,
} from './web-auth/config.js';
import { parseCookies, signToken, verifyToken } from './web-auth/session.js';
import { CSRF_HEADER, OAUTH_COOKIE, SESSION_COOKIE, registerWebAuthRoutes, safeNext } from './web-auth/routes.js';
import { registerAuth, type StoredTokenStore } from './auth.js';
import { resolveAuthConfig } from './auth-config.js';

const SECRET = 's'.repeat(40);
const rnd = () => 'r'.repeat(64);

// ---------- reglas de acceso ----------

test('ACCESS vacío o sin definir → proveedor desactivado (nunca abierto)', () => {
  assert.equal(parseAccessRule(undefined).mode, 'off');
  assert.equal(parseAccessRule('').mode, 'off');
  assert.equal(parseAccessRule('   ').mode, 'off');
  assert.equal(parseAccessRule('[]').mode, 'off');
});

test('ACCESS=* → cualquiera; lista → solo esos emails (corchetes y mayúsculas tolerados)', () => {
  assert.equal(parseAccessRule('*').mode, 'all');
  const r = parseAccessRule('[Ana@X.com, luis@y.es]');
  assert.equal(r.mode, 'list');
  assert.ok(isAllowed(r, ['ana@x.com']));
  assert.ok(isAllowed(r, ['otro@z.com', 'LUIS@y.es']));
  assert.ok(!isAllowed(r, ['intruso@x.com']));
});

test('sin email verificado no entra nadie, ni con *', () => {
  assert.ok(!isAllowed(parseAccessRule('*'), []));
  assert.ok(!isAllowed({ mode: 'off' }, ['a@b.com']));
});

test('un valor que no es email en ACCESS_* → error claro', () => {
  assert.throws(() => parseAccessRule('ana, luis@y.es', 'ACCESS_GOOGLE'), /ACCESS_GOOGLE.*ana/);
});

test('proveedor activado sin credenciales → error; sin ACCESS no hacen falta', () => {
  assert.throws(() => resolveWebAuthConfig({ ACCESS_GITHUB: '*' }, { production: false, randomSecret: rnd }), WebAuthConfigError);
  const c = resolveWebAuthConfig({}, { production: true, randomSecret: rnd });
  assert.equal(c.providers.google, null);
  assert.equal(c.providers.github, null);
});

test('producción con proveedor exige TAMAYA_SESSION_SECRET (>= 32)', () => {
  const env = { ACCESS_GOOGLE: '*', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'sec' };
  assert.throws(() => resolveWebAuthConfig(env, { production: true, randomSecret: rnd }), /TAMAYA_SESSION_SECRET/);
  assert.throws(() => resolveWebAuthConfig({ ...env, TAMAYA_SESSION_SECRET: 'corto' }, { production: true }), /demasiado corto/);
  const dev = resolveWebAuthConfig(env, { production: false, randomSecret: rnd });
  assert.equal(dev.ephemeralSecret, true);
});

test('el callback de OAuth cuelga del origen de la web (sin puerto de la API)', () => {
  const env = { ACCESS_GOOGLE: '*', GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'sec', TAMAYA_SESSION_SECRET: SECRET };
  const prod = resolveWebAuthConfig({ ...env, WEB_PUBLIC_URL: 'https://tamaya.k1t.eu/' }, { production: true });
  assert.equal(prod.apiPublicUrl, 'https://tamaya.k1t.eu');   // /auth/<proveedor>/callback se registra sobre este origen
  assert.equal(prod.secureCookies, true);
  const over = resolveWebAuthConfig({ ...env, WEB_PUBLIC_URL: 'https://a.test', API_PUBLIC_URL: 'https://api.test' }, { production: true });
  assert.equal(over.apiPublicUrl, 'https://api.test');
});

// ---------- sesión firmada ----------

test('token: firma válida, manipulado, caducado y de otro tipo', () => {
  const t = signToken('session', { email: 'a@b.com' }, SECRET, 60, 1_000_000);
  assert.deepEqual(verifyToken(t, 'session', SECRET, 1_000_000), { email: 'a@b.com' });
  assert.equal(verifyToken(t, 'oauth', SECRET, 1_000_000), null);              // otro tipo
  assert.equal(verifyToken(t, 'session', 'x'.repeat(40), 1_000_000), null);    // otro secreto
  assert.equal(verifyToken(t, 'session', SECRET, 1_000_000 + 61_000), null);   // caducado
  const [body, sig] = t.split('.');
  const forged = Buffer.from(JSON.stringify({ k: 'session', exp: 9e9, d: { email: 'root@b.com' } })).toString('base64url');
  assert.equal(verifyToken(`${forged}.${sig}`, 'session', SECRET, 1_000_000), null);
  assert.equal(verifyToken(`${body}.`, 'session', SECRET, 1_000_000), null);
});

test('safeNext solo admite rutas internas', () => {
  assert.equal(safeNext('/jobs?x=1'), '/jobs?x=1');
  for (const bad of ['//evil.com', 'https://evil.com', '/\\evil.com', undefined, 'jobs']) assert.equal(safeNext(bad), '/');
});

// ---------- flujo OAuth con fetch simulado ----------

function cfg(access: { google?: string; github?: string }): WebAuthConfig {
  return resolveWebAuthConfig({
    ACCESS_GOOGLE: access.google, ACCESS_GITHUB: access.github,
    GOOGLE_CLIENT_ID: 'gid', GOOGLE_CLIENT_SECRET: 'gsec', GITHUB_CLIENT_ID: 'hid', GITHUB_CLIENT_SECRET: 'hsec',
    TAMAYA_SESSION_SECRET: SECRET, API_PUBLIC_URL: 'http://api.test:3001', WEB_PUBLIC_URL: 'http://web.test:5173',
  }, { production: false });
}

/** Simula Google y GitHub; `emails` son los verificados de la cuenta. */
function fakeFetch(emails: string[], googleVerified = true): typeof fetch {
  return (async (url: string | URL | Request) => {
    const u = String(url);
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.includes('googleapis.com/token') || u.includes('github.com/login/oauth/access_token')) return ok({ access_token: 'tok' });
    if (u.includes('openidconnect')) return ok({ email: emails[0], email_verified: googleVerified, name: 'Ana', picture: 'http://p' });
    if (u.endsWith('/user')) return ok({ login: 'ana', name: 'Ana', avatar_url: 'http://a' });
    if (u.endsWith('/user/emails')) return ok(emails.map((email) => ({ email, verified: true })));
    return new Response('nope', { status: 404 });
  }) as typeof fetch;
}

async function build(c: WebAuthConfig, f: typeof fetch) {
  const app = Fastify();
  registerWebAuthRoutes(app, c, { fetch: f });
  await app.ready();
  return app;
}

const cookieOf = (res: { headers: Record<string, unknown> }, name: string) =>
  [res.headers['set-cookie']].flat().filter(Boolean).map(String).find((c) => c.startsWith(`${name}=`));

async function login(app: Awaited<ReturnType<typeof build>>, provider: string, next = '/jobs') {
  const start = await app.inject({ url: `/auth/${provider}/login?next=${encodeURIComponent(next)}` });
  assert.equal(start.statusCode, 302);
  const state = new URL(start.headers.location as string).searchParams.get('state')!;
  const oauth = cookieOf(start, OAUTH_COOKIE)!.split(';')[0];
  return { state, oauth, location: start.headers.location as string };
}

test('providers: solo informa de los activados', async () => {
  const app = await build(cfg({ google: '*' }), fakeFetch([]));
  assert.deepEqual((await app.inject('/auth/providers')).json(), { google: true, github: false });
  assert.equal((await app.inject('/auth/github/login')).statusCode, 404);
});

test('google con lista: el email autorizado entra, redirige a la web y crea sesión', async () => {
  const app = await build(cfg({ google: 'ana@x.com' }), fakeFetch(['ana@x.com']));
  const { state, oauth, location } = await login(app, 'google');
  assert.match(location, /accounts\.google\.com/);
  assert.match(location, /redirect_uri=http%3A%2F%2Fapi\.test%3A3001%2Fauth%2Fgoogle%2Fcallback/);
  const cb = await app.inject({ url: `/auth/google/callback?code=c&state=${state}`, headers: { cookie: oauth } });
  assert.equal(cb.statusCode, 302);
  assert.equal(cb.headers.location, 'http://web.test:5173/jobs');
  const session = cookieOf(cb, SESSION_COOKIE)!;
  assert.match(session, /HttpOnly/);
  assert.match(session, /SameSite=Lax/);
  const me = await app.inject({ url: '/auth/me', headers: { cookie: session.split(';')[0] } });
  assert.equal(me.statusCode, 200);
  assert.equal(me.json().user.email, 'ana@x.com');
});

test('google con lista: un email no autorizado recibe forbidden y no hay sesión', async () => {
  const app = await build(cfg({ google: 'ana@x.com' }), fakeFetch(['intruso@x.com']));
  const { state, oauth } = await login(app, 'google');
  const cb = await app.inject({ url: `/auth/google/callback?code=c&state=${state}`, headers: { cookie: oauth } });
  assert.equal(cb.headers.location, 'http://web.test:5173/login?error=forbidden');
  assert.equal(cookieOf(cb, SESSION_COOKIE), undefined);
});

test('google con * deja entrar a cualquiera, pero no a un email sin verificar', async () => {
  const ok = await build(cfg({ google: '*' }), fakeFetch(['cualquiera@z.com']));
  let l = await login(ok, 'google');
  let cb = await ok.inject({ url: `/auth/google/callback?code=c&state=${l.state}`, headers: { cookie: l.oauth } });
  assert.ok(cookieOf(cb, SESSION_COOKIE));
  const noVer = await build(cfg({ google: '*' }), fakeFetch(['cualquiera@z.com'], false));
  l = await login(noVer, 'google');
  cb = await noVer.inject({ url: `/auth/google/callback?code=c&state=${l.state}`, headers: { cookie: l.oauth } });
  assert.equal(cb.headers.location, 'http://web.test:5173/login?error=unverified');
});

test('github: acepta si CUALQUIER email verificado de la cuenta está en la lista', async () => {
  const app = await build(cfg({ github: 'ana@x.com' }), fakeFetch(['personal@z.com', 'ana@x.com']));
  const { state, oauth, location } = await login(app, 'github');
  assert.match(location, /github\.com\/login\/oauth\/authorize/);
  const cb = await app.inject({ url: `/auth/github/callback?code=c&state=${state}`, headers: { cookie: oauth } });
  assert.ok(cookieOf(cb, SESSION_COOKIE));
  const me = await app.inject({ url: '/auth/me', headers: { cookie: cookieOf(cb, SESSION_COOKIE)!.split(';')[0] } });
  assert.equal(me.json().user.email, 'ana@x.com');
});

test('state incorrecto, sin cookie, cruzado entre proveedores o con error del proveedor → rechazado', async () => {
  const app = await build(cfg({ google: '*', github: '*' }), fakeFetch(['a@b.com']));
  const { state, oauth } = await login(app, 'google');
  const bad = await app.inject({ url: '/auth/google/callback?code=c&state=otro', headers: { cookie: oauth } });
  assert.equal(bad.headers.location, 'http://web.test:5173/login?error=state');
  const noCookie = await app.inject({ url: `/auth/google/callback?code=c&state=${state}` });
  assert.equal(noCookie.headers.location, 'http://web.test:5173/login?error=state');
  const cross = await app.inject({ url: `/auth/github/callback?code=c&state=${state}`, headers: { cookie: oauth } });
  assert.equal(cross.headers.location, 'http://web.test:5173/login?error=state');
  const denied = await app.inject({ url: '/auth/google/callback?error=access_denied' });
  assert.equal(denied.headers.location, 'http://web.test:5173/login?error=denied');
  for (const r of [bad, noCookie, cross, denied]) assert.equal(cookieOf(r, SESSION_COOKIE), undefined);
});

test('la cookie del flujo OAuth no sirve como sesión; sin sesión /auth/me → 401', async () => {
  const app = await build(cfg({ google: '*' }), fakeFetch([]));
  const { oauth } = await login(app, 'google');
  assert.equal((await app.inject({ url: '/auth/me', headers: { cookie: oauth.replace(OAUTH_COOKIE, SESSION_COOKIE) } })).statusCode, 401);
  assert.equal((await app.inject('/auth/me')).statusCode, 401);
});

test('logout exige la cabecera CSRF y borra la cookie', async () => {
  const app = await build(cfg({ google: '*' }), fakeFetch([]));
  assert.equal((await app.inject({ method: 'POST', url: '/auth/logout' })).statusCode, 403);
  const ok = await app.inject({ method: 'POST', url: '/auth/logout', headers: { [CSRF_HEADER]: '1' } });
  assert.equal(ok.statusCode, 200);
  assert.match(cookieOf(ok, SESSION_COOKIE)!, /Max-Age=0/);
});

test('cookie parser tolera valores con = y espacios', () => {
  assert.deepEqual(parseCookies('a=1; b=x=y ; c=%20z'), { a: '1', b: 'x=y', c: ' z' });
});

// ---------- el Bearer de la API no cambia ----------

test('/auth/* queda fuera del Bearer; el resto de la API sigue exigiéndolo', async () => {
  const app = Fastify();
  const noStore: StoredTokenStore = { isConfigured: async () => false, verify: async () => false };
  registerAuth(app, resolveAuthConfig({ NODE_ENV: 'production', TAMAYA_API_TOKEN: 'a'.repeat(40) }), noStore);
  registerWebAuthRoutes(app, cfg({ google: '*' }), { fetch: fakeFetch([]) });
  app.get('/jobs', async () => []);
  await app.ready();
  assert.equal((await app.inject('/auth/providers')).statusCode, 200);
  assert.equal((await app.inject('/auth/me')).statusCode, 401);            // 401 de "sin sesión", no de token
  assert.equal((await app.inject('/auth/me')).json().code, 'NO_SESSION');
  assert.equal((await app.inject('/jobs')).statusCode, 401);
  assert.equal((await app.inject('/jobs')).json().code, 'API_TOKEN_MISSING');
  assert.equal((await app.inject({ url: '/jobs', headers: { authorization: `Bearer ${'a'.repeat(40)}` } })).statusCode, 200);
});
