// The verdict of a Herdr run (issue #125): when it is over, and what it must have shown to pass.
// Pure rules over what the run read from the daemon and from Herdr's panes.

import { type AgentStatus, type Pointer, pointersIn, pointersInViews } from './herdr';
import { checkFlow, type MessageSummary } from './real-run-conversation';

// What the run saw in one pane over all its reads.
export type PaneRecord = { pointers: Pointer[]; foreign: boolean };

export const emptyPaneRecord: PaneRecord = { pointers: [], foreign: false };

// Panes scroll: a record keeps the largest set of pointers one read showed, and remembers a pointer
// for another agent that any read showed, even once it has scrolled away.
export const recordRead = (record: PaneRecord, agent: string, views: string[]): PaneRecord => {
  const read = pointersInViews(views);
  return {
    pointers: read.length > record.pointers.length ? read : record.pointers,
    foreign:
      record.foreign ||
      views.some((view) => pointersIn(view).some((pointer) => pointer.agent !== agent)),
  };
};

// A pane passes when it shows a pointer for its own agent, and no read of it ever showed one for
// another.
const paneChecks = (agent: string, record: PaneRecord): Record<string, boolean> => ({
  [`${agent}'s pane shows a pointer for ${agent}`]: record.pointers.some(
    (pointer) => pointer.agent === agent,
  ),
  [`${agent}'s pane shows no pointer for another agent`]: !record.foreign,
});

// The Herdr run's checklist: the shared flow, the acknowledgement, each pane's own pointers, and
// the one prompt the script sends (every other turn must begin with a pointer).
export const checkHerdrRun = (
  summaries: MessageSummary[],
  panes: { coordinator: PaneRecord; builder: PaneRecord },
  prompts: number,
): Record<string, boolean> => ({
  ...checkFlow(summaries),
  'coordinator acknowledged the result': summaries.some(
    (message) =>
      message.kind === 'result' &&
      message.from === 'builder' &&
      message.to === 'coordinator' &&
      message.state === 'acknowledged',
  ),
  ...paneChecks('coordinator', panes.coordinator),
  ...paneChecks('builder', panes.builder),
  'the script sent exactly one prompt': prompts === 1,
});

// The Herdr run is over once the result is acknowledged, both panes are settled, and the
// conversation has not changed for 30 s. Herdr 0.9.5 reports OMP idle even mid-turn, so the quiet
// conversation stands in for the end of the coordinator's turn: a reply it sends after
// acknowledging belongs in the evidence too.
export const herdrRunIsOver = (state: {
  summaries: MessageSummary[];
  quietMilliseconds: number;
  statuses: { coordinator: AgentStatus; builder: AgentStatus };
}): boolean => {
  const settleMilliseconds = 30_000;
  const isSettled = (status: AgentStatus) => status === 'idle' || status === 'done';
  return (
    state.summaries.some(
      (message) => message.kind === 'result' && message.state === 'acknowledged',
    ) &&
    state.quietMilliseconds >= settleMilliseconds &&
    isSettled(state.statuses.coordinator) &&
    isSettled(state.statuses.builder)
  );
};

// Since when the conversation has stayed as it is: its messages and their states.
export type Quiet = { conversation: string; since: number };

export const quietAfter = (previous: Quiet, summaries: MessageSummary[], now: number): Quiet => {
  const conversation = summaries.map((message) => `${message.id}:${message.state}`).join(' ');
  return conversation === previous.conversation ? previous : { conversation, since: now };
};

// A run passes when it ended on its own, not at its time limit, with every check met: only a
// passing run replaces the published evidence.
export const herdrRunPassed = (ending: {
  checklist: Record<string, boolean>;
  timedOut: boolean;
}): boolean => !ending.timedOut && Object.values(ending.checklist).every(Boolean);
