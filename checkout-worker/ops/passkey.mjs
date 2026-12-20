import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { cookie, digest, random, readCookie, seconds, sid } from './session.mjs';
import { randomBytes } from 'node:crypto';
const flow = '__Host-sd-flow';
export const safeHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'publickey-credentials-create=(self), publickey-credentials-get=(self)',
  'Content-Security-Policy':
    "default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
function reply(code, data, cookies = []) {
  const h = new Headers(safeHeaders);
  h.set('Content-Type', 'application/json');
  for (const c of cookies) h.append('Set-Cookie', c);
  return new Response(JSON.stringify(data), { status: code, headers: h });
}
export async function sweep(db) {
  await db.batch(
    ['sessions', 'challenges', 'attempts']
      .map((t) => db.prepare('DELETE FROM ' + t + ' WHERE expires<=?1').bind(seconds()))
      .concat([
        db
          .prepare(
            'DELETE FROM pairings WHERE created<?1 AND NOT EXISTS (SELECT 1 FROM owner WHERE owner.id=pairings.id)',
          )
          .bind(seconds() - 7200),
      ]),
  );
}
async function state(db) {
  const owner = await db.prepare('SELECT id FROM owner WHERE singleton=1').first();
  if (owner) return { owner: owner.id, open: false };
  const window = await db.prepare('SELECT until_time FROM enrollment WHERE singleton=1').first();
  return { owner: null, open: !!window && window.until_time > seconds() };
}
async function body(req) {
  const reader = req.body?.getReader();
  if (!reader) throw Error();
  const decoder = new TextDecoder();
  let str = '',
    len = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    len += value.byteLength;
    if (len > 24576) {
      await reader.cancel();
      throw Error();
    }
    str += decoder.decode(value, { stream: true });
  }
  return JSON.parse(str + decoder.decode());
}
export async function authRequest(req, env) {
  const origin = env.OPS_ORIGIN,
    url = new URL(req.url),
    db = env.AUTH;
  if (
    url.origin !== origin ||
    url.protocol !== 'https:' ||
    req.method !== 'POST' ||
    req.headers.get('Origin') !== origin ||
    (req.headers.get('Sec-Fetch-Site') || 'same-origin') !== 'same-origin' ||
    req.headers.get('content-type') !== 'application/json' ||
    url.search
  )
    return reply(403, {});
  const now = seconds(),
    rpID = url.hostname;
  const run = (sql, ...args) => db.prepare(sql).bind(...args);
  try {
    if (url.pathname === '/auth/logout') {
      await run('DELETE FROM sessions WHERE digest=?1', digest(readCookie(req, sid))).run();
      return reply(200, { ok: true }, [cookie(sid, '', 0), cookie(flow, '', 0)]);
    }
    const minute = Math.floor(now / 60);
    const throttle = await run(
      'INSERT INTO attempts(digest,hits,expires) VALUES(?1,1,?2) ON CONFLICT(digest) DO UPDATE SET hits=hits+1 RETURNING hits',
      digest(minute + ':' + (req.headers.get('CF-Connecting-IP') || 'unknown')),
      now + 120,
    ).first();
    if (!throttle || throttle.hits > 24) return reply(429, {});
    const { open, owner } = await state(db);
    if (!open && !owner) return reply(403, { closed: true });
    const input = await body(req);
    if (url.pathname === '/auth/options') {
      const create = input.kind === 'create';
      if (create && !open) return reply(403, {});
      const opts = create
        ? await generateRegistrationOptions({
            rpID,
            rpName: 'Santo Desmadre',
            userName: 'Santo Desmadre admin',
            userDisplayName: 'Order desk',
            timeout: 120000,
            attestationType: 'none',
            supportedAlgorithmIDs: [-7, -257],
            authenticatorSelection: {
              residentKey: 'required',
              userVerification: 'required',
              authenticatorAttachment: 'platform',
            },
          })
        : await generateAuthenticationOptions({
            rpID,
            timeout: 120000,
            userVerification: 'required',
            allowCredentials: [],
          });
      const ref = random();
      await run(
        'INSERT INTO challenges VALUES(?1,?2,?3,?4)',
        digest(ref),
        opts.challenge,
        create ? 'create' : 'login',
        now + 180,
      ).run();
      return reply(200, { opts, create, open }, [cookie(flow, ref, 180)]);
    }
    if (url.pathname !== '/auth/verify') return reply(404, {});
    const token = readCookie(req, flow);
    if (!token) return reply(403, {});
    const pending = await run(
      'DELETE FROM challenges WHERE digest=?1 RETURNING *',
      digest(token),
    ).first();
    if (
      !pending ||
      pending.expires <= now ||
      !input?.id ||
      input.id.length > 1400 ||
      input.response?.crossOrigin
    )
      return reply(403, {});
    const base = {
      response: input,
      expectedChallenge: pending.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    };
    if (pending.kind === 'create') {
      if (!open) return reply(403, {});
      const { verified, registrationInfo: info } = await verifyRegistrationResponse(base);
      if (!verified || !info?.userVerified || info.credential.id !== input.id) return reply(403, {});
      const c = info.credential;
      await run(
        'INSERT INTO pairings(id,public_key,counter,reference,created) VALUES(?1,?2,?3,?4,?5)',
        c.id,
        Buffer.from(c.publicKey).toString('base64url'),
        c.counter,
        randomBytes(8).toString('hex').toUpperCase(),
        now,
      ).run();
      return reply(200, { created: true }, [cookie(flow, '', 0)]);
    }
    const p = await run('SELECT * FROM pairings WHERE id=?1', input.id).first();
    if (!p || (owner && owner !== p.id) || (!owner && p.created < now - 7200)) return reply(403, {});
    const { verified, authenticationInfo: info } = await verifyAuthenticationResponse({
      ...base,
      credential: {
        id: p.id,
        publicKey: new Uint8Array(Buffer.from(p.public_key, 'base64url')),
        counter: p.counter,
      },
    });
    if (!verified || !info?.userVerified) return reply(403, {});
    const update = await run(
      'UPDATE pairings SET counter=?1,verified=?2 WHERE id=?3 AND counter=?4 RETURNING reference',
      info.newCounter,
      now,
      p.id,
      p.counter,
    ).first();
    if (!update) return reply(403, {});
    if (!owner) return reply(200, { reference: update.reference }, [cookie(flow, '', 0)]);
    const session = random();
    await run('INSERT INTO sessions VALUES(?1,?2,?3)', digest(session), p.id, now + 900).run();
    return reply(200, { ok: true }, [cookie(flow, '', 0), cookie(sid, session, 900)]);
  } catch {
    return reply(403, { error: 'Unable to verify passkey' });
  }
}
