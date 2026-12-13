import { describe, expect, it } from 'bun:test';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type {
  HerdrClient,
  HerdrStatus,
  HerdrWatch,
} from '@/wake/infrastructure/adapters/herdr/HerdrClient';
import { HerdrHints } from '@/wake/infrastructure/adapters/herdr/HerdrHints';
import { HerdrNotifier } from '@/wake/infrastructure/adapters/herdr/HerdrNotifier';

const builder = AgentName.create('builder');

const settle = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 100 && !condition(); attempt++) {
    await Bun.sleep(1);
  }
};

const hintsWithBuilderIn = (pane: string) => {
  const hints = new HerdrHints();
  hints.record('builder', new Headers({ 'Ripple-Herdr-Pane': pane }));
  return hints;
};

// A Herdr whose status the test sets, and whose watches the test drives.
const drivenHerdr = (initial: HerdrStatus) => {
  const herdr = {
    status: initial as HerdrStatus | Error,
    prompts: [] as string[],
    promptedPanes: [] as string[],
    watches: [] as (HerdrWatch & { open: boolean })[],
    closed: false,
    statusCalls: 0,
  };
  const client: HerdrClient = {
    status: async () => {
      herdr.statusCalls++;
      if (herdr.status instanceof Error) {
        throw herdr.status;
      }
      return herdr.status;
    },
    prompt: async (hint, text) => {
      herdr.prompts.push(text);
      herdr.promptedPanes.push(hint.pane);
    },
    watch: (_hint, callbacks) => {
      const watch = { ...callbacks, open: true };
      herdr.watches.push(watch);
      return () => {
        watch.open = false;
      };
    },
    close: () => {
      herdr.closed = true;
    },
  };
  return { herdr, client };
};

const pointer = '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>';

