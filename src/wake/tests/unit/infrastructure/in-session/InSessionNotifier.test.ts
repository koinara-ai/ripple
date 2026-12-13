import { describe, expect, it } from 'bun:test';
import { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { InSessionNotifier } from '@/wake/infrastructure/adapters/in-session/InSessionNotifier';
import type { NewsCount } from '@/wake/infrastructure/NewsCount';

const builder = AgentName.create('builder');
const open = () => new AbortController().signal;

// A store whose count the test sets.
const countOf = (count: NewsCount) => {
  const news = { count, reads: 0 };
  const countNews = async () => {
    news.reads++;
    return news.count;
  };
  return { news, countNews };
};

// A store whose first count is read at once, and whose later counts wait until the test lets them.
const lateCounts = (count: NewsCount) => {
  const late = Promise.withResolvers<void>();
  let reads = 0;
  const countNews = async () => {
    reads++;
    if (reads > 1) {
      await late.promise;
    }
    return count;
  };
  return { countNews, release: late.resolve };
};

// Whether a request has ended by now, and how.
const endOf = async <T>(request: Promise<T>): Promise<T | 'held'> => {
  await Bun.sleep(5);
  return Promise.race([request, Promise.resolve('held' as const)]);
};

describe('The in-session notifier', () => {
  it('answers an open request with the counts when news arrives', async () => {
    const { countNews } = countOf({ unread: 2, other: 1 });
    const notifier = new InSessionNotifier(countNews);
    const request = notifier.open(builder, open());

    notifier.notify(builder);

    expect(await request).toEqual({ news: { unread: 2, other: 1 }, replaced: false });
  });

  it('answers the next request at once when news arrived while none was open', async () => {
    const { countNews } = countOf({ unread: 1, other: 0 });
    const notifier = new InSessionNotifier(countNews);

    notifier.notify(builder);
    const request = notifier.open(builder, open());

    expect(await request).toEqual({ news: { unread: 1, other: 0 }, replaced: false });
  });

  it('holds the request after an answer, so a pointer the agent ignored is not repeated', async () => {
    const { countNews } = countOf({ unread: 1, other: 0 });
    const notifier = new InSessionNotifier(countNews);
    const first = notifier.open(builder, open());
    notifier.notify(builder);
    await first;

    const second = notifier.open(builder, open());

    expect(await endOf(second)).toBe('held');
  });

  it('keeps holding when the counts are zero by the time it reads them, and clears the mark', async () => {
    const { news, countNews } = countOf({ unread: 0, other: 0 });
    const notifier = new InSessionNotifier(countNews);
    notifier.notify(builder);
    const request = notifier.open(builder, open());
    await endOf(request);
    news.count = { unread: 3, other: 0 };

    const later = notifier.open(builder, open());

    expect([await endOf(request), await endOf(later)]).toEqual([
      { news: null, replaced: true },
      'held',
    ]);
  });

  it('ends an older request of the same agent with no count when a newer one opens, and answers only the newer', async () => {
    const { news, countNews } = countOf({ unread: 1, other: 0 });
    const notifier = new InSessionNotifier(countNews);
    const older = notifier.open(builder, open());

    const newer = notifier.open(builder, open());
    notifier.notify(builder);

    expect([await older, await newer, news.reads]).toEqual([
      { news: null, replaced: true },
      { news: { unread: 1, other: 0 }, replaced: false },
      1,
    ]);
  });

  it('answers the newer request with news counted while it replaced the older one', async () => {
    const counted = Promise.withResolvers<NewsCount>();
    const notifier = new InSessionNotifier(() => counted.promise);
    const older = notifier.open(builder, open());
    notifier.notify(builder);

    const newer = notifier.open(builder, open());
    counted.resolve({ unread: 1, other: 0 });

    expect([await older, await newer]).toEqual([
      { news: null, replaced: true },
      { news: { unread: 1, other: 0 }, replaced: false },
    ]);
  });

  it('ends a request at once when its client aborts it, and keeps its news for the next one', async () => {
    const { news, countNews } = countOf({ unread: 1, other: 0 });
    const notifier = new InSessionNotifier(countNews);
    const client = new AbortController();
    const aborted = notifier.open(builder, client.signal);

    client.abort();
    notifier.notify(builder);
    await Bun.sleep(5);
    const readsWhileNoneOpen = news.reads;

    expect([await aborted, readsWhileNoneOpen, await notifier.open(builder, open())]).toEqual([
      { news: null, replaced: false },
      0,
      { news: { unread: 1, other: 0 }, replaced: false },
    ]);
  });

  it('ends a request already aborted when it opens, changing nothing', async () => {
    const { countNews } = countOf({ unread: 1, other: 0 });
    const notifier = new InSessionNotifier(countNews);
    const held = notifier.open(builder, open());

    const aborted = await notifier.open(builder, AbortSignal.abort());
    notifier.notify(builder);

    expect([aborted, await held]).toEqual([
      { news: null, replaced: false },
      { news: { unread: 1, other: 0 }, replaced: false },
    ]);
  });

  it('keeps the news for the next request when the client aborts while the counts are read', async () => {
    const counted = Promise.withResolvers<NewsCount>();
    const notifier = new InSessionNotifier(() => counted.promise);
    const client = new AbortController();
    void notifier.open(builder, client.signal);
    notifier.notify(builder);

    client.abort();
    counted.resolve({ unread: 1, other: 0 });

    expect(await notifier.open(builder, open())).toEqual({
      news: { unread: 1, other: 0 },
      replaced: false,
    });
  });

  it('answers once and leaves no mark when two news arrive while the counts are read', async () => {
    const { countNews } = countOf({ unread: 2, other: 0 });
    const notifier = new InSessionNotifier(countNews);
    const request = notifier.open(builder, open());

    notifier.notify(builder);
    notifier.notify(builder);

    expect([await request, await endOf(notifier.open(builder, open()))]).toEqual([
      { news: { unread: 2, other: 0 }, replaced: false },
      'held',
    ]);
  });

  it('marks news that arrives after an answer, for the next request', async () => {
    const { countNews } = countOf({ unread: 1, other: 1 });
    const notifier = new InSessionNotifier(countNews);
    const first = notifier.open(builder, open());
    notifier.notify(builder);
    await first;

    notifier.notify(builder);

    expect(await notifier.open(builder, open())).toEqual({
      news: { unread: 1, other: 1 },
      replaced: false,
    });
  });

  it('leaves a newer request open when a late count of an answered one comes in', async () => {
    const { countNews, release } = lateCounts({ unread: 1, other: 0 });
    const notifier = new InSessionNotifier(countNews);
    const answered = notifier.open(builder, open());
    notifier.notify(builder);
    notifier.notify(builder);
    await answered;
    const newer = notifier.open(builder, open());

    release();
    await Bun.sleep(5);
    notifier.notify(builder);

    expect(await endOf(newer)).toEqual({ news: { unread: 1, other: 0 }, replaced: false });
  });

  it('keeps no mark when the client of an answered request goes while a late count is read', async () => {
    const { countNews, release } = lateCounts({ unread: 1, other: 0 });
    const notifier = new InSessionNotifier(countNews);
    const client = new AbortController();
    const answered = notifier.open(builder, client.signal);
    notifier.notify(builder);
    notifier.notify(builder);
    await answered;

    client.abort();
    release();
    await Bun.sleep(5);

    expect(await endOf(notifier.open(builder, open()))).toBe('held');
  });

  it('reaches an agent only once it has opened a request, and still while none is open', async () => {
    const { countNews } = countOf({ unread: 1, other: 0 });
    const notifier = new InSessionNotifier(countNews);
    const before = notifier.reaches(builder);
    const request = notifier.open(builder, open());
    notifier.notify(builder);
    await request;

    expect([
      before,
      notifier.reaches(builder),
      notifier.reaches(AgentName.create('other')),
    ]).toEqual([false, true, false]);
  });

  it('ends every open request with no count on close, and every later one at once', async () => {
    const { countNews } = countOf({ unread: 1, other: 0 });
    const notifier = new InSessionNotifier(countNews);
    const request = notifier.open(builder, open());

    notifier.close();

    expect([await request, await notifier.open(builder, open())]).toEqual([
      { news: null, replaced: false },
      { news: null, replaced: false },
    ]);
  });

  it('reads no count for news after close', async () => {
    const { news, countNews } = countOf({ unread: 1, other: 0 });
    const notifier = new InSessionNotifier(countNews);
    void notifier.open(builder, open());
    notifier.close();

    notifier.notify(builder);
    await Bun.sleep(5);

    expect(news.reads).toBe(0);
  });

  it('logs a count it could not read and keeps holding the request', async () => {
    const lines: string[] = [];
    const notifier = new InSessionNotifier(
      () => Promise.reject(new Error('database is locked')),
      (line) => lines.push(line),
    );
    const request = notifier.open(builder, open());

    notifier.notify(builder);

    expect([await endOf(request), lines]).toEqual([
      'held',
      ['in-session wake for builder failed: database is locked'],
    ]);
  });
});
