// The workflow rules, in one place. The pages only show buttons these allow, and every
// POST checks them again before touching the database.

import type { Change, Member, Status } from './types';

export type Action = 'approve' | 'send_back' | 'reject' | 'resubmit' | 'done' | 'rolled_back' | 'failed';

export const STATUS_LABEL: Record<Status, string> = {
  needs_approval: 'Needs approval',
  sent_back: 'Sent back',
  rejected: 'Rejected',
  approved: 'Approved',
  done: 'Done · verified',
  rolled_back: 'Rolled back',
  failed: 'Failed',
};

const CLOSED: Status[] = ['done', 'rolled_back', 'failed'];

/** Returns why the action isn't allowed, or null if it is. */
export function refuse(action: Action, c: Change, m: Member): string | null {
  if (c.workspace_id !== m.workspace_id) return 'Not found.';
  const mine = c.requested_by === m.id;

  switch (action) {
    case 'approve':
    case 'send_back':
    case 'reject': {
      if (mine) return "You can't decide on your own change.";
      // Normal path: waiting for approval. Emergency path: already done, approved after.
      const waiting = c.status === 'needs_approval';
      const emergencyAfter = c.emergency === 1 && c.decided_by === null && CLOSED.includes(c.status);
      if (!waiting && !emergencyAfter) return 'This change is not waiting for a decision.';
      if (emergencyAfter && action === 'send_back') return 'An emergency change that is already made can be approved or rejected, not sent back.';
      return null;
    }
    case 'resubmit':
      if (!mine) return 'Only the person who asked can resubmit.';
      return c.status === 'sent_back' ? null : 'Only a change that was sent back can be resubmitted.';
    case 'done':
    case 'rolled_back':
    case 'failed':
      if (!mine) return 'The person who made the change closes it.';
      if (c.status === 'approved') return null;
      if (c.emergency === 1 && c.status === 'needs_approval') return null; // emergency: done first
      return 'A change can be closed only after it is approved.';
  }
}

/** A short label for the list when an emergency change is still waiting for its approval. */
export function needsAfterApproval(c: Change): boolean {
  return c.emergency === 1 && c.decided_by === null && CLOSED.includes(c.status);
}
