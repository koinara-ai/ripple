import { describe, expect, it } from 'bun:test';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import type {
  HerdrClient,
  HerdrStatus,
} from '@/messaging/infrastructure/adapters/herdr/HerdrClient';
import { HerdrHints } from '@/messaging/infrastructure/adapters/herdr/HerdrHints';
import { HerdrNotifier } from '@/messaging/infrastructure/adapters/herdr/HerdrNotifier';

const builder = AgentName.create('builder');
const noWatch = () => () => undefined;

const settle = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 100 && !condition(); attempt++) {
    await Bun.sleep(1);
  }
};

const herdrReporting = (status: HerdrStatus) => {
  const prompts: { pane: string; text: string }[] = [];
  const client: HerdrClient = {
    status: async () => status,
    watch: noWatch,
    prompt: async (hint, text) => {
      prompts.push({ pane: hint.pane, text });
    },
  };
  return { client, prompts };
};

const hintsWithBuilderIn = (pane: string) => {
  const hints = new HerdrHints();
  hints.record('builder', new Headers({ 'Ripple-Herdr-Pane': pane }));
  return hints;
};

describe('The Herdr notifier', () => {
  it('types a pointer to the news into the pane of an idle agent', async () => {
    const herdr = herdrReporting('idle');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), herdr.client, async () => 2);

    await notifier.deliver(builder);

    expect(herdr.prompts).toEqual([
      {
        pane: 'w1:p2',
        text: '<ripple>2 new messages for builder. Call the ripple wait tool.</ripple>',
      },
    ]);
  });
  it('types nothing into a pane that is blocked on a person, working or unknown', async () => {
    for (const status of ['blocked', 'working', 'unknown'] satisfies HerdrStatus[]) {
      const herdr = herdrReporting(status);
      const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), herdr.client, async () => 2);

      await notifier.deliver(builder);

      expect(herdr.prompts).toEqual([]);
    }
  });
  it('types into a pane whose turn is done, which Herdr reports as idle and not yet seen', async () => {
    const herdr = herdrReporting('done');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), herdr.client, async () => 2);

    await notifier.deliver(builder);

    expect(herdr.prompts).toHaveLength(1);
  });
  it('types nothing for an agent whose session is not in Herdr', async () => {
    const herdr = herdrReporting('idle');
    const notifier = new HerdrNotifier(new HerdrHints(), herdr.client, async () => 2);

    await notifier.deliver(builder);

    expect(herdr.prompts).toEqual([]);
  });
  it('types nothing when a wait has already taken the news', async () => {
    const herdr = herdrReporting('idle');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), herdr.client, async () => 0);

    await notifier.deliver(builder);

    expect(herdr.prompts).toEqual([]);
  });
  it('says message in the singular for one', async () => {
    const herdr = herdrReporting('idle');
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), herdr.client, async () => 1);

    await notifier.deliver(builder);

    expect(herdr.prompts[0]?.text).toBe(
      '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>',
    );
  });
  it('logs a Herdr failure instead of throwing', async () => {
    const lines: string[] = [];
    const unreachable: HerdrClient = {
      status: async () => {
        throw new Error('connect ENOENT herdr.sock');
      },
      watch: noWatch,
      prompt: async () => undefined,
    };
    const notifier = new HerdrNotifier(
      hintsWithBuilderIn('w1:p2'),
      unreachable,
      async () => 2,
      (line) => {
        lines.push(line);
      },
    );

    await notifier.deliver(builder);

    expect(lines).toEqual(['herdr wake for builder failed: connect ENOENT herdr.sock']);
  });
  it('types the pointer once the pane of a working agent turns idle', async () => {
    let status: HerdrStatus = 'working';
    const prompts: string[] = [];
    const client: HerdrClient = {
      status: async () => status,
      watch: noWatch,
      prompt: async (_hint, text) => {
        prompts.push(text);
      },
    };
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => 2);
    await notifier.deliver(builder);
    expect(prompts).toEqual([]);

    status = 'idle';
    await notifier.statusChanged('w1:p2', 'idle');

    expect(prompts).toEqual([
      '<ripple>2 new messages for builder. Call the ripple wait tool.</ripple>',
    ]);
  });
  it('keeps a working agent pending through a blocked turn, and types once when the pane turns idle', async () => {
    let status: HerdrStatus = 'working';
    const prompts: string[] = [];
    const client: HerdrClient = {
      status: async () => status,
      watch: noWatch,
      prompt: async (_hint, text) => {
        prompts.push(text);
      },
    };
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => 1);
    await notifier.deliver(builder);

    status = 'blocked';
    await notifier.statusChanged('w1:p2', 'blocked');
    status = 'idle';
    await notifier.statusChanged('w1:p2', 'idle');
    await notifier.statusChanged('w1:p2', 'idle');

    expect(prompts).toHaveLength(1);
  });

  it('types nothing when the pane of a pending agent turns idle after a wait took the news', async () => {
    let status: HerdrStatus = 'working';
    let unread = 2;
    const herdrPrompts: string[] = [];
    const client: HerdrClient = {
      status: async () => status,
      watch: noWatch,
      prompt: async (_hint, text) => {
        herdrPrompts.push(text);
      },
    };
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => unread);
    await notifier.deliver(builder);

    unread = 0;
    status = 'idle';
    await notifier.statusChanged('w1:p2', 'idle');

    expect(herdrPrompts).toEqual([]);
  });
  it('logs the same failure once per agent', async () => {
    const lines: string[] = [];
    const unreachable: HerdrClient = {
      status: async () => {
        throw new Error('connect ENOENT herdr.sock');
      },
      watch: noWatch,
      prompt: async () => undefined,
    };
    const notifier = new HerdrNotifier(
      hintsWithBuilderIn('w1:p2'),
      unreachable,
      async () => 2,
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
    let reachable = false;
    const flaky: HerdrClient = {
      status: async () => {
        if (!reachable) {
          throw new Error('connect ENOENT herdr.sock');
        }
        return 'idle';
      },
      watch: noWatch,
      prompt: async () => undefined,
    };
    const notifier = new HerdrNotifier(
      hintsWithBuilderIn('w1:p2'),
      flaky,
      async () => 2,
      (line) => {
        lines.push(line);
      },
    );

    await notifier.deliver(builder);
    reachable = true;
    await notifier.deliver(builder);
    reachable = false;
    await notifier.deliver(builder);

    expect(lines).toHaveLength(2);
  });
  it('announces news to an idle pane once, whatever the pane reports after the pointer', async () => {
    let status: HerdrStatus = 'idle';
    const prompts: string[] = [];
    const client: HerdrClient = {
      status: async () => status,
      watch: noWatch,
      prompt: async (_hint, text) => {
        prompts.push(text);
      },
    };
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => 1);

    notifier.notify(builder);
    await settle(() => prompts.length === 1);
    status = 'done';
    await notifier.statusChanged('w1:p2', 'done');
    status = 'idle';
    await notifier.statusChanged('w1:p2', 'idle');

    expect(prompts).toEqual([
      '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>',
    ]);
  });
  it('announces news to a working pane once, when its turn reports done and then idle', async () => {
    let status: HerdrStatus = 'working';
    let report: (status: HerdrStatus) => void = () => undefined;
    const prompts: string[] = [];
    const client: HerdrClient = {
      status: async () => status,
      watch: (_hint, onStatus) => {
        report = onStatus;
        return () => undefined;
      },
      prompt: async (_hint, text) => {
        prompts.push(text);
      },
    };
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => 1);
    await notifier.deliver(builder);

    status = 'done';
    report('done');
    status = 'idle';
    report('idle');
    await settle(() => prompts.length > 1);

    expect(prompts).toEqual([
      '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>',
    ]);
  });
  it('watches the pane of a working agent and wakes it once Herdr reports the turn over', async () => {
    let status: HerdrStatus = 'working';
    let report: (status: HerdrStatus) => void = () => undefined;
    let watching = false;
    const prompts: string[] = [];
    const client: HerdrClient = {
      status: async () => status,
      watch: (_hint, onStatus) => {
        watching = true;
        report = onStatus;
        return () => {
          watching = false;
        };
      },
      prompt: async (_hint, text) => {
        prompts.push(text);
      },
    };
    const notifier = new HerdrNotifier(hintsWithBuilderIn('w1:p2'), client, async () => 1);
    await notifier.deliver(builder);
    expect(watching).toBe(true);

    status = 'idle';
    report('idle');
    await settle(() => prompts.length === 1);

    expect(prompts).toEqual([
      '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>',
    ]);
    expect(watching).toBe(false);
  });
});
