import { describe, expect, it } from 'bun:test';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { ClaudeCodeHints } from '@/wake/infrastructure/adapters/claude-code/ClaudeCodeHints';
import type { ClaudeCodeInbox } from '@/wake/infrastructure/adapters/claude-code/ClaudeCodeInbox';
import { ClaudeCodeNotifier } from '@/wake/infrastructure/adapters/claude-code/ClaudeCodeNotifier';

const builder = AgentName.create('builder');

const recordingInbox = () => {
  const posts: { socket: string; text: string }[] = [];
  // duringSend runs inside a post, before the route is asked whether it still wants it.
  const state = { closed: false, duringSend: () => {} };
  const inbox: ClaudeCodeInbox = {
    post: async (socket, text, wanted) => {
      state.duringSend();
      if (!wanted()) {
        return;
      }
      posts.push({ socket, text });
    },
    close: () => {
      state.closed = true;
    },
  };
  return { inbox, posts, state };
};

const settle = async (condition: () => boolean) => {
  for (let attempt = 0; attempt < 100 && !condition(); attempt++) {
    await Bun.sleep(1);
  }
};

const failingInbox = (cause: () => string) => {
  const inbox: ClaudeCodeInbox = {
    post: async () => {
      throw new Error(cause());
    },
    close: () => undefined,
  };
  return inbox;
};

const hintsWithBuilderAt = (socket: string) => {
  const hints = new ClaudeCodeHints();
  hints.record('builder', new Headers({ 'Ripple-Claude-Code-Socket': socket }));
  return hints;
};

