// A self-hosted runner and the CI_RUNNER variable (issues #384 and #390): while either exists, a
// fork's pull request could name the runner's label in its own workflow file and run on it.
import { type Listing, listed } from './actions';
import type { Answer } from './github';
import { type Item, judged } from './report';

export type Runner = { id: number; name: string };

// `pages` are GET /actions/runners as `gh api --paginate --slurp` answers it; `variable` is
// GET /actions/variables/CI_RUNNER, absent only on a 404.
export const runnerItem = (
  pages: Listing<'runners', Runner>[],
  variable: Answer<unknown>,
): Item => {
  const { items, unread } = listed('the runners', 'runners', pages);
  return judged('No self-hosted runner or CI_RUNNER variable remains', [
    ...items.map(({ name }) => `the self-hosted runner ${name} is registered: remove it`),
    ...(variable.present ? ['the CI_RUNNER variable exists: delete it'] : []),
    ...unread,
  ]);
};
