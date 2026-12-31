// Makes the signing key for phone alerts and prints it as one line of JSON.
// Pipe it straight into Cloudflare so it never sits in a file or on screen:
//   node scripts/make-push-key.mjs | npx wrangler secret put VAPID_PRIVATE_JWK
// Run it once. A new key means every phone has to turn alerts on again.
const { webcrypto } = await import('node:crypto');
const pair = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const { kty, crv, d, x, y } = await webcrypto.subtle.exportKey('jwk', pair.privateKey);
process.stdout.write(JSON.stringify({ kty, crv, d, x, y }));
