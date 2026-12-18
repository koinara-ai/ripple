import { readFile } from 'node:fs/promises';
import { Maybe } from '@/shared/domain/Maybe';
import { isAgentTokenText } from '@/shared/domain/services/agentTokenFormat';
import { OperatorToken } from '@/shared/infrastructure/daemon/OperatorToken';
import { escapeControls } from '@/shared/infrastructure/escapeControls';
import { CommandFailure } from './CommandFailure';
import { DaemonAnswer } from './DaemonAnswer';
import { cannotReach, daemonUrl, didNotAnswer, notRippleBody } from './daemonMessages';

// The CLI reaches the daemon's operator API over HTTP with the operator token from the data
// directory and its own version (ADRs 0013, 0016, 0019). It turns transport failures into the
// operator's words; the daemon's refusals keep the daemon's message.

type HttpMethod = 'GET' | 'POST' | 'PUT';

const agentStatuses = ['active', 'removed'] as const;

// An agent as the operator lists it: its presence is what the daemon saw (ADR 0023).
export type AgentEntry = {
  name: string;
  status: (typeof agentStatuses)[number];
  lastSeenAt: Maybe<string>;
  waiting: boolean;
};

// Whether an agent is scoped, and its contacts in name order (ADR 0042).
export type AgentContacts = { scoped: boolean; contacts: string[] };

// What removing an agent did: the pending questions it abandoned.
export type AgentRemoval = { abandoned: number; rejected: number; alreadyRemoved: boolean };

// A question's state, and its answer once it has one.
export type QuestionState = { state: string; answer: Maybe<string> };

// A message without its body, as an inbox lists it.
export type MessageSummary = {
  id: string;
  sentAt: string;
  from: string;
  kind: string;
  state: string;
  conversation: string;
  question: Maybe<QuestionState>;
};

// A message an agent's search found: a summary with its recipient.
export type SearchMatch = MessageSummary & { to: string };

// A message with its body, as a conversation or the list of every message holds it.
export type MessageEntry = {
  id: string;
  kind: string;
  from: string;
  to: string;
  conversation: string;
  sentAt: string;
  body: string;
};

// One message as the operator inspects it: the message, and beside it what the daemon recorded.
export type InspectedMessage = MessageEntry & {
  replyTo: Maybe<string>;
  state: string;
  question: Maybe<QuestionState>;
  hook: Maybe<string>;
  reason: Maybe<string>;
  trust: Maybe<string>;
  senderBody: Maybe<string>;
  readAt: Maybe<string>;
  acknowledgedAt: Maybe<string>;
  idempotencyKey: Maybe<string>;
};

// A held message as the operator lists it, with the hook that held it and why (ADR 0025).
export type HeldMessage = MessageSummary & { to: string; hook: string; reason: string };

// A message that waits on someone: for `release`, held, with the hook that held it and why, or
// for its `answer`, a pending question (ADRs 0006, 0025).
export type WaitingMessage = MessageSummary & {
  to: string;
  waitsFor: string;
  hook: Maybe<string>;
  reason: Maybe<string>;
};

// A hook the daemon runs, as the operator lists it (ADR 0025).
export type HookEntry = {
  name: string;
  on: string;
  from: Maybe<string>;
  to: Maybe<string>;
  kind: Maybe<string>;
  decide: Maybe<string>;
  reason: Maybe<string>;
  rate: Maybe<{ messages: number; seconds: number }>;
  // A command hook's program, which always comes with its timeout, and at a gate its on_failure.
  command: Maybe<{ run: string[]; timeoutMs: number; onFailure: Maybe<string> }>;
  tellSender: boolean;
  isDefault: boolean;
};

// What a release or a reject did: the state after it, and the hook and reason of a new hold or of
// the hook that refused it on release.
export type HoldDecision = { state: string; hook: Maybe<string>; reason: Maybe<string> };

type PageReading = {
  parameters?: [string, string][];
  after?: Maybe<string>;
  signal?: AbortSignal | undefined;
};

const questionStateOf = (question: DaemonAnswer): QuestionState => ({
  state: question.readText('state'),
  answer: question.readOptionalText('answer'),
});

const summaryOf = (message: DaemonAnswer): MessageSummary => ({
  id: message.readText('id'),
  sentAt: message.readText('sent_at'),
  from: message.readText('from'),
  kind: message.readText('kind'),
  state: message.readText('state'),
  conversation: message.readText('conversation'),
  question: message.readOptionalObject('question').map(questionStateOf),
});

const heldMessageOf = (message: DaemonAnswer): HeldMessage => ({
  ...summaryOf(message),
  to: message.readText('to'),
  hook: message.readText('hook'),
  reason: message.readText('reason'),
});

