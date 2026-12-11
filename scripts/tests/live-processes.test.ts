import { describe, expect, it } from 'bun:test';
import { eachUntilStopping, LiveProcesses, removeOnce } from '../live-processes';

const recorder = () => {
  const stopped: string[] = [];
  const stopOf = (name: string) => async () => {
    stopped.push(name);
  };
  return { stopped, stopOf };
};

describe('The processes a run started', () => {
  it('are all stopped, even when one fails to stop', async () => {
    const live = new LiveProcesses();
    const { stopped, stopOf } = recorder();
    live.track(stopOf('daemon'));
    live.track(async () => {
      throw new Error('the session would not stop');
    });
    live.track(stopOf('session'));

    await live.stopAll();

    expect(stopped.toSorted()).toEqual(['daemon', 'session']);
  });
  it('never stop a process the run was told to forget', async () => {
    const live = new LiveProcesses();
    const { stopped, stopOf } = recorder();
    const forget = live.track(stopOf('finished session'));
    live.track(stopOf('daemon'));
    forget();

    await live.stopAll();

    expect(stopped).toEqual(['daemon']);
  });
  it('end a process tracked after stopping began', async () => {
    const live = new LiveProcesses();
    const { stopped, stopOf } = recorder();
    await live.stopAll();

    live.track(stopOf('daemon started late'));

    expect(stopped).toEqual(['daemon started late']);
  });
  it('are stopped once: every caller waits on the one stop in progress', async () => {
    const live = new LiveProcesses();
    const stopping = Promise.withResolvers<void>();
    let stops = 0;
    live.track(async () => {
      stops += 1;
      await stopping.promise;
    });

    const first = live.stopAll();
    const second = live.stopAll();
    stopping.resolve();
    await first;

    expect({ stops, sameStop: second === first }).toEqual({ stops: 1, sameStop: true });
  });
  it('tell the run, once stopping began, to start nothing new', async () => {
    const live = new LiveProcesses();
    const before = live.isStopping();

    await live.stopAll();

    expect({ before, after: live.isStopping() }).toEqual({ before: false, after: true });
  });
});

describe("The deletion of a run's folder", () => {
  it("deletes the run's folder once when an interruption and the run's end both ask", async () => {
    const deleting = Promise.withResolvers<void>();
    let deletions = 0;
    const remove = removeOnce(async () => {
      deletions += 1;
      await deleting.promise;
    });

    const byInterruption = remove();
    const byTheEnd = remove();
    deleting.resolve();
    await Promise.all([byInterruption, byTheEnd]);

    expect(deletions).toBe(1);
  });
  it('tries a failed deletion once more', async () => {
    let deletions = 0;
    const remove = removeOnce(async () => {
      deletions += 1;
      if (deletions === 1) {
        throw new Error('a session still wrote in the folder');
      }
    });

    await remove();

    expect(deletions).toBe(2);
  });
  it('fails when the second deletion fails too', async () => {
    const remove = removeOnce(async () => {
      throw new Error('a session still wrote in the folder');
    });

    const deletion = remove();

    await expect(deletion).rejects.toThrow('a session still wrote in the folder');
  });
});

describe('A run being stopped', () => {
  it('stages no scenario once the run is stopping', async () => {
    const live = new LiveProcesses();
    const staged: string[] = [];

    await eachUntilStopping(live, ['first', 'second', 'third'], async (scenario) => {
      staged.push(scenario);
      if (scenario === 'first') {
        await live.stopAll();
      }
    });

    expect(staged).toEqual(['first']);
  });
});
