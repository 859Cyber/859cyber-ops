// All database access. Every query filters by workspace_id.

import type { Change, Env, HistoryRow, Member } from './types';

const CHANGE_SELECT = `
  SELECT c.*, r.display_name AS requester_name, d.display_name AS decider_name
    FROM changes c
    JOIN members r ON r.id = c.requested_by
    LEFT JOIN members d ON d.id = c.decided_by`;

export async function getChange(env: Env, ws: number, number: number): Promise<Change | null> {
  return env.DB.prepare(`${CHANGE_SELECT} WHERE c.workspace_id = ?1 AND c.number = ?2`).bind(ws, number).first<Change>();
}

export interface ListFilter { q?: string; status?: string; area?: string }

export async function listChanges(env: Env, ws: number, f: ListFilter): Promise<Change[]> {
  const where = ['c.workspace_id = ?1'];
  const args: unknown[] = [ws];
  if (f.status) { args.push(f.status); where.push(`c.status = ?${args.length}`); }
  if (f.area) { args.push(f.area); where.push(`c.area = ?${args.length}`); }
  if (f.q) {
    const q = `%${f.q.replace(/[\\%_]/g, (ch) => '\\' + ch)}%`;
    args.push(q);
    const n = args.length;
    where.push(`(c.title LIKE ?${n} ESCAPE '\\' OR c.why LIKE ?${n} ESCAPE '\\' OR printf('CHG-%04d', c.number) LIKE ?${n} ESCAPE '\\' OR r.display_name LIKE ?${n} ESCAPE '\\')`);
  }
  const { results } = await env.DB.prepare(`${CHANGE_SELECT} WHERE ${where.join(' AND ')} ORDER BY c.number DESC LIMIT 500`)
    .bind(...args).all<Change>();
  return results;
}

export async function counts(env: Env, m: Member) {
  return env.DB.prepare(
    `SELECT
       COALESCE(SUM(CASE WHEN (status = 'needs_approval' OR (emergency = 1 AND decided_by IS NULL AND status IN ('done','rolled_back','failed')))
                 AND requested_by <> ?2 THEN 1 ELSE 0 END), 0) AS mine_to_approve,
       COALESCE(SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END), 0) AS approved_open,
       COALESCE(SUM(CASE WHEN status = 'needs_approval' THEN 1 ELSE 0 END), 0) AS waiting,
       COALESCE(SUM(CASE WHEN status IN ('done','rolled_back','failed') AND closed_at >= strftime('%Y-%m-01T00:00:00Z','now') THEN 1 ELSE 0 END), 0) AS closed_month
     FROM changes WHERE workspace_id = ?1`,
  ).bind(m.workspace_id, m.id).first<{ mine_to_approve: number; approved_open: number; waiting: number; closed_month: number }>();
}

export async function recentEmailFailures(env: Env, ws: number): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM notifications WHERE workspace_id = ?1 AND status = 'failed' AND channel = 'email'
       AND created_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-7 days')`,
  ).bind(ws).first<{ n: number }>();
  return row?.n ?? 0;
}

export async function history(env: Env, ws: number, changeId: number): Promise<HistoryRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT h.id, h.action, h.detail, h.created_at, m.display_name AS actor_name
       FROM history h LEFT JOIN members m ON m.id = h.actor_id
      WHERE h.workspace_id = ?1 AND h.change_id = ?2 ORDER BY h.id DESC`,
  ).bind(ws, changeId).all<HistoryRow>();
  return results;
}

export function addHistory(env: Env, ws: number, changeId: number, actor: number | null, action: string, detail = '') {
  return env.DB.prepare(`INSERT INTO history (workspace_id, change_id, actor_id, action, detail) VALUES (?1, ?2, ?3, ?4, ?5)`)
    .bind(ws, changeId, actor, action, detail);
}

export async function otherMembers(env: Env, m: Member): Promise<Member[]> {
  const { results } = await env.DB.prepare(
    `SELECT m.id, m.workspace_id, m.email, m.display_name, m.role, '' AS workspace_name
       FROM members m WHERE m.workspace_id = ?1 AND m.active = 1 AND m.id <> ?2`,
  ).bind(m.workspace_id, m.id).all<Member>();
  return results;
}

export async function memberById(env: Env, ws: number, id: number): Promise<Member | null> {
  return env.DB.prepare(
    `SELECT id, workspace_id, email, display_name, role, '' AS workspace_name FROM members WHERE workspace_id = ?1 AND id = ?2`,
  ).bind(ws, id).first<Member>();
}

// ---- Phone alerts ----

export interface DeviceRow { id: number; label: string; created_at: string; last_success_at: string | null; failures: number }

export async function myDevices(env: Env, m: Member): Promise<DeviceRow[]> {
  const { results } = await env.DB.prepare(
    `SELECT id, label, created_at, last_success_at, failures FROM push_subscriptions
      WHERE workspace_id = ?1 AND member_id = ?2 ORDER BY id`,
  ).bind(m.workspace_id, m.id).all<DeviceRow>();
  return results;
}

export async function devicesFor(env: Env, ws: number, memberId: number) {
  const { results } = await env.DB.prepare(
    `SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE workspace_id = ?1 AND member_id = ?2`,
  ).bind(ws, memberId).all<{ id: number; endpoint: string; p256dh: string; auth: string }>();
  return results;
}

export async function recentPushFailures(env: Env, m: Member): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM notifications WHERE workspace_id = ?1 AND to_member = ?2 AND channel = 'push' AND status = 'failed'
       AND created_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-7 days')`,
  ).bind(m.workspace_id, m.id).first<{ n: number }>();
  return row?.n ?? 0;
}
