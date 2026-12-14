import { Maybe } from '@/shared/domain/Maybe';
import { herdrHeaders } from './herdrHeaders';

export type HerdrHint = { pane: string; socket: Maybe<string> };

// Where each agent's session runs in Herdr, as its MCP requests report it (ADR 0022): adapter data,
// a delivery hint and never an address (ADR 0009). Kept in memory, since the next request after a
// restart reports it again. The latest request decides: one without a pane clears the hint,
// and so does a rotation or a removal of the agent.
export class HerdrHints {
  private readonly hints = new Map<string, HerdrHint>();

  record(agent: string, headers: Headers): void {
    const pane = headers.get(herdrHeaders.pane);
    if (pane === null || pane === '') {
      this.hints.delete(agent);
      return;
    }
    const socket = headers.get(herdrHeaders.socket);
    this.hints.set(agent, {
      pane,
      socket: socket === '' ? Maybe.none() : Maybe.fromNullable(socket),
    });
  }

  forget(agent: string): void {
    this.hints.delete(agent);
  }

  hintFor(agent: string): Maybe<HerdrHint> {
    return Maybe.fromNullable(this.hints.get(agent));
  }
}