const waitingMessageOf = (message: DaemonAnswer): WaitingMessage => ({
  ...summaryOf(message),
  to: message.readText('to'),
  waitsFor: message.readText('waits_for'),
  hook: message.readOptionalText('hook'),
  reason: message.readOptionalText('reason'),
});

const holdDecisionOf = (answer: DaemonAnswer): HoldDecision => ({
  state: answer.readText('state'),
  hook: answer.readOptionalText('hook'),
  reason: answer.readOptionalText('reason'),
});

const searchMatchOf = (message: DaemonAnswer): SearchMatch => ({
  ...summaryOf(message),
  to: message.readText('to'),
});

const entryOf = (message: DaemonAnswer): MessageEntry => ({
  id: message.readText('id'),
  kind: message.readText('kind'),
  from: message.readText('from'),
  to: message.readText('to'),
  conversation: message.readText('conversation'),
  sentAt: message.readText('sent_at'),
  body: message.readLines('body'),
});

const inspectedMessageOf = (answer: DaemonAnswer): InspectedMessage => {
  const message = answer.readObject('message');
  return {
    ...entryOf(message),
    ...summaryOf(message),
    replyTo: message.readOptionalText('reply_to'),
    hook: answer.readOptionalText('hook'),
    reason: answer.readOptionalText('reason'),
    trust: message.readOptionalText('trust'),
    senderBody: answer.readOptionalLines('sender_body'),
    readAt: answer.readOptionalText('read_at'),
    acknowledgedAt: answer.readOptionalText('acknowledged_at'),
    idempotencyKey: answer.readOptionalText('idempotency_key'),
  };
};

// A request with a signal stops when it aborts, whether the daemon answers or not.
type RequestOptions = {
  body?: Record<string, unknown>;
  signal?: AbortSignal | undefined;
  timeoutSeconds?: number;
};

// What stops a request: the caller's signal, and the client's own timeout.
type Stops = { caller: AbortSignal | undefined; timeout: AbortSignal; seconds: number };

// A release runs the remaining deliver hooks, up to 45 s in all (ADR 0025).
const releaseTimeoutSeconds = 60;

export class DaemonClient {
  constructor(
    private readonly dataDirectory: string,
    private readonly port: number,
    private readonly version: string,
    // Every operator request is local and quick: a daemon that has not answered by then is hung.
    private readonly timeoutSeconds = 10,
  ) {}

  async addAgent(name: string): Promise<string> {
    const answer = await this.send('POST', '/operator/agents', { body: { name } });
    return answer.readMatching('token', isAgentTokenText);
  }

  async rotateAgent(name: string): Promise<string> {
    const answer = await this.send('POST', this.agentPath(name, 'rotate'));
    return answer.readMatching('token', isAgentTokenText);
  }

  async removeAgent(name: string): Promise<AgentRemoval> {
    const answer = await this.send('POST', this.agentPath(name, 'remove'));
    return {
      abandoned: answer.readNumber('abandoned'),
      rejected: answer.readNumber('rejected'),
      alreadyRemoved: answer.readBoolean('already_removed'),
    };
  }

  // Both answer whether the agent is scoped, and its contacts, as the daemon holds them after the call (ADR 0042).
  async setContacts(name: string, contacts: string[]): Promise<AgentContacts> {
    return this.contactsOf(
      await this.send('PUT', this.agentPath(name, 'contacts'), { body: { contacts } }),
    );
  }

  async showContacts(name: string): Promise<AgentContacts> {
    // Stryker disable next-line StringLiteral: tsc rejects it
    const answer = await this.send('GET', this.agentPath(name, 'contacts'));
    return this.contactsOf(answer);
  }

  async listAgents(): Promise<AgentEntry[]> {
    const path = '/operator/agents';
    // Stryker disable next-line StringLiteral: tsc rejects it
    const answer = await this.send('GET', path);
    return answer.readObjects('agents').map((agent) => ({
      name: agent.readText('name'),
      status: agent.readOneOf('status', [...agentStatuses]),
      lastSeenAt: agent.readOptionalText('last_seen_at'),
      waiting: agent.readBoolean('waiting'),
    }));
  }

  listInbox(agent: string): Promise<MessageSummary[]> {
    return this.readEveryPage(this.agentPath(agent, 'inbox'), summaryOf);
  }

  // Every match, newest first; the daemon judges the criteria (ADR 0027).
  search(agent: string, criteria: [string, string][]): Promise<SearchMatch[]> {
    return this.readEveryPage(this.agentPath(agent, 'search'), searchMatchOf, {
      parameters: criteria,
    });
  }

