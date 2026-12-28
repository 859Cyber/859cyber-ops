// Who is asking? Cloudflare Access signs every request it lets through with a JWT in the
// Cf-Access-Jwt-Assertion header. We verify that token ourselves on every request, so a
// misconfigured Access setting, or a request that reaches the Worker some other way,
// gets nothing.

import type { Env, Member } from './types';

interface Jwk extends JsonWebKey { kid: string }
let keyCache: { keys: Map<string, CryptoKey>; fetchedAt: number; domain: string } | null = null;

async function accessKeys(teamDomain: string, force = false): Promise<Map<string, CryptoKey>> {
  const fresh = keyCache && keyCache.domain === teamDomain && Date.now() - keyCache.fetchedAt < 60 * 60 * 1000;
  if (fresh && !force) return keyCache!.keys;
  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Access certs: HTTP ${res.status}`);
  const body = (await res.json()) as { keys: Jwk[] };
  const keys = new Map<string, CryptoKey>();
  for (const jwk of body.keys) {
    keys.set(jwk.kid, await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']));
  }
  keyCache = { keys, fetchedAt: Date.now(), domain: teamDomain };
  return keys;
}

function b64urlBytes(s: string): Uint8Array {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const b64urlJson = (s: string) => JSON.parse(new TextDecoder().decode(b64urlBytes(s)));

/** Returns the verified email in the token, or null. */
export async function verifyAccessJwt(token: string, env: Env): Promise<string | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  let header: { alg?: string; kid?: string }, claims: Record<string, unknown>;
  try {
    header = b64urlJson(parts[0]);
    claims = b64urlJson(parts[1]);
  } catch {
    return null;
  }
  if (header.alg !== 'RS256' || !header.kid) return null;

  const team = env.ACCESS_TEAM_DOMAIN;
  let keys = await accessKeys(team);
  if (!keys.has(header.kid)) keys = await accessKeys(team, true); // keys rotate
  const key = keys.get(header.kid);
  if (!key) return null;

  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5', key, b64urlBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!ok) return null;

  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== 'number' || claims.exp < now) return null;
  if (typeof claims.nbf === 'number' && claims.nbf > now + 60) return null;
  if (claims.iss !== `https://${team}`) return null;
  const allowed = env.ACCESS_AUD.split(',').map((s) => s.trim()).filter(Boolean);
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.some((a) => typeof a === 'string' && allowed.includes(a))) return null;
  return typeof claims.email === 'string' ? claims.email : null;
}

/**
 * Finds the signed-in member, or returns null (the caller answers 403).
 * Local development only: with DEV_USER set in .dev.vars and the request coming to
 * localhost, act as that email (or as the one in the dev_as cookie, to test approvals).
 * .dev.vars is never deployed, so this path doesn't exist on the live app.
 */
export async function currentMember(req: Request, env: Env): Promise<Member | null> {
  const url = new URL(req.url);
  let email: string | null = null;

  const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (env.DEV_USER && isLocal) {
    const asCookie = /(?:^|;\s*)dev_as=([^;]+)/.exec(req.headers.get('Cookie') ?? '');
    email = asCookie ? decodeURIComponent(asCookie[1]) : env.DEV_USER;
  } else {
    const token = req.headers.get('Cf-Access-Jwt-Assertion');
    if (!token || env.ACCESS_TEAM_DOMAIN.startsWith('REPLACE') || env.ACCESS_AUD.startsWith('REPLACE')) return null;
    email = await verifyAccessJwt(token, env);
  }
  if (!email) return null;

  return await env.DB.prepare(
    `SELECT m.id, m.workspace_id, m.email, m.display_name, m.role, w.name AS workspace_name
       FROM members m JOIN workspaces w ON w.id = m.workspace_id
      WHERE m.email = ?1 AND m.active = 1
      LIMIT 1`,
  ).bind(email).first<Member>();
}
