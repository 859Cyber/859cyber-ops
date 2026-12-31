// Web Push for ChangeControl, written to the standards with the Workers crypto API:
//   RFC 8291 (message encryption, aes128gcm) and RFC 8292 (VAPID sender identity).
// The payload is encrypted for the one phone it goes to; Apple's push service only
// sees ciphertext. What we send is the same as the email: who, change ID, risk, date.

import type { Env } from './types';

const enc = new TextEncoder();

export function b64urlEncode(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

// ---- VAPID keys -----------------------------------------------------------------------
// One secret, VAPID_PRIVATE_JWK: a P-256 private key as JSON (made by scripts/make-push-key.mjs).
// The public key is worked out from it, so there is nothing else to keep in step.

let vapid: { sign: CryptoKey; publicKey: string; raw: string } | null = null;

export async function vapidKeys(env: Env): Promise<{ sign: CryptoKey; publicKey: string } | null> {
  const raw = env.VAPID_PRIVATE_JWK?.trim();
  if (!raw) return null;
  if (vapid && vapid.raw === raw) return vapid;
  const jwk = JSON.parse(raw) as JsonWebKey;
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.d || !jwk.x || !jwk.y) throw new Error('VAPID key is not a P-256 private key');
  const sign = await crypto.subtle.importKey(
    'jwk', { kty: 'EC', crv: 'P-256', d: jwk.d, x: jwk.x, y: jwk.y, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'],
  );
  const publicKey = b64urlEncode(concat(new Uint8Array([4]), b64urlDecode(jwk.x), b64urlDecode(jwk.y)));
  vapid = { sign, publicKey, raw };
  return vapid;
}

async function vapidHeader(endpoint: string, env: Env, keys: { sign: CryptoKey; publicKey: string }): Promise<string> {
  const header = b64urlEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64urlEncode(enc.encode(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 60 * 60,
    sub: `mailto:${env.MAIL_FROM}`,
  })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, keys.sign, enc.encode(`${header}.${claims}`)));
  return `vapid t=${header}.${claims}.${b64urlEncode(sig)}, k=${keys.publicKey}`;
}

// ---- Encryption (RFC 8291) -----------------------------------------------------------

export async function encryptPayload(payload: Uint8Array, p256dh: string, auth: string): Promise<Uint8Array> {
  const uaPublic = b64urlDecode(p256dh);
  const authSecret = b64urlDecode(auth);
  if (uaPublic.length !== 65 || authSecret.length !== 16) throw new Error('bad subscription keys');

  const ephemeral = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const asPublic = new Uint8Array((await crypto.subtle.exportKey('raw', ephemeral.publicKey)) as ArrayBuffer);
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey } as unknown as SubtleCryptoDeriveKeyAlgorithm, ephemeral.privateKey, 256));

  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(payload, new Uint8Array([2]))));

  const rs = new Uint8Array([0, 0, 16, 0]); // record size 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

// ---- Sending -------------------------------------------------------------------------

/** Push services we will send to. Anything else is refused, so a stored endpoint can't make the Worker call arbitrary URLs. */
export function allowedEndpoint(endpoint: string): boolean {
  let u: URL;
  try { u = new URL(endpoint); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  const h = u.hostname;
  return h === 'web.push.apple.com' || h.endsWith('.push.apple.com')
    || h === 'fcm.googleapis.com'
    || h === 'updates.push.services.mozilla.com'
    || h.endsWith('.notify.windows.com');
}

export interface PushSubscriptionRow { id: number; endpoint: string; p256dh: string; auth: string }
export interface PushMessage { title: string; body: string; url: string; tag?: string }
export type PushResult = 'sent' | 'gone' | 'failed';

export async function sendPush(env: Env, sub: PushSubscriptionRow, msg: PushMessage, urgent: boolean): Promise<{ result: PushResult; error?: string }> {
  const keys = await vapidKeys(env);
  if (!keys) return { result: 'failed', error: 'push key not set (VAPID_PRIVATE_JWK)' };
  if (!allowedEndpoint(sub.endpoint)) return { result: 'gone', error: 'endpoint not allowed' };
  const body = await encryptPayload(enc.encode(JSON.stringify(msg)), sub.p256dh, sub.auth);
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidHeader(sub.endpoint, env, keys),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '86400',
      Urgency: urgent ? 'high' : 'normal',
      ...(msg.tag ? { Topic: msg.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) } : {}),
    },
    body,
  });
  if (res.status === 201 || res.status === 200 || res.status === 202) return { result: 'sent' };
  if (res.status === 404 || res.status === 410) return { result: 'gone', error: `HTTP ${res.status}` };
  let reason = '';
  try { reason = (await res.text()).slice(0, 120); } catch { /* ignore */ }
  return { result: 'failed', error: `HTTP ${res.status}${reason ? `: ${reason}` : ''}` };
}