  async showMessage(id: string): Promise<InspectedMessage> {
    const path = `/operator/messages/${encodeURIComponent(id)}`;
    // Stryker disable next-line StringLiteral: tsc rejects it
    const answer = await this.send('GET', path);
    return inspectedMessageOf(answer);
  }

  // Oldest first, as the daemon pages a conversation.
  listConversation(id: string): Promise<MessageEntry[]> {
    return this.readEveryPage(`/operator/conversations/${encodeURIComponent(id)}`, entryOf);
  }

  lastMessages(count: number, signal: AbortSignal): Promise<MessageEntry[]> {
    return this.readEveryPage('/operator/messages', entryOf, {
      parameters: [['last', String(count)]],
      signal,
    });
  }

  // Every message after the one the cursor names, or from the first.
  messagesAfter(cursor: Maybe<string>, signal: AbortSignal): Promise<MessageEntry[]> {
    return this.readEveryPage('/operator/messages', entryOf, { after: cursor, signal });
  }

  // Every held message, oldest first, as the daemon pages them (ADR 0025).
  listHolds(): Promise<HeldMessage[]> {
    return this.readEveryPage('/operator/holds', heldMessageOf);
  }

  // Every held message and pending question, oldest first, as the daemon pages them.
  listWaiting(): Promise<WaitingMessage[]> {
    return this.readEveryPage('/operator/waiting', waitingMessageOf);
  }

  async releaseHold(id: string): Promise<HoldDecision> {
    return holdDecisionOf(
      await this.send('POST', `/operator/holds/${encodeURIComponent(id)}/release`, {
        timeoutSeconds: releaseTimeoutSeconds,
      }),
    );
  }

  async listHooks(): Promise<HookEntry[]> {
    // Stryker disable next-line StringLiteral: tsc rejects it
    const answer = await this.send('GET', '/operator/hooks');
    return answer.readObjects('hooks').map((hook) => {
      const command = hook.readOptionalTexts('run').map((run) => ({
        run,
        timeoutMs: hook.readNumber('timeout_ms'),
        // Absent for an audit hook, which has none (ADR 0025).
        onFailure: hook.readOptionalText('on_failure'),
      }));
      return {
        name: hook.readText('name'),
        on: hook.readText('on'),
        from: hook.readOptionalText('from'),
        to: hook.readOptionalText('to'),
        kind: hook.readOptionalText('kind'),
        // A hook runs a program or decides itself: one without either is no hook Ripple serves.
        decide: command.isSome() ? Maybe.none<string>() : Maybe.some(hook.readText('decide')),
        reason: hook.readOptionalText('reason'),
        rate: hook.readOptionalObject('rate').map((rate) => ({
          messages: rate.readNumber('messages'),
          seconds: rate.readNumber('seconds'),
        })),
        command,
        tellSender: hook.readBoolean('tell_sender'),
        isDefault: hook.readBoolean('default'),
      };
    });
  }

  async rejectHold(id: string): Promise<void> {
    await this.send('POST', `/operator/holds/${encodeURIComponent(id)}/reject`);
  }

  baseUrl(): string {
    return daemonUrl(this.port);
  }

  private async send(
    method: HttpMethod,
    path: string,
    options: RequestOptions = {},
  ): Promise<DaemonAnswer> {
    const operatorToken = await this.readTokenIfRecordedForThisPort();
    const seconds = options.timeoutSeconds ?? this.timeoutSeconds;
    const timeout = AbortSignal.timeout(seconds * 1000);
    const stops = { caller: options.signal, timeout, seconds };
    const response = await this.request(method, path, operatorToken, options.body, stops);
    const answer: unknown = await response.json().catch((error: unknown) => {
      this.rethrowIfStopped(error, stops);
      return undefined;
    });
    if (!DaemonAnswer.isObject(answer)) {
      throw this.notRippleBody(response.status);
    }
    this.refuseOnError(response.status, answer);
    if (!response.ok) {
      throw this.notRippleBody(response.status);
    }
    return new DaemonAnswer(answer, { baseUrl: this.baseUrl(), status: response.status });
  }

  // The operator sees the whole of a list: while an answer carries next_cursor, the next page is
  // asked for at once, with the same parameters. A list starts after the message `after` names, or
  // from its first message.
  private async readEveryPage<Item>(
    path: string,
    readItem: (message: DaemonAnswer) => Item,
    { parameters = [], after = Maybe.none(), signal }: PageReading = {},
  ): Promise<Item[]> {
    const pageParameters = after.fold(
      () => parameters,
      (id): [string, string][] => [...parameters, ['cursor', id]],
    );
    const url = `${path}?${new URLSearchParams(pageParameters)}`;
    // Stryker disable next-line StringLiteral: tsc rejects it
    const answer = await this.send('GET', url, { signal });
    const page = answer.readObjects('messages').map(readItem);
    return answer.readOptionalText('next_cursor').fold(
      () => Promise.resolve(page),
      async (next) => [
        ...page,
        ...(await this.readEveryPage(path, readItem, {
          parameters,
          after: Maybe.some(next),
          signal,
        })),
      ],
    );
  }

