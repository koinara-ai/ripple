import type { NewsRequestEnd } from '@/messaging/application/ports/NewsRequests';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { logLine } from '@/shared/infrastructure/daemon/daemonLog';
import type { CountNews } from '@/wake/infrastructure/CountNews';
import type { NewsCount } from '@/wake/infrastructure/NewsCount';
import type { WakeRoute } from '@/wake/infrastructure/WakeRoute';

type OpenRequest = {
  end: (end: NewsRequestEnd) => void;
  // How it ended, once it has: answered with counts, or left with its news still to tell.
  ended: 'open' | 'answered' | 'left';
};

const noCount = (replaced: boolean): NewsRequestEnd => ({ news: null, replaced });

// Wakes an idle agent through a wake path inside its session, such as an OMP extension or a Claude
// Code hook, by answering the news request that path holds open (ADR 0044). Herdr's pending mark,
// for a request instead of a pane: news while no request is open marks the agent, and the next
// request is answered at once; an answer leaves no mark, so a pointer the agent ignored is not
// repeated. Marks and requests are in-memory adapter data, lost on a restart.
export class InSessionNotifier implements WakeRoute {
  private readonly requests = new Map<string, OpenRequest>();
  private readonly pending = new Set<string>();
  // Every agent that has opened a request: the route reaches it between its requests too, so news
  // during a turn is marked here and not routed elsewhere.
  private readonly known = new Set<string>();
  private closed = false;

  constructor(
    private readonly countNews: CountNews,
    private readonly log: (line: string) => void = logLine,
  ) {}

  // Registered before the mark is read, so news between the two answers this request.
  open(agent: AgentName, abort: AbortSignal): Promise<NewsRequestEnd> {
    // An abort that has already fired sends no event.
    if (this.closed || abort.aborted) {
      return Promise.resolve(noCount(false));
    }
    const { promise, resolve } = Promise.withResolvers<NewsRequestEnd>();
    const request: OpenRequest = { end: resolve, ended: 'open' };
    this.known.add(agent.value);
    const older = this.requests.get(agent.value);
    this.requests.set(agent.value, request);
    if (older !== undefined) {
      this.leave(older, noCount(true));
    }
    abort.addEventListener('abort', () => this.drop(agent, request));
    if (this.pending.delete(agent.value)) {
      void this.answer(agent, request);
    }
    return promise;
  }

  reaches(agent: AgentName): boolean {
    return this.known.has(agent.value);
  }

  notify(agent: AgentName): void {
    const request = this.requests.get(agent.value);
    if (request === undefined) {
      this.pending.add(agent.value);
      return;
    }
    void this.answer(agent, request);
  }

  // Its held request ends with no count, which the use case answers as a refused token, and its
  // mark goes: the route reaches it again only once it opens a request with a valid token.
  forget(agent: AgentName): void {
    this.known.delete(agent.value);
    this.pending.delete(agent.value);
    const request = this.requests.get(agent.value);
    // Left in the map: a left request answers nothing, and the next open replaces it.
    if (request !== undefined) {
      this.leave(request, noCount(false));
    }
  }

  // The request comes only as a tool call, with no hint.
  recordHint(_agentName: string, _headers: Headers): void {}

  recordToolCall(_agentName: string, _meta: Readonly<Record<string, unknown>>): void {}

  // Ends every open request with no count, before the store closes (ADR 0013).
  close(): void {
    this.closed = true;
    for (const request of this.requests.values()) {
      this.leave(request, noCount(false));
    }
    this.requests.clear();
  }

  private drop(agent: AgentName, request: OpenRequest): void {
    if (this.requests.get(agent.value) === request) {
      this.requests.delete(agent.value);
    }
    this.leave(request, noCount(false));
  }

  private leave(request: OpenRequest, end: NewsRequestEnd): void {
    if (request.ended === 'open') {
      request.ended = 'left';
      request.end(end);
    }
  }

  private async answer(agent: AgentName, request: OpenRequest): Promise<void> {
    let news: NewsCount;
    try {
      news = await this.countNews(agent);
    } catch (error) {
      this.log(
        `in-session wake for ${agent.value} failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return;
    }
    // Replaced or aborted while the counts were read: the news goes to the newer request, or waits
    // for the next one. Forgotten meanwhile: it marks nothing. Answered meanwhile: that answer told
    // it.
    if (request.ended === 'left') {
      if (this.known.has(agent.value)) {
        this.notify(agent);
      }
      return;
    }
    // Nothing left by now, as Herdr types nothing then (ADR 0022): keep holding.
    if (request.ended === 'answered' || news.unread + news.other === 0) {
      return;
    }
    request.ended = 'answered';
    this.requests.delete(agent.value);
    request.end({ news, replaced: false });
  }
}
