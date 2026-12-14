import { Maybe } from '@/shared/domain/Maybe';

// The key under which OpenCode sends the session of every tool call it makes for a session.
const sessionKey = 'ai.opencode/sessionID';
// OpenCode's own form of a session id: it enters a URL path, so nothing else passes (ADR 0037).
const sessionForm = /^ses_[0-9A-Za-z_]{1,124}$/;

// The OpenCode session of each agent, as its tool calls report it (ADR 0037): adapter data, a
// delivery hint and never an address (ADR 0009). Kept in memory, since the next tool call after a
// restart reports it again. The latest tool call decides: one without a valid id clears the
// hint, and so does a rotation or a removal of the agent.
export class OpenCodeHints {
  private readonly sessions = new Map<string, string>();

  record(agent: string, meta: Readonly<Record<string, unknown>>): void {
    const session = meta[sessionKey];
    if (typeof session === 'string' && sessionForm.test(session)) {
      this.sessions.set(agent, session);
      return;
    }
    this.sessions.delete(agent);
  }

  forget(agent: string): void {
    this.sessions.delete(agent);
  }

  sessionFor(agent: string): Maybe<string> {
    return Maybe.fromNullable(this.sessions.get(agent));
  }
}
