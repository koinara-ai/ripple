import { describe, expect, it } from 'bun:test';
import { outcomeOf, type PeerFailure } from '../skill-eval-stage';
import type { SessionEnd } from '../skill-grading';

const never = <Value>() => new Promise<Value>(() => {});

describe("The outcome of a scenario's session", () => {
  it('is how the session ended, when no scripted agent fails', async () => {
    const outcome = await outcomeOf(
      Promise.resolve({ kind: 'exited', exitCode: 0 }),
      never<PeerFailure>(),
    );

    expect(outcome).toEqual({ kind: 'exited', exitCode: 0 });
  });
  it('ends the scenario without a grade when a scripted agent fails first', async () => {
    const failure: PeerFailure = { kind: 'peer failed', error: new Error('reply refused') };

    const outcome = outcomeOf(never<SessionEnd>(), Promise.resolve(failure));

    await expect(outcome).rejects.toThrow('a scripted agent failed: Error: reply refused');
  });
});
