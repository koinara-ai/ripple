// What the operator's release or reject did (overview, Operator API): the message's state after
// it, with the hook and reason of a new hold or of the hook that refused it on release.
export type HoldDecisionDto = {
  id: string;
  state: 'unread' | 'held' | 'rejected';
  hook?: string;
  reason?: string;
};
