// Every third-party action a workflow uses must name a full commit SHA, since a tag can be moved to
// other code (issue #274). GitHub's own `actions/*` and local `./` actions are exempt.
const uses = /^\s*(?:-\s*)?uses:\s*["']?([^\s"'#]+)/;
const pinned = /@[0-9a-f]{40}$/;

const isThirdParty = (action: string): boolean =>
  !action.startsWith('./') && !action.startsWith('actions/');

export const actionPinProblems = (path: string, content: string): string[] =>
  content.split('\n').flatMap((line, index) => {
    const action = uses.exec(line)?.[1];
    if (action === undefined || !isThirdParty(action) || pinned.test(action)) {
      return [];
    }
    return [
      `${path}:${index + 1}: ${action} is a moving ref: pin a third-party action to a full commit SHA, with its version in a comment`,
    ];
  });