  private contactsOf(answer: DaemonAnswer): AgentContacts {
    return { scoped: answer.readBoolean('scoped'), contacts: answer.readTexts('contacts') };
  }

  private agentPath(
    name: string,
    route: 'rotate' | 'remove' | 'inbox' | 'search' | 'contacts',
  ): string {
    return `/operator/agents/${encodeURIComponent(name)}/${route}`;
  }

  private notRippleBody(status: number): CommandFailure {
    return notRippleBody(this.baseUrl(), status);
  }

  // ADR 0016: the token goes only to the port its daemon recorded beside it, read with it at once.
  private async readTokenIfRecordedForThisPort(): Promise<string> {
    const { token, port: recorded } = OperatorToken.parseFile(await this.readOperatorTokenFile());
    if (recorded.isNone()) {
      throw new CommandFailure(
        `The Ripple daemon on ${this.dataDirectory} did not record its port: nothing was sent. Restart the daemon with this binary: stop ripple serve, then start it again.`,
        1,
      );
    }
    const port = recorded.getOrThrow();
    if (port !== this.port) {
      // A daemon cannot be restarted on port 0 and keep it, so that advice is left out.
      const restart = this.port === 0 ? '' : `, or restart the daemon on port ${this.port}`;
      throw new CommandFailure(
        `The Ripple daemon on ${this.dataDirectory} started on port ${port}, not ${this.port}: nothing was sent. Set RIPPLE_PORT=${port}${restart}.`,
        1,
      );
    }
    return token;
  }

  private async readOperatorTokenFile(): Promise<string> {
    const path = OperatorToken.pathIn(this.dataDirectory);
    try {
      return await readFile(path, 'utf8');
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        throw new CommandFailure(
          `No Ripple daemon is running on ${this.dataDirectory}. Start it with ripple serve, or set RIPPLE_DATA_DIR to its data directory.`,
          3,
        );
      }
      throw new CommandFailure(
        `Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`,
        1,
      );
    }
  }

  private async request(
    method: HttpMethod,
    path: string,
    operatorToken: string,
    body: Record<string, unknown> | undefined,
    stops: Stops,
  ): Promise<Response> {
    try {
      return await fetch(`${this.baseUrl()}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${operatorToken}`,
          'ripple-version': this.version,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: stops.caller ? AbortSignal.any([stops.caller, stops.timeout]) : stops.timeout,
        // Bun's fetch honours any proxy environment variable even for 127.0.0.1: the daemon is reached directly.
        proxy: false,
        // A new connection each time: a reused one stays with whoever accepted it, whatever the file says.
        keepalive: false,
        // Never printed, whatever BUN_CONFIG_VERBOSE_FETCH says: the request carries the operator token.
        // Stryker disable next-line BooleanLiteral: Bun prints natively, which a spy on process.stderr cannot see (measured); the daemon e2e "prints no request" kills it by hand mutant
        verbose: false,
      });
    } catch (error) {
      this.rethrowIfStopped(error, stops);
      throw cannotReach(this.baseUrl());
    }
  }

  // The caller's abort stays an abort; the client's own timeout is a hung daemon.
  private rethrowIfStopped(error: unknown, { caller, timeout, seconds }: Stops): void {
    if (caller?.aborted) {
      throw error;
    }
    if (timeout.aborted) {
      throw didNotAnswer(this.baseUrl(), seconds);
    }
  }

  private refuseOnError(status: number, answer: Record<string, unknown>): void {
    if (status === 401) {
      throw new CommandFailure(
        `The Ripple daemon at ${this.baseUrl()} refused the operator token from ${this.dataDirectory}. It runs on another data directory: set RIPPLE_DATA_DIR and RIPPLE_PORT to match it.`,
        1,
      );
    }
    const { error } = answer;
    if (!DaemonAnswer.isObject(error)) {
      return;
    }
    if (error.code === 'version_mismatch') {
      throw new CommandFailure(
        `This ripple is ${this.version}, but the daemon at ${this.baseUrl()} runs ${escapeControls(String(error.daemon))}. Restart the daemon with this binary: stop ripple serve, then start it again.`,
        1,
      );
    }
    throw new CommandFailure(escapeControls(String(error.message)), 1);
  }
}
