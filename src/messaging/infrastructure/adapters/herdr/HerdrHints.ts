import { Maybe } from '@/shared/domain/Maybe';

export type HerdrHint = { pane: string; socket: Maybe<string> };

// Where each agent's session runs in Herdr, as its MCP requests report it (ADR 0022): adapter data,
// a delivery hint and never an address (ADR 0009). Kept in memory, since the next request after a
// restart reports it again.
export class HerdrHints {
  private readonly hints = new Map<string, HerdrHint>();

  record(agent: string, headers: Headers): void {
    const pane = headers.get('Ripple-Herdr-Pane');
    if (pane === null || pane === '') {
      return;
    }
    const socket = headers.get('Ripple-Herdr-Socket');
    this.hints.set(agent, {
      pane,
      socket: socket === '' ? Maybe.none() : Maybe.fromNullable(socket),
    });
  }

  hintFor(agent: string): Maybe<HerdrHint> {
    return Maybe.fromNullable(this.hints.get(agent));
  }
}
