import type { NewsCountDto } from '@/messaging/application/NewsCountDto';
import type { AgentName } from '@/messaging/domain/value-objects/AgentName';
import { Maybe } from '@/shared/domain/Maybe';

// The one line a notifier adapter delivers to wake an agent (ADR 0022, ADR 0028): the counts read
// when it is delivered, never a body, and the one action to take. It counts the unread messages,
// says only "news" when the news is all of another kind (ADR 0025), and is none when there is no
// news. Built here only, so that the adapters cannot drift apart.
export class NewsPointer {
  static textFor(agent: AgentName, { unread, other }: NewsCountDto): Maybe<string> {
    if (unread > 0) {
      return Maybe.some(
        `<ripple>${unread} new ${unread === 1 ? 'message' : 'messages'} for ${agent.value}. Call the ripple wait tool.</ripple>`,
      );
    }
    if (other > 0) {
      return Maybe.some(`<ripple>news for ${agent.value}. Call the ripple wait tool.</ripple>`);
    }
    return Maybe.none();
  }
}
