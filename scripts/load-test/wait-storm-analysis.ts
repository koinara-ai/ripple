import type { Era, WaitEnd, WorkerEvent, WorkerReport } from './protocol';
import type { StoreCheck } from './results';
import { summarize } from './stats';

// What the wait storm's phases did, cut out of each client process's records by the marks it set
// at the start and the end of each phase.

export type Marked = Extract<WorkerEvent, { type: 'marked' }>;

export type Tokens = { rotated: string[]; removed: string[]; actedAt: Record<string, number> };

export type StormRecord = { report: WorkerReport; marks: Record<string, Marked> };

export type StormFacts = {
  eraOf: Map<string, Era>;
  burst: Record<string, unknown>;
  tokens: Tokens;
  killed: Set<string>;
};

// The items recorded between two marks. A process that never marked the start, such as one
// started after the phase, recorded nothing of it; a missing end mark leaves the end open.
export const sliceSince = <Item>(
  items: Item[],
  from: Marked | undefined,
  to: Marked | undefined,
  field: 'delivery' | 'waitEnds',
) => (from === undefined ? [] : items.slice(from[field], to?.[field] ?? items.length));

// How an agent's wait ended once its token was rotated or removed: its first end after that
// which was not an empty timeout.
export const firstEndAfter = (ends: WaitEnd[], agent: string, at: number) =>
  ends.find((end) => end.agent === agent && end.at >= at && end.outcome !== 'empty');

const describeEnd = (end: WaitEnd) =>
  end.outcome === 'refused' ? `refused:${end.code}` : end.outcome;

// The recipient of a message not delivered, by what the storm did to it.
export const groupOf = (
  recipient: string,
  facts: Pick<StormFacts, 'eraOf' | 'tokens' | 'killed'>,
) => {
  const era = facts.eraOf.get(recipient) ?? 'unknown';
  if (facts.killed.has(recipient)) {
    return `killed-client:${era}`;
  }
  const acted = [...facts.tokens.rotated, ...facts.tokens.removed];
  return acted.includes(recipient) ? 'rotated-or-removed' : era;
};

// Phase 5 rotates the tokens of a tenth of the waiting agents and removes another tenth: at least
// one of each, at most 50.
export const tokenTargets = (candidates: string[]) => {
  const share = Math.max(1, Math.min(50, Math.floor(candidates.length / 10)));
  return { rotated: candidates.slice(0, share), removed: candidates.slice(share, share * 2) };
};

// Phase 4's burst to the killed agents: what the reconnected client found, and what the waits of
// the dead client took before it died.
export const splitBurstToKilled = (sent: string[], found: Set<string>) => {
  const foundByReconnectedClient = sent.filter((id) => found.has(id)).length;
  return {
    sent: sent.length,
    foundByReconnectedClient,
    takenByWaitsOfDeadClients: sent.length - foundByReconnectedClient,
  };
};

// Phase 6 sends one note after the listen streams are refused: the tools must still work.
export const sendAfterLimit = (probe: { ids: string[]; errors: Record<string, number> }) =>
  probe.ids.length === 1 ? 'stored' : `failed: ${JSON.stringify(probe.errors)}`;

export const analyseStorm = (records: StormRecord[], facts: StormFacts, store: StoreCheck) => {
  const { tokens } = facts;
  const delivery: number[] = [];
  const cancelEnds: Record<string, number> = {};
  const tokenEnds: { agent: string; outcome: string; milliseconds: number }[] = [];
  const acted = [...tokens.rotated, ...tokens.removed];
  for (const { report, marks } of records) {
    delivery.push(
      ...sliceSince(report.delivery, marks['burst-start'], marks['burst-end'], 'delivery'),
    );
    for (const end of sliceSince(
      report.waitEnds,
      marks['cancel-start'],
      marks['cancel-end'],
      'waitEnds',
    )) {
      const key = `${facts.eraOf.get(end.agent)}:${describeEnd(end)}`;
      cancelEnds[key] = (cancelEnds[key] ?? 0) + 1;
    }
    for (const agent of acted) {
      const end = firstEndAfter(report.waitEnds, agent, tokens.actedAt[agent] ?? 0);
      if (end !== undefined) {
        tokenEnds.push({
          agent,
          outcome: describeEnd(end),
          milliseconds: end.at - (tokens.actedAt[agent] ?? 0),
        });
      }
    }
  }
  const notDeliveredTo = (ids: string[]) => {
    const groups: Record<string, number> = {};
    for (const id of ids) {
      const group = groupOf(store.recipientOf[id] ?? '', facts);
      groups[group] = (groups[group] ?? 0) + 1;
    }
    return groups;
  };
  return {
    burstToAll: { ...facts.burst, delivery: summarize(delivery) },
    cancelledWaits: { endsByEraAndOutcome: cancelEnds },
    tokens: {
      rotated: tokens.rotated.length,
      removed: tokens.removed.length,
      endedWithTokenInvalid: tokenEnds.filter((end) => end.outcome === 'refused:token_invalid')
        .length,
      otherEnds: tokenEnds.filter((end) => end.outcome !== 'refused:token_invalid'),
      notEnded: acted.filter((agent) => !tokenEnds.some((end) => end.agent === agent)).length,
      endLatency: summarize(tokenEnds.map((end) => end.milliseconds)),
    },
    notDeliveredByRecipient: {
      unread: notDeliveredTo(store.notDelivered.unread),
      readNotReturned: notDeliveredTo(store.notDelivered.readNotReturned),
    },
  };
};