describe('The Claude Code notifier', () => {
  it('reaches an agent whose latest request reported a socket, and no other', () => {
    const notifier = new ClaudeCodeNotifier(
      new ClaudeCodeHints(),
      recordingInbox().inbox,
      async () => ({ unread: 1, other: 0 }),
    );

    notifier.recordHint('builder', new Headers({ 'Ripple-Claude-Code-Socket': '/tmp/cc/41.sock' }));

    expect([notifier.reaches(builder), notifier.reaches(AgentName.create('reviewer'))]).toEqual([
      true,
      false,
    ]);
  });

  it("keeps an agent's socket when a tool call reports its metadata", () => {
    const notifier = new ClaudeCodeNotifier(
      new ClaudeCodeHints(),
      recordingInbox().inbox,
      async () => ({ unread: 1, other: 0 }),
    );
    notifier.recordHint('builder', new Headers({ 'Ripple-Claude-Code-Socket': '/tmp/cc/41.sock' }));

    notifier.recordToolCall('builder', {});

    expect(notifier.reaches(builder)).toBe(true);
  });

  it("posts a pointer to the news to the agent's inbox socket", async () => {
    const claude = recordingInbox();
    const notifier = new ClaudeCodeNotifier(
      hintsWithBuilderAt('/tmp/cc-socks/41.sock'),
      claude.inbox,
      async () => ({ unread: 1, other: 0 }),
    );

    await notifier.deliver(builder);

    expect(claude.posts).toEqual([
      {
        socket: '/tmp/cc-socks/41.sock',
        text: '<ripple>1 new message for builder. Call the ripple wait tool.</ripple>',
      },
    ]);
  });
  it('counts every unread message in the pointer', async () => {
    const claude = recordingInbox();
    const notifier = new ClaudeCodeNotifier(
      hintsWithBuilderAt('/tmp/cc-socks/41.sock'),
      claude.inbox,
      async () => ({ unread: 3, other: 0 }),
    );

    await notifier.deliver(builder);

    expect(claude.posts.map(({ text }) => text)).toEqual([
      '<ripple>3 new messages for builder. Call the ripple wait tool.</ripple>',
    ]);
  });
  it('posts news for an agent whose only news is an untold abandonment', async () => {
    const claude = recordingInbox();
    const notifier = new ClaudeCodeNotifier(
      hintsWithBuilderAt('/tmp/cc-socks/41.sock'),
      claude.inbox,
      async () => ({ unread: 0, other: 1 }),
    );

    await notifier.deliver(builder);

    expect(claude.posts.map(({ text }) => text)).toEqual([
      '<ripple>news for builder. Call the ripple wait tool.</ripple>',
    ]);
  });
  it('posts and logs nothing when a wait has already taken the news', async () => {
    const lines: string[] = [];
    const claude = recordingInbox();
    const notifier = new ClaudeCodeNotifier(
      hintsWithBuilderAt('/tmp/cc-socks/41.sock'),
      claude.inbox,
      async () => ({ unread: 0, other: 0 }),
      (line) => {
        lines.push(line);
      },
    );

    await notifier.deliver(builder);

    expect(claude.posts).toEqual([]);
    expect(lines).toEqual([]);
  });
  it('posts nothing for an agent whose session sent no inbox socket', async () => {
    const claude = recordingInbox();
    let counted = false;
    const notifier = new ClaudeCodeNotifier(new ClaudeCodeHints(), claude.inbox, async () => {
      counted = true;
      return { unread: 2, other: 0 };
    });

    await notifier.deliver(builder);

    expect(claude.posts).toEqual([]);
    expect(counted).toBe(false);
  });
  it('logs a failed post instead of throwing', async () => {
    const lines: string[] = [];
    const notifier = new ClaudeCodeNotifier(
      hintsWithBuilderAt('/tmp/cc-socks/41.sock'),
      failingInbox(() => 'connect ENOENT /tmp/cc-socks/41.sock'),
      async () => ({ unread: 2, other: 0 }),
      (line) => {
        lines.push(line);
      },
    );

    await notifier.deliver(builder);

    expect(lines).toEqual([
      'claude-code wake for builder failed: connect ENOENT /tmp/cc-socks/41.sock',
    ]);
  });
  it('logs the same failure once per agent, and a new cause again', async () => {
    const lines: string[] = [];
    let cause = 'connect ENOENT /tmp/cc-socks/41.sock';
    const notifier = new ClaudeCodeNotifier(
      hintsWithBuilderAt('/tmp/cc-socks/41.sock'),
      failingInbox(() => cause),
      async () => ({ unread: 2, other: 0 }),
      (line) => {
        lines.push(line);
      },
    );

    await notifier.deliver(builder);
    await notifier.deliver(builder);
    cause = 'timed out after 2000 ms';
    await notifier.deliver(builder);

    expect(lines).toEqual([
      'claude-code wake for builder failed: connect ENOENT /tmp/cc-socks/41.sock',
      'claude-code wake for builder failed: timed out after 2000 ms',
    ]);
  });
  it('logs the same failure of two agents once for each', async () => {
    const lines: string[] = [];
    const hints = hintsWithBuilderAt('/tmp/cc-socks/41.sock');
    hints.record('reviewer', new Headers({ 'Ripple-Claude-Code-Socket': '/tmp/cc-socks/42.sock' }));
    const notifier = new ClaudeCodeNotifier(
      hints,
      failingInbox(() => 'timed out after 2000 ms'),
      async () => ({ unread: 2, other: 0 }),
      (line) => {
        lines.push(line);
      },
    );

    await notifier.deliver(builder);
    await notifier.deliver(AgentName.create('reviewer'));

    expect(lines).toEqual([
      'claude-code wake for builder failed: timed out after 2000 ms',
      'claude-code wake for reviewer failed: timed out after 2000 ms',
    ]);
  });
  it('logs a failure again after a post has succeeded in between', async () => {
    const lines: string[] = [];
    let reachable = false;
    const flaky: ClaudeCodeInbox = {
      post: async () => {
        if (!reachable) {
          throw new Error('connect ECONNREFUSED /tmp/cc-socks/41.sock');
        }
      },
      close: () => undefined,
    };
    const notifier = new ClaudeCodeNotifier(
      hintsWithBuilderAt('/tmp/cc-socks/41.sock'),
      flaky,
      async () => ({ unread: 2, other: 0 }),
      (line) => {
        lines.push(line);
      },
    );

    await notifier.deliver(builder);
    reachable = true;
    await notifier.deliver(builder);
    reachable = false;
    await notifier.deliver(builder);

    expect(lines).toEqual([
      'claude-code wake for builder failed: connect ECONNREFUSED /tmp/cc-socks/41.sock',
      'claude-code wake for builder failed: connect ECONNREFUSED /tmp/cc-socks/41.sock',
    ]);
  });
  it('starts the post in the background when notified', async () => {
    let started = false;
    const hanging: ClaudeCodeInbox = {
      post: () => {
        started = true;
        return new Promise(() => undefined);
      },
      close: () => undefined,
    };
    const notifier = new ClaudeCodeNotifier(
      hintsWithBuilderAt('/tmp/cc-socks/41.sock'),
      hanging,
      async () => ({ unread: 1, other: 0 }),
    );

    notifier.notify(builder);
    await settle(() => started);

    expect(started).toBe(true);
  });
  it('logs a failure to count the news, and never throws from notify', async () => {
    const lines: string[] = [];
    const claude = recordingInbox();
    const notifier = new ClaudeCodeNotifier(
      hintsWithBuilderAt('/tmp/cc-socks/41.sock'),
      claude.inbox,
      async () => {
        throw new Error('database is locked');
      },
      (line) => {
        lines.push(line);
      },
    );

    notifier.notify(builder);
    await settle(() => lines.length === 1);

    expect(lines).toEqual(['claude-code wake for builder failed: database is locked']);
    expect(claude.posts).toEqual([]);
  });
  it('ends every inbox connection when it closes', () => {
    const claude = recordingInbox();
    const notifier = new ClaudeCodeNotifier(
      hintsWithBuilderAt('/tmp/cc-socks/41.sock'),
      claude.inbox,
      async () => ({ unread: 1, other: 0 }),
    );

    notifier.close();

    expect(claude.state.closed).toBe(true);
  });
  it('counts and posts nothing for news after close', async () => {
    const claude = recordingInbox();
    let counted = false;
    const notifier = new ClaudeCodeNotifier(
      hintsWithBuilderAt('/tmp/cc-socks/41.sock'),
      claude.inbox,
      async () => {
        counted = true;
        return { unread: 1, other: 0 };
      },
    );
    notifier.close();

    await notifier.deliver(builder);

    expect(counted).toBe(false);
    expect(claude.posts).toEqual([]);
  });
  it('posts nothing for a count in flight at close', async () => {
    const lines: string[] = [];
    const claude = recordingInbox();
    const counting = Promise.withResolvers<{ unread: number; other: number }>();
    const notifier = new ClaudeCodeNotifier(
      hintsWithBuilderAt('/tmp/cc-socks/41.sock'),
      claude.inbox,
      () => counting.promise,
      (line) => {
        lines.push(line);
      },
    );
    const delivering = notifier.deliver(builder);
    notifier.close();
    counting.resolve({ unread: 1, other: 0 });
    await delivering;

    expect(claude.posts).toEqual([]);
    expect(lines).toEqual([]);
  });
  it('logs nothing for a count that fails after close', async () => {
    const lines: string[] = [];
    const counting = Promise.withResolvers<{ unread: number; other: number }>();
    const notifier = new ClaudeCodeNotifier(
      hintsWithBuilderAt('/tmp/cc-socks/41.sock'),
      recordingInbox().inbox,
      () => counting.promise,
      (line) => {
        lines.push(line);
      },
    );
    const delivering = notifier.deliver(builder);
    notifier.close();
    counting.reject(new Error('the database is closed'));
    await delivering;

    expect(lines).toEqual([]);
  });
  it('logs nothing for a post that fails after close', async () => {
    const lines: string[] = [];
    const posting = Promise.withResolvers<void>();
    let started = false;
    const inbox: ClaudeCodeInbox = {
      post: () => {
        started = true;
        return posting.promise;
      },
      close: () => posting.reject(new Error('the inbox is closed')),
    };
    const notifier = new ClaudeCodeNotifier(
      hintsWithBuilderAt('/tmp/cc-socks/41.sock'),
      inbox,
      async () => ({ unread: 1, other: 0 }),
      (line) => {
        lines.push(line);
      },
    );
    const delivering = notifier.deliver(builder);
    await settle(() => started);

    notifier.close();
    await delivering;

    expect(lines).toEqual([]);
  });
});

