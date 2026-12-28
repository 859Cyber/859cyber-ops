// Checks the Access token verifier with a fake key: run  node --experimental-strip-types scripts/test-auth.mjs
// Expected: good -> an email; every other case -> null.
const { verifyAccessJwt } = await import('../src/auth.ts');
const kp = await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5', modulusLength:2048, publicExponent:new Uint8Array([1,0,1]), hash:'SHA-256'}, true, ['sign','verify']);
const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey); jwk.kid='k1';
globalThis.fetch = async (u) => new Response(JSON.stringify({keys:[jwk]}));
const b64u = (b) => Buffer.from(b).toString('base64url');
async function tok(claims, kid='k1', key=kp.privateKey){
  const h=b64u(JSON.stringify({alg:'RS256',kid})), p=b64u(JSON.stringify(claims));
  const sig=await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(h+'.'+p));
  return h+'.'+p+'.'+b64u(sig);
}
const env={ACCESS_TEAM_DOMAIN:'team.cloudflareaccess.com', ACCESS_AUD:'aud1, aud2'};
const now=Math.floor(Date.now()/1000);
const good={iss:'https://team.cloudflareaccess.com', aud:['aud2'], exp:now+300, email:'lane@test.local'};
const other = await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5', modulusLength:2048, publicExponent:new Uint8Array([1,0,1]), hash:'SHA-256'}, true, ['sign','verify']);
const cases = {
  good: await tok(good),
  wrongAud: await tok({...good, aud:['nope']}),
  expired: await tok({...good, exp: now-10}),
  wrongIss: await tok({...good, iss:'https://evil.cloudflareaccess.com'}),
  forged: await tok(good,'k1',other.privateKey),
  garbage: 'a.b.c',
};
for (const [k,t] of Object.entries(cases)) console.log(k, await verifyAccessJwt(t, env));
