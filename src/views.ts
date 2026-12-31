import type { DeviceRow } from './db';
import { AREAS, type Change, type HistoryRow, type Member } from './types';
import { STATUS_LABEL, needsAfterApproval, refuse } from './rules';
import { changeId, day, esc, isoToEastern, linkList, when } from './html';

const RISK_LABEL = { low: 'Low', medium: 'Medium', high: 'High' } as const;

function statusPill(c: Change): string {
  const extra = needsAfterApproval(c) ? ' <span class="pill pill-needs_approval">Approve after</span>' : '';
  return `<span class="pill pill-${c.status}">${esc(STATUS_LABEL[c.status])}</span>${extra}`;
}

export function listPage(opts: {
  me: Member; rows: Change[]; q: string; status: string; area: string;
  counts: { mine_to_approve: number; approved_open: number; waiting: number; closed_month: number } | null;
  emailFailures: number;
}): string {
  const k = opts.counts ?? { mine_to_approve: 0, approved_open: 0, waiting: 0, closed_month: 0 };
  const opt = (v: string, label: string, cur: string) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;
  const rows = opts.rows.map((c) => `
    <tr>
      <td class="mono muted">${changeId(c.number)}</td>
      <td><a class="strong" href="/changes/${c.number}">${esc(c.title)}</a>${c.emergency ? ' <span class="pill pill-high">Emergency</span>' : ''}</td>
      <td>${esc(c.area)}</td>
      <td class="risk-${c.risk}">${RISK_LABEL[c.risk]}</td>
      <td>${statusPill(c)}</td>
      <td class="mono">${day(c.planned_at)}</td>
      <td>${esc(c.requester_name)} · ${c.decider_name ? esc(c.decider_name) : '<span class="muted">—</span>'}</td>
    </tr>`).join('');

  const qs = new URLSearchParams({ q: opts.q, status: opts.status, area: opts.area }).toString();
  return `
<div class="head">
  <div><p class="eyebrow">${esc(opts.me.workspace_name)} · change log</p><h1>Changes</h1></div>
  <a class="btn btn-primary" href="/changes/new">Request a change</a>
</div>
${opts.emailFailures ? `<p class="warn" role="alert">${opts.emailFailures} notification email${opts.emailFailures > 1 ? 's' : ''} failed in the last 7 days. Check the email setup.</p>` : ''}
<div class="cards">
  <a class="card${k.mine_to_approve ? ' card-hot' : ''}" href="/?status=needs_approval"><span>Needs my approval</span><b>${k.mine_to_approve}</b></a>
  <div class="card"><span>Waiting on approval</span><b>${k.waiting}</b></div>
  <div class="card"><span>Approved, not closed</span><b>${k.approved_open}</b></div>
  <div class="card"><span>Closed this month</span><b>${k.closed_month}</b></div>
</div>
<form class="filters" method="get" action="/">
  <label class="grow"><span class="sr">Search</span><input name="q" value="${esc(opts.q)}" placeholder="Search changes, IDs, people"></label>
  <label><span class="sr">Status</span><select name="status">${opt('', 'Any status', opts.status)}${Object.entries(STATUS_LABEL).map(([v, l]) => opt(v, l, opts.status)).join('')}</select></label>
  <label><span class="sr">Area</span><select name="area">${opt('', 'All areas', opts.area)}${AREAS.map((a) => opt(a, a, opts.area)).join('')}</select></label>
  <button class="btn">Filter</button>
  <a class="btn" href="/export.csv?${esc(qs)}">Download CSV</a>
</form>
<ul class="list-cards">${opts.rows.map((c) => `
  <li><a href="/changes/${c.number}">
    <span class="lc-top"><span class="mono muted">${changeId(c.number)}</span>${statusPill(c)}</span>
    <b class="lc-title">${esc(c.title)}</b>
    <span class="lc-meta"><span class="risk-${c.risk}">${RISK_LABEL[c.risk]} risk</span> · ${esc(c.area)}${c.planned_at ? ` · ${day(c.planned_at)}` : ''}${c.emergency ? ' · <span class="risk-high">Emergency</span>' : ''}</span>
  </a></li>`).join('') || '<li class="muted lc-empty">No changes yet.</li>'}
</ul>
<div class="table-box"><table>
  <thead><tr><th>ID</th><th>Change</th><th>Area</th><th>Risk</th><th>Status</th><th>Planned</th><th>Requested · Decided</th></tr></thead>
  <tbody>${rows || '<tr><td colspan="7" class="muted">No changes yet.</td></tr>'}</tbody>
</table></div>`;
}

