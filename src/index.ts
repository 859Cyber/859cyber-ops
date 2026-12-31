// ChangeControl by 859Cyber: the Worker. Every request is checked for a verified
// Cloudflare Access sign-in before anything else happens.

import type { Change, Env, Member } from './types';
import { AREAS } from './types';
import { currentMember } from './auth';
import { addHistory, counts, getChange, history, listChanges, memberById, myDevices, otherMembers, recentEmailFailures, recentPushFailures } from './db';
import { changeId, easternToIso, layout } from './html';
import { notify, pushTo } from './email';
import { allowedEndpoint, vapidKeys } from './webpush';
import { refuse, STATUS_LABEL, type Action } from './rules';
import { detailPage, formPage, listPage, messagePage, settingsPage } from './views';

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

/** Files in public/ that are served as they are. Nothing in them is private. */
const STATIC_FILES = new Set([
  '/app.css', '/app.js', '/favicon.svg', '/manifest.webmanifest', '/sw.js',
  '/icons/icon-180.png', '/icons/icon-192.png', '/icons/icon-512.png',
]);

/** A plain name for a device, from its browser. Only used as a label. */
function deviceLabel(ua: string): string {
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android phone';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows PC';
  return 'Device';
}

function withHeaders(res: Response): Response {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) out.headers.set(k, v);
  return out;
}
const html = (body: string, status = 200) => new Response(body, { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
const redirect = (to: string) => new Response(null, { status: 303, headers: { Location: to } });

function page(me: Member, title: string, body: string, status = 200, flash?: string) {
  return html(layout({ title, who: me.display_name, workspace: me.workspace_name, body, flash }), status);
}

/** Forms may only be posted from this app (blocks cross-site form posts). */
function sameOrigin(req: Request): boolean {
  const site = req.headers.get('Sec-Fetch-Site');
  if (site) return site === 'same-origin';
  const origin = req.headers.get('Origin');
  return !!origin && origin === new URL(req.url).origin;
}

const text = (f: FormData, k: string, max: number) => String(f.get(k) ?? '').trim().slice(0, max);

function readChangeForm(f: FormData): { values: Partial<Change>; error?: string } {
  const values: Partial<Change> = {
    area: text(f, 'area', 40),
    title: text(f, 'title', 160),
    why: text(f, 'why', 2000),
    risk: text(f, 'risk', 10) as Change['risk'],
    risk_note: text(f, 'risk_note', 500),
    planned_at: easternToIso(text(f, 'planned_at', 20)),
    backout_plan: text(f, 'backout_plan', 2000),
    verify_plan: text(f, 'verify_plan', 2000),
    links: text(f, 'links', 2000),
    emergency: f.get('emergency') === '1' ? 1 : 0,
  };
  if (!(AREAS as readonly string[]).includes(values.area!)) return { values, error: 'Pick an area.' };
  if (!['low', 'medium', 'high'].includes(values.risk!)) return { values, error: 'Pick a risk level.' };
  for (const [k, label] of [['title', "What's changing"], ['why', 'Why'], ['backout_plan', 'Back-out plan'], ['verify_plan', "How we'll verify"]] as const) {
    if (!values[k]) return { values, error: `${label} is required.` };
  }
  if (values.risk !== 'low' && !values.risk_note) return { values, error: 'Say what could break for a medium or high risk change.' };
  return { values };
}

async function route(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);

  // Static files (the stylesheet). Still behind Access, which covers the whole hostname.
  if (req.method === 'GET' && STATIC_FILES.has(url.pathname)) {
    return env.ASSETS.fetch(req);
  }

  const me = await currentMember(req, env);
  if (!me) {
    return html('<!doctype html><title>Not allowed</title><p>Sign in through Cloudflare Access with an account that belongs to this workspace.</p>', 403);
  }
  if (req.method === 'POST' && !sameOrigin(req)) return html('Forbidden', 403);

  // Local development only: switch who you are, to test the two-person rule.
  if (env.DEV_USER && (url.hostname === 'localhost' || url.hostname === '127.0.0.1') && url.pathname === '/dev/as') {
    const as = url.searchParams.get('email') ?? env.DEV_USER;
    return new Response(null, { status: 303, headers: { Location: '/', 'Set-Cookie': `dev_as=${encodeURIComponent(as)}; Path=/; HttpOnly; SameSite=Strict` } });
  }

  const ws = me.workspace_id;

  if (req.method === 'GET' && url.pathname === '/') {
    const f = { q: url.searchParams.get('q') ?? '', status: url.searchParams.get('status') ?? '', area: url.searchParams.get('area') ?? '' };
    if (f.status && !(f.status in STATUS_LABEL)) f.status = '';
    const [rows, k, fails] = await Promise.all([listChanges(env, ws, f), counts(env, me), recentEmailFailures(env, ws)]);
    return page(me, 'Changes', listPage({ me, rows, ...f, counts: k, emailFailures: fails }), 200, url.searchParams.get('msg') ?? undefined);
  }

  if (req.method === 'GET' && url.pathname === '/export.csv') {
    const f = { q: url.searchParams.get('q') ?? '', status: url.searchParams.get('status') ?? '', area: url.searchParams.get('area') ?? '' };
    const rows = await listChanges(env, ws, f);
    // Cells starting with = + - @ are prefixed so spreadsheets don't run them as formulas.
    const cell = (v: unknown) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
    const head = ['ID', 'Area', 'Title', 'Why', 'Risk', 'Status', 'Emergency', 'Planned (UTC)', 'Requested by', 'Decided by', 'Decided (UTC)', 'Closed (UTC)', 'Result'];
    const lines = rows.map((c) => [changeId(c.number), c.area, c.title, c.why, c.risk, STATUS_LABEL[c.status], c.emergency ? 'yes' : 'no', c.planned_at, c.requester_name, c.decider_name, c.decided_at, c.closed_at, c.result_note].map(cell).join(','));
    return new Response([head.map(cell).join(','), ...lines].join('\r\n') + '\r\n', {
      headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="changes.csv"' },
    });
  }

  // ---- Notification settings and phone alerts ----

  if (req.method === 'GET' && url.pathname === '/settings') {
    let publicKey: string | null = null;
    try { publicKey = (await vapidKeys(env))?.publicKey ?? null; } catch (e) { console.error('push key', (e as Error).message); }
    const [devices, pushFailures] = await Promise.all([myDevices(env, me), recentPushFailures(env, me)]);
    return page(me, 'Notifications', settingsPage({ me, devices, publicKey, pushFailures }), 200, url.searchParams.get('msg') ?? undefined);
  }

  if (req.method === 'POST' && url.pathname === '/push/subscribe') {
    if (!(req.headers.get('Content-Type') ?? '').startsWith('application/json')) return html('Bad request', 400);
    let body: { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
    try { body = await req.json(); } catch { return html('Bad request', 400); }
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint : '';
    const p256dh = typeof body.keys?.p256dh === 'string' ? body.keys.p256dh : '';
    const auth = typeof body.keys?.auth === 'string' ? body.keys.auth : '';
    const b64 = /^[A-Za-z0-9_-]+$/;
    if (endpoint.length > 1000 || !allowedEndpoint(endpoint) || !b64.test(p256dh) || p256dh.length > 100 || !b64.test(auth) || auth.length > 40) {
      return html('Bad request', 400);
    }
    const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM push_subscriptions WHERE workspace_id = ?1 AND member_id = ?2`).bind(ws, me.id).first<{ n: number }>();
    if ((n?.n ?? 0) >= 5) return html('Too many devices. Remove one first.', 409);
    await env.DB.prepare(
      `INSERT INTO push_subscriptions (workspace_id, member_id, endpoint, p256dh, auth, label) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
       ON CONFLICT(endpoint) DO UPDATE SET workspace_id = ?1, member_id = ?2, p256dh = ?4, auth = ?5, label = ?6, failures = 0`,
    ).bind(ws, me.id, endpoint, p256dh, auth, deviceLabel(req.headers.get('User-Agent') ?? '')).run();
    return new Response(null, { status: 204 });
  }

  if (req.method === 'POST' && url.pathname === '/settings/test-push') {
    const r = await pushTo(env, ws, me.id, { title: 'ChangeControl test alert', body: 'Phone alerts are working.', url: '/settings', tag: 'test' }, true, null, 'test');
    const msg = !r.devices ? 'No devices to send to.' : r.failed ? `Sent to ${r.sent} of ${r.devices} devices. ${r.failed} failed.` : `Test alert sent to ${r.sent} device${r.sent > 1 ? 's' : ''}.`;
    return redirect(`/settings?msg=${encodeURIComponent(msg)}`);
  }

  const rm = url.pathname.match(/^\/settings\/devices\/(\d{1,9})\/remove$/);
  if (req.method === 'POST' && rm) {
    await env.DB.prepare(`DELETE FROM push_subscriptions WHERE id = ?1 AND workspace_id = ?2 AND member_id = ?3`).bind(Number(rm[1]), ws, me.id).run();
    return redirect(`/settings?msg=${encodeURIComponent('Device removed. It will not get alerts.')}`);
  }

  if (req.method === 'GET' && url.pathname === '/changes/new') {
    return page(me, 'Request a change', formPage({ me }));
  }

  if (req.method === 'POST' && url.pathname === '/changes') {
    const { values, error } = readChangeForm(await req.formData());
    if (error) return page(me, 'Request a change', formPage({ me, values, error }), 400);
    const v = values as Required<typeof values>;
    const row = await env.DB.prepare(
      `INSERT INTO changes (workspace_id, number, area, title, why, risk, risk_note, planned_at, backout_plan, verify_plan, links, emergency, status, requested_by)
       VALUES (?1, (SELECT COALESCE(MAX(number), 0) + 1 FROM changes WHERE workspace_id = ?1), ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'needs_approval', ?12)
       RETURNING id, number`,
    ).bind(ws, v.area, v.title, v.why, v.risk, v.risk_note, v.planned_at, v.backout_plan, v.verify_plan, v.links, v.emergency, me.id).first<{ id: number; number: number }>();
    if (!row) throw new Error('insert failed');
    await addHistory(env, ws, row.id, me.id, v.emergency ? 'requested an emergency change' : 'requested the change').run();
    const c = (await getChange(env, ws, row.number))!;
    await notify(env, v.emergency ? 'emergency' : 'needs_approval', c, me, await otherMembers(env, me));
    return redirect(`/changes/${row.number}`);
  }

  const m = /^\/changes\/(\d{1,7})(?:\/(decide|close|edit|resubmit))?$/.exec(url.pathname);
  if (m) {
    const c = await getChange(env, ws, Number(m[1]));
    if (!c) return page(me, 'Not found', messagePage('Not found', 'No change with that ID in this workspace.'), 404);
    const sub = m[2];

    if (req.method === 'GET' && !sub) {
      return page(me, changeId(c.number), detailPage({ me, c, hist: await history(env, ws, c.id) }));
    }

    if (req.method === 'GET' && sub === 'edit') {
      const no = refuse('resubmit', c, me);
      if (no) return page(me, 'Not allowed', messagePage('Not allowed', no), 403);
      return page(me, 'Fix and resubmit', formPage({ me, values: c, resubmit: c.number }));
    }

    if (req.method === 'POST' && sub === 'resubmit') {
      const no = refuse('resubmit', c, me);
      if (no) return page(me, 'Not allowed', messagePage('Not allowed', no), 403);
      const { values, error } = readChangeForm(await req.formData());
      if (error) return page(me, 'Fix and resubmit', formPage({ me, values, error, resubmit: c.number }), 400);
      const v = values as Required<typeof values>;
      await env.DB.batch([
        env.DB.prepare(
          `UPDATE changes SET area=?1, title=?2, why=?3, risk=?4, risk_note=?5, planned_at=?6, backout_plan=?7, verify_plan=?8, links=?9,
                  status='needs_approval', decided_by=NULL, decided_at=NULL, decision_note=NULL,
                  updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE id=?10 AND workspace_id=?11 AND status='sent_back'`,
        ).bind(v.area, v.title, v.why, v.risk, v.risk_note, v.planned_at, v.backout_plan, v.verify_plan, v.links, c.id, ws),
        addHistory(env, ws, c.id, me.id, 'fixed and resubmitted the change'),
      ]);
      const fresh = (await getChange(env, ws, c.number))!;
      await notify(env, 'needs_approval', fresh, me, await otherMembers(env, me));
      return redirect(`/changes/${c.number}`);
    }

    if (req.method === 'POST' && sub === 'decide') {
      const f = await req.formData();
      const action = String(f.get('action')) as Action;
      if (!['approve', 'send_back', 'reject'].includes(action)) return html('Bad request', 400);
      const no = refuse(action, c, me);
      if (no) return page(me, 'Not allowed', messagePage('Not allowed', no), 403);
      const note = text(f, 'note', 2000);
      if (action !== 'approve' && !note) {
        return page(me, changeId(c.number), detailPage({ me, c, hist: await history(env, ws, c.id) }), 400, 'Add a comment to send back or reject.');
      }
      // Emergency changes that are already closed keep their closed status; only the decision is recorded.
      const newStatus = c.status === 'needs_approval' ? ({ approve: 'approved', send_back: 'sent_back', reject: 'rejected' } as const)[action as 'approve'] : c.status;
      const label = { approve: 'approved the change', send_back: 'sent the change back', reject: 'rejected the change' }[action as 'approve'];
      await env.DB.batch([
        env.DB.prepare(
          `UPDATE changes SET status=?1, decided_by=?2, decided_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'), decision_note=?3,
                  updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE id=?4 AND workspace_id=?5 AND requested_by<>?2 AND decided_by IS NULL`,
        ).bind(newStatus, me.id, note || null, c.id, ws),
        addHistory(env, ws, c.id, me.id, label, note),
      ]);
      const requester = await memberById(env, ws, c.requested_by);
      if (requester) await notify(env, 'decision', c, me, [requester]);
      return redirect(`/changes/${c.number}`);
    }

    if (req.method === 'POST' && sub === 'close') {
      const f = await req.formData();
      const action = String(f.get('action')) as Action;
      if (!['done', 'rolled_back', 'failed'].includes(action)) return html('Bad request', 400);
      const no = refuse(action, c, me);
      if (no) return page(me, 'Not allowed', messagePage('Not allowed', no), 403);
      const note = text(f, 'note', 2000);
      if (!note) return page(me, changeId(c.number), detailPage({ me, c, hist: await history(env, ws, c.id) }), 400, 'Say what you checked and what happened.');
      const label = { done: 'marked it done and verified', rolled_back: 'rolled it back', failed: 'marked it failed' }[action as 'done'];
      await env.DB.batch([
        env.DB.prepare(
          `UPDATE changes SET status=?1, closed_by=?2, closed_at=strftime('%Y-%m-%dT%H:%M:%fZ','now'), result_note=?3,
                  updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE id=?4 AND workspace_id=?5 AND requested_by=?2 AND status IN ('approved','needs_approval')`,
        ).bind(action, me.id, note, c.id, ws),
        addHistory(env, ws, c.id, me.id, label, note),
      ]);
      return redirect(`/changes/${c.number}`);
    }
  }

  return page(me, 'Not found', messagePage('Not found', 'That page does not exist.'), 404);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    try {
      return withHeaders(await route(req, env));
    } catch (e) {
      console.error('request failed', (e as Error).message); // never echo internals to the page
      return withHeaders(html('<!doctype html><title>Error</title><p>Something went wrong. It was logged.</p>', 500));
    }
  },
} satisfies ExportedHandler<Env>;
