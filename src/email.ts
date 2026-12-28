// Notification emails. They say only who, which change ID, risk and date, with a link.
// No titles, records or account names: emails show up on lock screens and get forwarded.
// Every attempt is recorded in the notifications table, and failures show on the dashboard.

import type { Change, Env, Member } from './types';
import { changeId, day, esc } from './html';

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
      `INSERT INTO notifications (workspace_id, change_id, to_member, kind, status, error) VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
    ).bind(c.workspace_id, c.id, to.id, kind, status, error).run();
  }
}
