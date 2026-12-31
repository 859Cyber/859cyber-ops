// Notifications: email, plus a phone alert on every device the person turned alerts on for.
// Both say only who, which change ID, risk and date, with a link.
// No titles, records or account names: emails show up on lock screens and get forwarded.
// Every attempt is recorded in the notifications table, and failures show on the dashboard.

import type { Change, Env, Member } from './types';
import { changeId, day, esc } from './html';
import { devicesFor } from './db';
import { sendPush, type PushMessage } from './webpush';

export type Kind = 'needs_approval' | 'decision' | 'emergency';

function message(kind: Kind, c: Change, actorName: string, env: Env) {
  const id = changeId(c.number);
  const link = `${env.APP_URL}/changes/${c.number}`;
  const subject =
    kind === 'needs_approval' ? `${id} needs your approval`
    : kind === 'emergency' ? `Emergency change ${id} needs your approval`
    : `${id}: decision made`;
  const lead =
    kind === 'decision' ? `${actorName} made a decision on ${id}.` : `${actorName} needs your approval on ${id}.`;
  const facts = `Risk: ${c.risk}. Planned: ${day(c.planned_at)}.`;
  const safety = "Not expecting this? Don't click. Open ChangeControl from your bookmark instead.";
  const text = `${lead}\n${facts}\n\nReview it: ${link}\n\nDetails aren't included in email. Sign in to see them.\n${safety}\n`;
  const html = `<div style="font-family:Arial,sans-serif;max-width:520px">
<p style="font-size:18px;font-weight:bold">${esc(lead)}</p>
<p>${esc(facts)}</p>
<p><a href="${esc(link)}" style="background:#FE7002;color:#000;padding:12px 18px;border-radius:6px;text-decoration:none;font-weight:bold">Review ${esc(id)}</a></p>
<p style="color:#555">Details aren't included in email. Sign in to see them.<br>${esc(safety)}</p>
<p style="color:#888;font-size:12px">ChangeControl by 859Cyber</p></div>`;
  return { subject, text, html };
}

export async function notify(env: Env, kind: Kind, c: Change, actor: Member, recipients: Member[]): Promise<void> {
  for (const to of recipients) {
    let status: 'sent' | 'failed' | 'skipped' = 'skipped';
    let error: string | null = null;
    if (env.MAIL_ENABLED === 'true' && env.EMAIL) {
      try {
        const msg = message(kind, c, actor.display_name, env);
        await env.EMAIL.send({
          to: to.email,
          from: { email: env.MAIL_FROM, name: 'ChangeControl' },
          replyTo: actor.email,
          ...msg,
        });
        status = 'sent';
      } catch (e) {
        status = 'failed';
        error = (e as { code?: string }).code ?? (e as Error).message ?? 'unknown';
      }
    } else {
      error = 'email is turned off (MAIL_ENABLED)';
    }
    await env.DB.prepare(
      `INSERT INTO notifications (workspace_id, change_id, to_member, kind, status, error, channel) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'email')`,
    ).bind(c.workspace_id, c.id, to.id, kind, status, error).run();

    await pushTo(env, c.workspace_id, to.id, pushMessage(kind, c, actor.display_name), kind !== 'decision', c.id, kind);
  }
}

export function pushMessage(kind: Kind, c: Change, actorName: string): PushMessage {
  const id = changeId(c.number);
  const title =
    kind === 'needs_approval' ? `${id} needs your approval`
    : kind === 'emergency' ? `Emergency ${id} needs approval`
    : `${id}: decision made`;
  const planned = c.planned_at ? ` · Planned ${day(c.planned_at)}` : '';
  return { title, body: `${actorName} · Risk: ${c.risk}${planned}`, url: `/changes/${c.number}`, tag: `chg-${c.number}` };
}

/** Send one alert to every device of one member. Dead devices are removed; one log row per member. */
export async function pushTo(
  env: Env, ws: number, memberId: number, msg: PushMessage, urgent: boolean, changeIdForLog: number | null, kind: string,
): Promise<{ sent: number; failed: number; devices: number }> {
  const devices = await devicesFor(env, ws, memberId);
  let sent = 0, failed = 0;
  const errors: string[] = [];
  for (const d of devices) {
    let r: { result: 'sent' | 'gone' | 'failed'; error?: string };
    try { r = await sendPush(env, d, msg, urgent); } catch (e) { r = { result: 'failed', error: (e as Error).message }; }
    if (r.result === 'sent') {
      sent++;
      await env.DB.prepare(`UPDATE push_subscriptions SET last_success_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), failures = 0 WHERE id = ?1`).bind(d.id).run();
    } else if (r.result === 'gone') {
      await env.DB.prepare(`DELETE FROM push_subscriptions WHERE id = ?1`).bind(d.id).run();
    } else {
      failed++;
      if (r.error) errors.push(r.error);
      await env.DB.prepare(`UPDATE push_subscriptions SET failures = failures + 1 WHERE id = ?1`).bind(d.id).run();
    }
  }
  if (changeIdForLog !== null && devices.length) {
    await env.DB.prepare(
      `INSERT INTO notifications (workspace_id, change_id, to_member, kind, status, error, channel) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'push')`,
    ).bind(ws, changeIdForLog, memberId, kind, sent ? 'sent' : failed ? 'failed' : 'skipped', errors[0] ?? null).run();
  }
  return { sent, failed, devices: devices.length };
}