export function formPage(opts: { me: Member; values?: Partial<Change>; error?: string; resubmit?: number }): string {
  const v = opts.values ?? {};
  const action = opts.resubmit ? `/changes/${opts.resubmit}/resubmit` : '/changes';
  const plannedLocal = isoToEastern(v.planned_at);
  const radio = (name: string, value: string, label: string, hint: string, cur?: string) =>
    `<label class="choice"><input type="radio" name="${name}" value="${value}"${cur === value ? ' checked' : ''} required><span><b>${label}</b><small>${hint}</small></span></label>`;
  return `
<div class="head"><div><p class="eyebrow">${opts.resubmit ? `Resubmit ${changeId(opts.resubmit)}` : 'New change'}</p>
<h1>${opts.resubmit ? 'Fix and resubmit' : 'Request a change'}</h1>
<p class="muted">Someone else in the workspace approves it. You can't approve your own.</p></div></div>
${opts.error ? `<p class="warn" role="alert">${esc(opts.error)}</p>` : ''}
<form class="form" method="post" action="${action}">
  <fieldset><legend>Area</legend><div class="chips">
    ${AREAS.map((a) => `<label class="chip"><input type="radio" name="area" value="${esc(a)}"${v.area === a ? ' checked' : ''} required><span>${esc(a)}</span></label>`).join('')}
  </div></fieldset>
  <label>What's changing?<input name="title" maxlength="160" required value="${esc(v.title)}"></label>
  <label>Why?<textarea name="why" rows="2" maxlength="2000" required>${esc(v.why)}</textarea></label>
  <fieldset><legend>Risk</legend><div class="choices">
    ${radio('risk', 'low', 'Low', 'Easy to undo, nobody notices', v.risk)}
    ${radio('risk', 'medium', 'Medium', 'Visible if it goes wrong', v.risk)}
    ${radio('risk', 'high', 'High', 'Could break email, the site or access', v.risk)}
  </div></fieldset>
  <label>What could break? <span class="muted">(optional for low risk)</span><input name="risk_note" maxlength="500" value="${esc(v.risk_note)}"></label>
  <label>Planned date and time (Eastern)<input type="datetime-local" name="planned_at" value="${esc(plannedLocal)}"></label>
  <label>Back-out plan<textarea name="backout_plan" rows="2" maxlength="2000" required>${esc(v.backout_plan)}</textarea></label>
  <label>How we'll verify it worked<textarea name="verify_plan" rows="2" maxlength="2000" required>${esc(v.verify_plan)}</textarea></label>
  <label>Links <span class="muted">(optional, one per line)</span><textarea name="links" rows="2" maxlength="2000">${esc(v.links)}</textarea></label>
  ${opts.resubmit ? '' : `<label class="check"><input type="checkbox" name="emergency" value="1"${v.emergency ? ' checked' : ''}> Emergency: it has to happen now; approve it after</label>`}
  <div class="actions"><button class="btn btn-primary">${opts.resubmit ? 'Resubmit for approval' : 'Send for approval'}</button><a class="btn" href="/">Cancel</a></div>
</form>`;
}

