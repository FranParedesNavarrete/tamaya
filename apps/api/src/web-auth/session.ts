import { createHmac, timingSafeEqual } from 'node:crypto';
import type { ProviderId } from './config.js';

/**
 * Sesión sin estado: la cookie lleva el payload y su HMAC-SHA256. No hace falta
 * tabla ni Redis; cerrar sesión borra la cookie del navegador.
 * `kind` impide usar la cookie del flujo OAuth como si fuera una sesión.
 */
export interface SessionUser {
  email: string;
  name?: string;
  picture?: string;
  provider: ProviderId;
}

type Kind = 'session' | 'oauth';
interface Envelope<T> { k: Kind; exp: number; d: T }

const b64 = (b: Buffer | string) => Buffer.from(b).toString('base64url');
const mac = (data: string, secret: string) => createHmac('sha256', secret).update(data).digest();

export function signToken<T>(kind: Kind, data: T, secret: string, ttlSec: number, now = Date.now()): string {
  const body = b64(JSON.stringify({ k: kind, exp: Math.floor(now / 1000) + ttlSec, d: data } satisfies Envelope<T>));
  return `${body}.${b64(mac(body, secret))}`;
}

export function verifyToken<T>(token: string | undefined, kind: Kind, secret: string, now = Date.now()): T | null {
  if (!token) return null;
  const dot = token.indexOf('.');
  if (dot < 1) return null;
  const body = token.slice(0, dot);
  let given: Buffer;
  try { given = Buffer.from(token.slice(dot + 1), 'base64url'); } catch { return null; }
  const expected = mac(body, secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const env = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Envelope<T>;
    if (env.k !== kind || typeof env.exp !== 'number' || env.exp * 1000 < now) return null;
    return env.d;
  } catch {
    return null;
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}

export function serializeCookie(
  name: string,
  value: string,
  o: { maxAgeSec: number; secure: boolean; path?: string },
): string {
  return [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${o.path ?? '/'}`,
    `Max-Age=${o.maxAgeSec}`,
    'HttpOnly',
    'SameSite=Lax',
    o.secure ? 'Secure' : '',
  ].filter(Boolean).join('; ');
}
