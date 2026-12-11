import { Maybe } from '@/shared/domain/Maybe';

export type HerdrHint = { pane: string; socket: Maybe<string> };

export class HerdrHints {
  private latest: Maybe<HerdrHint> = Maybe.none();

  record(_agent: string, headers: Headers): void {
    this.latest = Maybe.some({
      pane: headers.get('Ripple-Herdr-Pane') ?? '',
      socket: Maybe.fromNullable(headers.get('Ripple-Herdr-Socket')),
    });
  }

  hintFor(_agent: string): Maybe<HerdrHint> {
    return this.latest;
  }
}