export function detailPage(opts: { me: Member; c: Change; hist: HistoryRow[] }): string {
  const { me, c, hist } = opts;
  const can = (a: Parameters<typeof refuse>[0]) => refuse(a, c, me) === null;
  const decide = can('approve') || can('reject')
    ? `<section class="panel panel-hot"><h2>${needsAfterApproval(c) ? 'Emergency change: approve it after' : 'Your approval is needed'}</h2>
       <form method="post" action="/changes/${c.number}/decide" class="stack">
         <label>Comment <span class="muted">(required to send back or reject)</span><textarea name="note" rows="2" maxlength="2000"></textarea></label>
         <div class="actions">
           <button class="btn btn-go" name="action" value="approve">Approve</button>
           ${can('send_back') ? '<button class="btn btn-warn" name="action" value="send_back">Send back</button>' : ''}
           <button class="btn" name="action" value="reject">Reject</button>
         </div>
       </form></section>` : '';
  const close = can('done')
    ? `<section class="panel"><h2>After the change</h2>
       <form method="post" action="/changes/${c.number}/close" class="stack">
         <label>What did you check, and what happened?<textarea name="note" rows="2" maxlength="2000" required></textarea></label>
         <div class="actions">
           <button class="btn btn-go" name="action" value="done">Done and verified</button>
           <button class="btn" name="action" value="rolled_back">Rolled back</button>
           <button class="btn" name="action" value="failed">Failed</button>
         </div>
       </form></section>` : '';
  const resubmit = can('resubmit') ? `<p><a class="btn btn-primary" href="/changes/${c.number}/edit">Fix and resubmit</a></p>` : '';
  const histRows = hist.map((h) => `<li><b>${esc(h.actor_name ?? 'System')}</b> ${esc(h.action)}${h.detail ? `<div class="note">${esc(h.detail)}</div>` : ''}<div class="mono muted small">${when(h.created_at)}</div></li>`).join('');

  return `
<p><a href="/">← All changes</a></p>
<div class="detail-head">
  <div class="tags"><span class="mono muted">${changeId(c.number)}</span> ${statusPill(c)} <span class="pill pill-risk-${c.risk}">${RISK_LABEL[c.risk]} risk</span> <span class="pill">${esc(c.area)}</span>${c.emergency ? ' <span class="pill pill-high">Emergency</span>' : ''}</div>
  <h1>${esc(c.title)}</h1>
  <p class="muted">Requested by ${esc(c.requester_name)} · ${when(c.created_at)} · planned ${when(c.planned_at)}</p>
</div>
<div class="split">
  <div class="stack">
    ${decide}${resubmit}
    <section class="panel"><dl class="facts">
      <div class="wide"><dt>Why</dt><dd>${esc(c.why)}</dd></div>
      <div><dt>What could break</dt><dd>${esc(c.risk_note) || '<span class="muted">Not given</span>'}</dd></div>
      <div><dt>Planned</dt><dd class="mono">${when(c.planned_at)}</dd></div>
      <div class="wide"><dt>Back-out plan</dt><dd>${esc(c.backout_plan)}</dd></div>
      <div class="wide"><dt>How we'll verify</dt><dd>${esc(c.verify_plan)}</dd></div>
      <div class="wide"><dt>Links</dt><dd>${linkList(c.links)}</dd></div>
      ${c.decision_note ? `<div class="wide"><dt>Decision note</dt><dd>${esc(c.decision_note)}</dd></div>` : ''}
      ${c.result_note ? `<div class="wide"><dt>Result</dt><dd>${esc(c.result_note)}</dd></div>` : ''}
    </dl></section>
    ${close}
  </div>
  <aside class="panel"><h2>History <small class="muted mono">CAN'T BE EDITED</small></h2><ol class="timeline">${histRows}</ol></aside>
</div>`;
}

export function messagePage(title: string, text: string): string {
  return `<div class="head"><div><h1>${esc(title)}</h1><p class="muted">${esc(text)}</p><p><a href="/">Back to changes</a></p></div></div>`;
}

export function settingsPage(opts: {
  me: Member; devices: DeviceRow[]; publicKey: string | null; pushFailures: number;
}): string {
  const list = opts.devices.map((d) => `
    <li class="device">
      <div><b>${esc(d.label)}</b>
        <span class="muted small">Added ${esc(day(d.created_at))}${d.last_success_at ? ` · last alert ${esc(day(d.last_success_at))}` : ''}${d.failures ? ` · <span class="risk-high">${d.failures} failed</span>` : ''}</span></div>
      <form method="post" action="/settings/devices/${d.id}/remove"><button class="btn">Remove</button></form>
    </li>`).join('');
  return `
<div class="head"><div><p class="eyebrow">Settings</p><h1>Notifications</h1>
<p class="muted">Alerts say who, the change ID, risk and date. Never the details: sign in to see those.</p></div></div>
${opts.pushFailures ? `<p class="warn" role="alert">${opts.pushFailures} phone alert${opts.pushFailures > 1 ? 's' : ''} to you failed in the last 7 days. Remove the device and turn alerts on again.</p>` : ''}
<section class="panel stack">
  <h2>Email</h2>
  <p class="note">On. You get an email when a change needs your approval, when an emergency change needs approving after the fact, and when someone decides on your change. Email is the backup, so it stays on.</p>
</section>
<section class="panel stack">
  <h2>Phone alerts</h2>
  ${opts.publicKey ? `
  <div id="push" data-key="${esc(opts.publicKey)}" class="stack">
    <p class="note" id="push-status">Checking this device…</p>
    <div class="actions">
      <button type="button" class="btn btn-primary" id="push-on" hidden>Turn on alerts on this device</button>
    </div>
  </div>` : '<p class="warn">Phone alerts are not set up yet (the push key is missing).</p>'}
  ${opts.devices.length ? `<ul class="devices">${list}</ul>
  <form method="post" action="/settings/test-push"><button class="btn">Send a test alert to my devices</button></form>`
  : '<p class="muted">No devices yet.</p>'}
  <details class="muted small"><summary>On iPhone</summary>
    <p>Open ChangeControl in Safari, tap Share, then Add to Home Screen. Open it from the Home Screen icon and turn alerts on here.
    To stop alerts, remove the device here, or turn them off in iPhone Settings → Notifications → ChangeControl.</p>
  </details>
</section>`;
}
