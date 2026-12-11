import { Maybe } from '@/shared/domain/Maybe';

export type HerdrHint = { pane: string; socket: Maybe<string> };

export class HerdrHints {
  private latest: Maybe<HerdrHint> = Maybe.none();

  record(_agent: string, headers: Headers): void {
    const pane = headers.get('Ripple-Herdr-Pane');
    if (pane === null || pane === '') {
      return;
    }
    const socket = headers.get('Ripple-Herdr-Socket');
    this.latest = Maybe.some({
      pane,
      socket: socket === '' ? Maybe.none() : Maybe.fromNullable(socket),
    });
  }

  hintFor(_agent: string): Maybe<HerdrHint> {
    return this.latest;
  }
}