describe('The Herdr notifier', () => {
  it('reaches an agent whose latest request reported a pane, and no other', () => {
    const { client } = drivenHerdr('idle');
    const notifier = new HerdrNotifier(new HerdrHints(), client, async () => ({
      unread: 1,
      other: 0,
    }));

    notifier.recordHint('builder', new Headers({ 'Ripple-Herdr-Pane': 'w1:p2' }));

    expect([notifier.reaches(builder), notifier.reaches(AgentName.create('reviewer'))]).toEqual([
      true,
      false,
    ]);
  });

  it("keeps an agent's pane when a tool call reports its metadata", () => {
    const { client } = drivenHerdr('idle');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread: 1,
      other: 0,
    }));

    notifier.recordToolCall('builder', {});

    expect(notifier.reaches(builder)).toBe(true);
  });

  it('types a pointer to the news into the pane of an idle agent', async () => {
    const { herdr, client } = drivenHerdr('idle');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread: 2,
      other: 0,
    }));

    await notifier.deliver(builder);

    expect(herdr.prompts).toEqual([
      '<ripple>2 new messages for builder. Call the ripple wait tool.</ripple>',
    ]);
    expect(herdr.promptedPanes).toEqual(['w1:p2']);
  });
  it('types nothing into a pane that is blocked on a person, working or unknown', async () => {
    for (const status of ['blocked', 'working', 'unknown'] satisfies HerdrStatus[]) {
      const { herdr, client } = drivenHerdr(status);
      const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
        unread: 2,
        other: 0,
      }));

      await notifier.deliver(builder);

      expect(herdr.prompts).toEqual([]);
    }
  });
  it('types into a pane whose turn is done, which Herdr reports as idle and not yet seen', async () => {
    const { herdr, client } = drivenHerdr('done');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread: 2,
      other: 0,
    }));

    await notifier.deliver(builder);

    expect(herdr.prompts).toHaveLength(1);
  });
  it('types and logs nothing for an agent whose session is not in Herdr', async () => {
    const lines: string[] = [];
    const { herdr, client } = drivenHerdr('idle');
    const notifier = new HerdrNotifier(
      new HerdrHints(),
      client,
      async () => ({ unread: 2, other: 0 }),
      (line) => {
        lines.push(line);
      },
    );

    await notifier.deliver(builder);

    expect(herdr.prompts).toEqual([]);
    expect(lines).toEqual([]);
  });
  it('types and logs nothing when a wait has already taken the news', async () => {
    const lines: string[] = [];
    const { herdr, client } = drivenHerdr('idle');
    const notifier = new HerdrNotifier(
      hintsWithBuilderIn('w1:p2'),
      client,
      async () => ({ unread: 0, other: 0 }),
      (line) => {
        lines.push(line);
      },
    );

    await notifier.deliver(builder);

    expect(herdr.prompts).toEqual([]);
    expect(lines).toEqual([]);
  });
  describe('says at debug level why it typed nothing', () => {
    const run = async (
      status: HerdrStatus,
      unread: number,
      hints = hintsWithBuilderIn('w1:p2'),
    ) => {
      const debug: string[] = [];
      const { herdr, client } = drivenHerdr(status);
      const notifier = new HerdrNotifier(
        hints,
        client,
        async () => ({ unread, other: 0 }),
        () => {},
        (line) => {
          debug.push(line);
        },
      );
      await notifier.deliver(builder);
      return { debug, herdr, notifier };
    };

    it('when the agent has no pane hint', async () => {
      const { debug } = await run('idle', 2, new HerdrHints());

      expect(debug).toEqual(['herdr wake for builder skipped: no pane hint']);
    });
    it('when the pane is working, until it turns idle', async () => {
      const { debug } = await run('working', 2);

      expect(debug).toEqual(['herdr wake for builder deferred: pane w1:p2 is working']);
    });
    it('when the pane is blocked or unknown', async () => {
      const blocked = await run('blocked', 2);
      const unknown = await run('unknown', 2);

      expect([blocked.debug, unknown.debug]).toEqual([
        ['herdr wake for builder skipped: pane w1:p2 is blocked'],
        ['herdr wake for builder skipped: pane w1:p2 is unknown'],
      ]);
    });
    it('when nothing is unread', async () => {
      const { debug, herdr } = await run('idle', 0);

      expect(debug).toEqual(['herdr wake for builder skipped: no unread news']);
      expect(herdr.prompts).toEqual([]);
    });
    it('when the agent left Herdr while its wake was pending', async () => {
      const hints = hintsWithBuilderIn('w1:p2');
      const { debug, notifier } = await run('working', 2, hints);
      hints.record('builder', new Headers());

      await notifier.statusChanged('w1:p2', 'idle');

      expect(debug.at(-1)).toBe('herdr wake for builder dropped: it left Herdr');
    });
    it('and says nothing once closed', async () => {
      const { debug, notifier } = await run('idle', 2, new HerdrHints());
      debug.length = 0;

      notifier.close();
      await notifier.deliver(builder);

      expect(debug).toEqual([]);
    });
    it('and says nothing when it typed', async () => {
      const { debug, herdr } = await run('idle', 2);

      expect([debug, herdr.prompts.length]).toEqual([[], 1]);
    });
  });
  it('says message in the singular for one', async () => {
    const { herdr, client } = drivenHerdr('idle');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread: 1,
      other: 0,
    }));

    await notifier.deliver(builder);

    expect(herdr.prompts).toEqual([pointer]);
  });
  it('logs a Herdr failure instead of throwing', async () => {
    const lines: string[] = [];
    const { herdr, client } = drivenHerdr('idle');
    herdr.status = new Error('connect ENOENT herdr.sock');
    const notifier = new HerdrNotifier(
      hintsWithBuilderIn('w1:p2'),
      client,
      async () => ({ unread: 2, other: 0 }),
      (line) => {
        lines.push(line);
      },
    );

    await notifier.deliver(builder);

    expect(lines).toEqual(['herdr wake for builder failed: connect ENOENT herdr.sock']);
  });
  it('types the pointer once the pane of a working agent turns idle', async () => {
    const { herdr, client } = drivenHerdr('working');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread: 2,
      other: 0,
    }));
    await notifier.deliver(builder);
    expect(herdr.prompts).toEqual([]);

    herdr.status = 'idle';
    await notifier.statusChanged('w1:p2', 'idle');

    expect(herdr.prompts).toEqual([
      '<ripple>2 new messages for builder. Call the ripple wait tool.</ripple>',
    ]);
  });
  it("types nothing and keeps nothing pending once a working agent's later request leaves its pane", async () => {
    const { herdr, client } = drivenHerdr('working');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread: 2,
      other: 0,
    }));
    await notifier.deliver(builder);

    notifier.recordHint('builder', new Headers());
    herdr.status = 'idle';
    await notifier.statusChanged('w1:p2', 'idle');
    notifier.recordHint('builder', new Headers({ 'Ripple-Herdr-Pane': 'w1:p2' }));
    await notifier.statusChanged('w1:p2', 'idle');

    expect(herdr.prompts).toEqual([]);
  });
  it('keeps a working agent pending through a blocked turn, and types once when the pane turns idle', async () => {
    const { herdr, client } = drivenHerdr('working');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread: 1,
      other: 0,
    }));
    await notifier.deliver(builder);

    herdr.status = 'blocked';
    await notifier.statusChanged('w1:p2', 'blocked');
    herdr.status = 'idle';
    await notifier.statusChanged('w1:p2', 'idle');
    await notifier.statusChanged('w1:p2', 'idle');

    expect(herdr.prompts).toHaveLength(1);
  });
  it('types nothing when the pane of a pending agent turns idle after a wait took the news', async () => {
    let unread = 2;
    const { herdr, client } = drivenHerdr('working');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread,
      other: 0,
    }));
    await notifier.deliver(builder);

    unread = 0;
    herdr.status = 'idle';
    await notifier.statusChanged('w1:p2', 'idle');

    expect(herdr.prompts).toEqual([]);
  });
  it('logs the same failure once per agent', async () => {
    const lines: string[] = [];
    const { herdr, client } = drivenHerdr('idle');
    herdr.status = new Error('connect ENOENT herdr.sock');
    const notifier = new HerdrNotifier(
      hintsWithBuilderIn('w1:p2'),
      client,
      async () => ({ unread: 2, other: 0 }),
      (line) => {
        lines.push(line);
      },
    );

    await notifier.deliver(builder);
    await notifier.deliver(builder);

    expect(lines).toHaveLength(1);
  });
  it('logs a failure again after Herdr has answered in between', async () => {
    const lines: string[] = [];
    const unreachable = new Error('connect ENOENT herdr.sock');
    const { herdr, client } = drivenHerdr('idle');
    const notifier = new HerdrNotifier(
      hintsWithBuilderIn('w1:p2'),
      client,
      async () => ({ unread: 2, other: 0 }),
      (line) => {
        lines.push(line);
      },
    );

    herdr.status = unreachable;
    await notifier.deliver(builder);
    herdr.status = 'idle';
    await notifier.deliver(builder);
    herdr.status = unreachable;
    await notifier.deliver(builder);

    expect(lines).toHaveLength(2);
  });
  it('announces news to an idle pane once, whatever the pane reports after the pointer', async () => {
    const { herdr, client } = drivenHerdr('idle');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread: 1,
      other: 0,
    }));

    notifier.notify(builder);
    await settle(() => herdr.prompts.length === 1);
    herdr.status = 'done';
    await notifier.statusChanged('w1:p2', 'done');
    herdr.status = 'idle';
    await notifier.statusChanged('w1:p2', 'idle');

    expect(herdr.prompts).toEqual([pointer]);
  });
  it('announces news to a working pane once, when its turn reports done and then idle', async () => {
    const { herdr, client } = drivenHerdr('working');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread: 1,
      other: 0,
    }));
    await notifier.deliver(builder);

    herdr.status = 'done';
    herdr.watches[0]?.onStatus('done');
    herdr.status = 'idle';
    herdr.watches[0]?.onStatus('idle');
    await settle(() => herdr.statusCalls === 2 && herdr.prompts.length === 1);

    expect(herdr.prompts).toEqual([pointer]);
  });
  it('watches the pane of a working agent and wakes it once Herdr reports the turn over', async () => {
    const { herdr, client } = drivenHerdr('working');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread: 1,
      other: 0,
    }));
    await notifier.deliver(builder);
    expect(herdr.watches[0]?.open).toBe(true);

    herdr.status = 'idle';
    herdr.watches[0]?.onStatus('idle');
    await settle(() => herdr.prompts.length === 1);

    expect(herdr.prompts).toEqual([pointer]);
    expect(herdr.watches[0]?.open).toBe(false);
  });
  it('opens a new watch for the next news once the watch of a working pane has ended', async () => {
    const { herdr, client } = drivenHerdr('working');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread: 1,
      other: 0,
    }));
    await notifier.deliver(builder);

    herdr.watches[0]?.onEnd();
    await notifier.deliver(builder);

    expect(herdr.watches).toHaveLength(2);
  });
  it('wakes a pending agent at once when its turn is over by the time the watch is subscribed', async () => {
    for (const status of ['idle', 'done'] satisfies HerdrStatus[]) {
      const { herdr, client } = drivenHerdr('working');
      const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
        unread: 1,
        other: 0,
      }));
      await notifier.deliver(builder);

      herdr.status = status;
      herdr.watches[0]?.onSubscribed();
      await settle(() => herdr.prompts.length === 1);

      expect(herdr.prompts).toEqual([pointer]);
      expect(herdr.watches[0]?.open).toBe(false);
    }
  });
  it('keeps watching when the pane still works once the watch is subscribed', async () => {
    const { herdr, client } = drivenHerdr('working');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread: 1,
      other: 0,
    }));
    await notifier.deliver(builder);

    herdr.watches[0]?.onSubscribed();
    await settle(() => herdr.statusCalls === 2);

    expect(herdr.statusCalls).toBe(2);
    expect(herdr.prompts).toEqual([]);
    expect(herdr.watches[0]?.open).toBe(true);
  });
  it('logs a failed check of the status once the watch is subscribed, once', async () => {
    const lines: string[] = [];
    const { herdr, client } = drivenHerdr('working');
    const notifier = new HerdrNotifier(
      hintsWithBuilderIn('w1:p2'),
      client,
      async () => ({ unread: 1, other: 0 }),
      (line) => {
        lines.push(line);
      },
    );
    await notifier.deliver(builder);

    herdr.status = new Error('herdr pane.get: no answer within 5000 ms');
    herdr.watches[0]?.onSubscribed();
    herdr.watches[0]?.onSubscribed();
    await settle(() => herdr.statusCalls === 3);

    expect(lines).toEqual([
      'herdr wake for builder failed: herdr pane.get: no answer within 5000 ms',
    ]);
  });
  it('ends every Herdr connection when it closes', () => {
    const { herdr, client } = drivenHerdr('working');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread: 1,
      other: 0,
    }));

    notifier.close();

    expect(herdr.closed).toBe(true);
  });
  it('types nothing when a watched pane turns idle after close', async () => {
    const { herdr, client } = drivenHerdr('working');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread: 1,
      other: 0,
    }));
    await notifier.deliver(builder);
    notifier.close();
    herdr.status = 'idle';

    await notifier.statusChanged('w1:p2', 'idle');

    expect(herdr.prompts).toEqual([]);
  });
  it('logs nothing for a Herdr call that fails after close', async () => {
    const lines: string[] = [];
    const { herdr, client } = drivenHerdr('idle');
    const notifier = new HerdrNotifier(
      hintsWithBuilderIn('w1:p2'),
      client,
      async () => ({ unread: 1, other: 0 }),
      (line) => {
        lines.push(line);
      },
    );
    notifier.close();
    herdr.status = new Error('herdr pane.get: the client is closed');

    await notifier.deliver(builder);

    expect(lines).toEqual([]);
  });
  it('lets a delivery in flight at close log nothing and read no count', async () => {
    const lines: string[] = [];
    let counted = 0;
    const answered = Promise.withResolvers<HerdrStatus>();
    const { herdr, client } = drivenHerdr('idle');
    const notifier = new HerdrNotifier(
      hintsWithBuilderIn('w1:p2'),
      { ...client, status: () => answered.promise },
      async () => {
        counted++;
        return { unread: 1, other: 0 };
      },
      (line) => {
        lines.push(line);
      },
    );
    const delivering = notifier.deliver(builder);

    notifier.close();
    answered.resolve('idle');
    await delivering;

    expect(counted).toBe(0);
    expect(herdr.prompts).toEqual([]);
    expect(lines).toEqual([]);
  });
  it('logs nothing for a Herdr call in flight that fails because of the close', async () => {
    const lines: string[] = [];
    const failed = Promise.withResolvers<HerdrStatus>();
    const { client } = drivenHerdr('idle');
    const notifier = new HerdrNotifier(
      hintsWithBuilderIn('w1:p2'),
      { ...client, status: () => failed.promise },
      async () => ({ unread: 1, other: 0 }),
      (line) => {
        lines.push(line);
      },
    );
    const delivering = notifier.deliver(builder);

    notifier.close();
    failed.reject(new Error('herdr pane.get: the client is closed'));
    await delivering;

    expect(lines).toEqual([]);
  });
  it('watches a pane again when news arrives during a later working turn', async () => {
    const { herdr, client } = drivenHerdr('working');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread: 1,
      other: 0,
    }));
    await notifier.deliver(builder);
    herdr.status = 'idle';
    await notifier.statusChanged('w1:p2', 'idle');

    herdr.status = 'working';
    await notifier.deliver(builder);

    expect(herdr.watches).toHaveLength(2);
    expect(herdr.watches[1]?.open).toBe(true);
  });
  it('wakes and logs only the agents of the pane a watch reports on', async () => {
    const lines: string[] = [];
    const { herdr, client } = drivenHerdr('working');
    const hints = hintsWithBuilderIn('w1:p2');
    hints.record('reviewer', new Headers({ 'Ripple-Herdr-Pane': 'w1:p3' }));
    const notifier = new HerdrNotifier(
      hints,
      client,
      async () => ({ unread: 1, other: 0 }),
      (line) => {
        lines.push(line);
      },
    );
    await notifier.deliver(builder);
    await notifier.deliver(AgentName.create('reviewer'));

    herdr.status = new Error('herdr pane.get: closed without an answer');
    herdr.watches[0]?.onSubscribed();
    await settle(() => lines.length > 0);
    herdr.status = 'idle';
    await notifier.statusChanged('w1:p2', 'idle');

    expect(lines).toEqual([
      'herdr wake for builder failed: herdr pane.get: closed without an answer',
    ]);
    expect(herdr.prompts).toEqual([pointer]);
  });
  it('types once per agent when two reports of the turn ending overlap', async () => {
    const { herdr, client } = drivenHerdr('working');
    const hints = hintsWithBuilderIn('w1:p2');
    hints.record('reviewer', new Headers({ 'Ripple-Herdr-Pane': 'w1:p2' }));
    const notifier = new HerdrNotifier(hints, client, async () => ({ unread: 1, other: 0 }));
    await notifier.deliver(builder);
    await notifier.deliver(AgentName.create('reviewer'));
    herdr.status = 'idle';

    await Promise.all([
      notifier.statusChanged('w1:p2', 'idle'),
      notifier.statusChanged('w1:p2', 'done'),
    ]);

    expect(herdr.prompts).toHaveLength(2);
  });
  it('keeps nothing pending once news finds the pane idle, so a later turn of the pane types nothing more for it', async () => {
    const { herdr, client } = drivenHerdr('working');
    const hints = hintsWithBuilderIn('w1:p2');
    hints.record('reviewer', new Headers({ 'Ripple-Herdr-Pane': 'w1:p2' }));
    const notifier = new HerdrNotifier(hints, client, async () => ({ unread: 1, other: 0 }));
    await notifier.deliver(builder);
    herdr.watches[0]?.onEnd();
    herdr.status = 'idle';
    await notifier.deliver(builder);
    herdr.status = 'working';
    await notifier.deliver(AgentName.create('reviewer'));

    herdr.status = 'idle';
    await notifier.statusChanged('w1:p2', 'idle');

    expect(herdr.prompts).toEqual([
      pointer,
      '<ripple>1 new message for reviewer. Call the ripple wait tool.</ripple>',
    ]);
  });
  it('watches a working pane once for all the news of its turn', async () => {
    const { herdr, client } = drivenHerdr('working');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread: 2,
      other: 0,
    }));

    await notifier.deliver(builder);
    await notifier.deliver(builder);

    expect(herdr.watches).toHaveLength(1);
  });
  it('keeps nothing pending when a wait took the news before the pane turned idle', async () => {
    const counted: string[] = [];
    const { herdr, client } = drivenHerdr('working');
    const hints = hintsWithBuilderIn('w1:p2');
    hints.record('reviewer', new Headers({ 'Ripple-Herdr-Pane': 'w1:p2' }));
    const notifier = new HerdrNotifier(hints, client, async (agent) => {
      counted.push(agent.value);
      return { unread: agent.value === 'builder' ? 0 : 1, other: 0 };
    });
    await notifier.deliver(builder);
    herdr.watches[0]?.onEnd();
    herdr.status = 'idle';
    await notifier.deliver(builder);
    herdr.status = 'working';
    await notifier.deliver(AgentName.create('reviewer'));

    herdr.status = 'idle';
    await notifier.statusChanged('w1:p2', 'idle');

    expect(counted).toEqual(['builder', 'reviewer']);
  });
  it('types news for an idle agent whose only news is an untold abandonment', async () => {
    const { herdr, client } = drivenHerdr('idle');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread: 0,
      other: 1,
    }));

    await notifier.deliver(builder);

    expect(herdr.prompts).toEqual([
      '<ripple>news for builder. Call the ripple wait tool.</ripple>',
    ]);
  });
  it('types news once when a working turn ends with only an untold abandonment left', async () => {
    const { herdr, client } = drivenHerdr('working');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => ({
      unread: 0,
      other: 1,
    }));
    await notifier.deliver(builder);

    herdr.status = 'idle';
    await notifier.statusChanged('w1:p2', 'idle');
    await notifier.statusChanged('w1:p2', 'idle');

    expect(herdr.prompts).toEqual([
      '<ripple>news for builder. Call the ripple wait tool.</ripple>',
    ]);
  });
});