// A rotation or a removal of the agent forgets it (Notifier.forget): one operation at the route,
// which NewsService reports for either. One row per state the route can hold for the agent; after
// the forget, news counts, posts and logs nothing.
describe('The Claude Code notifier forgetting an agent', () => {
  it.each([
    ['nothing', () => new ClaudeCodeHints()],
    ['a socket', () => hintsWithBuilderAt('/run/old.sock')],
  ])('holding %s, then news reaches nothing', async (_state, hintsOf) => {
    const { inbox, posts } = recordingInbox();
    const lines: string[] = [];
    let counts = 0;
    const notifier = new ClaudeCodeNotifier(
      hintsOf(),
      inbox,
      async () => {
        counts++;
        return { unread: 1, other: 0 };
      },
      (line) => {
        lines.push(line);
      },
    );

    notifier.forget(builder);
    await notifier.deliver(builder);

    expect({ reaches: notifier.reaches(builder), counts, posts, lines }).toEqual({
      reaches: false,
      counts: 0,
      posts: [],
      lines: [],
    });
  });

  it('reaches the agent again once its next request records a socket', async () => {
    const { inbox, posts } = recordingInbox();
    const notifier = new ClaudeCodeNotifier(
      hintsWithBuilderAt('/run/old.sock'),
      inbox,
      async () => ({
        unread: 1,
        other: 0,
      }),
    );
    notifier.forget(builder);

    notifier.recordHint('builder', new Headers({ 'Ripple-Claude-Code-Socket': '/run/new.sock' }));
    await notifier.deliver(builder);

    expect(posts.map(({ socket }) => socket)).toEqual(['/run/new.sock']);
  });

  it('posts and logs nothing when it forgets the agent while it reads its counts', async () => {
    const { inbox, posts } = recordingInbox();
    const lines: string[] = [];
    let notifier: ClaudeCodeNotifier | undefined;
    notifier = new ClaudeCodeNotifier(
      hintsWithBuilderAt('/run/old.sock'),
      inbox,
      async (agent) => {
        notifier?.forget(agent);
        return { unread: 1, other: 0 };
      },
      (line) => {
        lines.push(line);
      },
    );

    await notifier.deliver(builder);

    expect({ posts, lines }).toEqual({ posts: [], lines: [] });
  });

  it('posts nothing when it forgets the agent during the post', async () => {
    const { inbox, posts, state } = recordingInbox();
    const notifier = new ClaudeCodeNotifier(
      hintsWithBuilderAt('/run/old.sock'),
      inbox,
      async () => ({
        unread: 1,
        other: 0,
      }),
    );
    state.duringSend = () => notifier.forget(builder);

    await notifier.deliver(builder);

    expect(posts).toEqual([]);
  });

  it('posts nothing to the old socket when a newer request names another during the post', async () => {
    const { inbox, posts, state } = recordingInbox();
    const notifier = new ClaudeCodeNotifier(
      hintsWithBuilderAt('/run/old.sock'),
      inbox,
      async () => ({
        unread: 1,
        other: 0,
      }),
    );
    state.duringSend = () =>
      notifier.recordHint('builder', new Headers({ 'Ripple-Claude-Code-Socket': '/run/new.sock' }));

    await notifier.deliver(builder);

    expect(posts).toEqual([]);
  });
});
