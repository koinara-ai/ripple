import { Maybe } from '@/shared/domain/Maybe';
import type { DaemonAnswer } from '@/shared/infrastructure/cli/DaemonAnswer';
import type { DaemonClient } from '@/shared/infrastructure/cli/DaemonClient';

type PageReading = {
  parameters?: [string, string][];
  after?: Maybe<string>;
  signal?: AbortSignal | undefined;
};

// The operator sees the whole of a list: while an answer carries next_cursor, the next page is
// asked for at once, with the same parameters. A list starts after the message `after` names, or
// from its first message.
export const readEveryPage = async (
  daemonClient: DaemonClient,
  path: string,
  { parameters = [], after = Maybe.none(), signal }: PageReading = {},
): Promise<DaemonAnswer[]> => {
  const pageParameters = after.fold(
    () => parameters,
    (id): [string, string][] => [...parameters, ['cursor', id]],
  );
  const url = `${path}?${new URLSearchParams(pageParameters)}`;
  // Stryker disable next-line StringLiteral: tsc rejects it
  const answer = await daemonClient.send('GET', url, { signal });
  const page = answer.readObjects('messages');
  return answer.readOptionalText('next_cursor').fold(
    () => Promise.resolve(page),
    async (next) => [
      ...page,
      ...(await readEveryPage(daemonClient, path, {
        parameters,
        after: Maybe.some(next),
        signal,
      })),
    ],
  );
};
