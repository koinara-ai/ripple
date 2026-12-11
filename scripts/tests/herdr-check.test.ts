import { describe, expect, it } from 'bun:test';
import type { Pointer } from '../herdr';
import { checkHerdrRun, type PaneRecord } from '../herdr-verdict';
import type { MessageSummary } from '../real-run-conversation';

const message = (kind: string, from: string, to: string, state = 'read'): MessageSummary => ({
  id: `msg_${kind}`,
  kind,
  from,
  to,
  sent_at: '2026-01-01T00:00:00.000Z',
  state,
});

const fullFlow = [
  message('note', 'coordinator', 'builder'),
  message('question', 'builder', 'coordinator'),
  message('answer', 'coordinator', 'builder'),
  message('result', 'builder', 'coordinator', 'acknowledged'),
];

const pointer = (agent: string): Pointer => ({
  agent,
  line: `<ripple>1 new message for ${agent}. Call the ripple wait tool.</ripple>`,
});

const ownPanes: { coordinator: PaneRecord; builder: PaneRecord } = {
  coordinator: { pointers: [pointer('coordinator')], foreign: false },
  builder: { pointers: [pointer('builder')], foreign: false },
};

describe('The checklist of a Herdr run', () => {
  it('passes a run with the whole flow, the acknowledgement and a pointer in each pane', () => {
    const checklist = checkHerdrRun(fullFlow, ownPanes, 1);

    expect(checklist).toEqual({
      'coordinator handed work to builder (note)': true,
      'builder asked the coordinator (question)': true,
      'coordinator answered (answer)': true,
      'builder delivered its result (result)': true,
      'coordinator acknowledged the result': true,
      "coordinator's pane shows a pointer for coordinator": true,
      "coordinator's pane shows no pointer for another agent": true,
      "builder's pane shows a pointer for builder": true,
      "builder's pane shows no pointer for another agent": true,
      'the script sent exactly one prompt': true,
    });
  });
  it('fails a run whose result was read but never acknowledged', () => {
    const summaries = [...fullFlow.slice(0, 3), message('result', 'builder', 'coordinator')];

    const checklist = checkHerdrRun(summaries, ownPanes, 1);

    expect(checklist['coordinator acknowledged the result']).toBe(false);
  });
  it('fails a run whose only acknowledged result went from the coordinator to the builder', () => {
    const summaries = [
      ...fullFlow.slice(0, 3),
      message('result', 'builder', 'coordinator'),
      message('result', 'coordinator', 'builder', 'acknowledged'),
    ];

    const checklist = checkHerdrRun(summaries, ownPanes, 1);

    expect(checklist['coordinator acknowledged the result']).toBe(false);
  });
  it('fails a run whose only acknowledged message from the builder is its question', () => {
    const summaries = [
      message('note', 'coordinator', 'builder'),
      message('question', 'builder', 'coordinator', 'acknowledged'),
      message('answer', 'coordinator', 'builder'),
      message('result', 'builder', 'coordinator'),
    ];

    const checklist = checkHerdrRun(summaries, ownPanes, 1);

    expect(checklist['coordinator acknowledged the result']).toBe(false);
  });
  it('fails a run whose panes show no pointer for their own agent', () => {
    const panes = {
      coordinator: { pointers: [], foreign: false },
      builder: { pointers: [], foreign: false },
    };

    const checklist = checkHerdrRun(fullFlow, panes, 1);

    expect([
      checklist["coordinator's pane shows a pointer for coordinator"],
      checklist["builder's pane shows a pointer for builder"],
    ]).toEqual([false, false]);
  });
  it("fails a pane that shows only the other agent's pointer on its own-pointer line", () => {
    const panes = {
      coordinator: { pointers: [pointer('builder')], foreign: true },
      builder: { pointers: [pointer('builder')], foreign: false },
    };

    const checklist = checkHerdrRun(fullFlow, panes, 1);

    expect(checklist["coordinator's pane shows a pointer for coordinator"]).toBe(false);
  });
  it('fails a run whose pane once showed a pointer for the other agent, since scrolled away', () => {
    const panes = {
      coordinator: { pointers: [pointer('coordinator')], foreign: true },
      builder: { pointers: [pointer('builder')], foreign: true },
    };

    const checklist = checkHerdrRun(fullFlow, panes, 1);

    expect([
      checklist["coordinator's pane shows no pointer for another agent"],
      checklist["builder's pane shows no pointer for another agent"],
    ]).toEqual([false, false]);
  });
  it('fails a run that misses a message of the flow', () => {
    const summaries = fullFlow.filter((summary) => summary.kind !== 'question');

    const checklist = checkHerdrRun(summaries, ownPanes, 1);

    expect(checklist['builder asked the coordinator (question)']).toBe(false);
  });
  it.each([
    ['no prompt', 0],
    ['a second prompt', 2],
  ])('fails a run whose script sent %s', (_case, prompts) => {
    const checklist = checkHerdrRun(fullFlow, ownPanes, prompts);

    expect(checklist['the script sent exactly one prompt']).toBe(false);
  });
});
