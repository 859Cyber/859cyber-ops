export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  EMAIL?: { send(msg: Record<string, unknown>): Promise<{ messageId: string }> };
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  APP_URL: string;
  MAIL_FROM: string;
  MAIL_ENABLED: string;
  VAPID_PRIVATE_JWK?: string; // secret: the phone-alert signing key (scripts/make-push-key.mjs)
  DEV_USER?: string; // .dev.vars only, never deployed
}

export interface Member {
  id: number;
  workspace_id: number;
  email: string;
  display_name: string;
  role: 'admin' | 'member';
  workspace_name: string;
}

export type Status = 'needs_approval' | 'sent_back' | 'rejected' | 'approved' | 'done' | 'rolled_back' | 'failed';
export type Risk = 'low' | 'medium' | 'high';

export interface Change {
  id: number;
  workspace_id: number;
  number: number;
  area: string;
  title: string;
  why: string;
  risk: Risk;
  risk_note: string;
  planned_at: string | null;
  backout_plan: string;
  verify_plan: string;
  links: string;
  emergency: number;
  status: Status;
  requested_by: number;
  requester_name: string;
  decided_by: number | null;
  decider_name: string | null;
  decided_at: string | null;
  decision_note: string | null;
  closed_by: number | null;
  closed_at: string | null;
  result_note: string | null;
  created_at: string;
  updated_at: string;
}

export interface HistoryRow {
  id: number;
  action: string;
  detail: string;
  actor_name: string | null;
  created_at: string;
}

export const AREAS = ['DNS', 'Website', 'Accounts and access', 'Email', 'Marketing', 'Financial', 'Business', 'Other'] as const;
