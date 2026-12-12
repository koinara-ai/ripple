import { describe, expect, it } from 'bun:test';
import { createHash } from 'node:crypto';
import {
  commitMessageDocuments,
  crossRepositoryReferences,
  editHistories,
  heldNumbers,
  hiddenReason,
  movedOutReferences,
  namedRepositories,
  pullRequestNumbers,
  releaseTitleDocuments,
  servingRefsNeeded,
  shownText,
  tagMessageDocuments,
  textAction,
  textDocuments,
  textFindings,
  textItem,
  textSources,
  titleDocuments,
  titleDocumentsOf,
} from '../../go-public/shown-text';

describe('crossRepositoryReferences', () => {
  it('finds a repository linked through www.github.com', () => {
    const text = 'See https://www.github.com/acme/plans/issues/2.';

    const references = crossRepositoryReferences(text, 'ada/ripple');

    expect(references).toEqual(['acme/plans']);
  });

  it("ignores GitHub's own pages, which no owner holds", () => {
    const pages = [
      'users/ada',
      'search/code',
      'new/import',
      'explore/x',
      'issues/assigned',
      'pulls/review-requested',
      'codespaces/new',
    ];
    const text = pages.map((page) => `https://github.com/${page}`).join(' ');

    const references = crossRepositoryReferences(text, 'ada/ripple');

    expect(references).toEqual([]);
  });

  it('finds a repository by owner/name#n', () => {
    const text = 'Follows acme/plans#4.';

    const references = crossRepositoryReferences(text, 'ada/ripple');

    expect(references).toEqual(['acme/plans']);
  });

  it('finds a repository by its link, without .git or a closing dot', () => {
    const text = 'Cloned from https://github.com/acme/tools.git.';

    const references = crossRepositoryReferences(text, 'ada/ripple');

    expect(references).toEqual(['acme/tools']);
  });

  it('names each repository once, whatever its case', () => {
    const text = 'acme/plans#4, acme/plans#9 and https://github.com/Acme/Plans/issues/2';

    const references = crossRepositoryReferences(text, 'ada/ripple');

    expect(references).toEqual(['acme/plans']);
  });

  it('ignores this repository', () => {
    const text = 'ada/ripple#12 and https://github.com/ada/ripple/pull/3';

    const references = crossRepositoryReferences(text, 'ada/ripple');

    expect(references).toEqual([]);
  });

  it('ignores the API host and paths deeper than owner/name', () => {
    const text = 'https://api.github.com/repos/x/y and docs/adr/x#1';

    const references = crossRepositoryReferences(text, 'ada/ripple');

    expect(references).toEqual([]);
  });

  it('ignores this repository when its name has capitals', () => {
    const references = crossRepositoryReferences('Ada/Ripple#3', 'ada/ripple');

    expect(references).toEqual([]);
  });

  it('ignores links to pasted attachments', () => {
    const references = crossRepositoryReferences(
      'https://github.com/user-attachments/assets/abc',
      'ada/ripple',
    );

    expect(references).toEqual([]);
  });

  it("ignores an organisation's page", () => {
    const references = crossRepositoryReferences(
      'https://github.com/orgs/acme/projects',
      'ada/ripple',
    );

    expect(references).toEqual([]);
  });

  it('ignores this repository when GitHub spells its name with capitals', () => {
    const references = crossRepositoryReferences('ada/ripple#3', 'Ada/Ripple');

    expect(references).toEqual([]);
  });
});

describe('movedOutReferences', () => {
  const held = new Set([1, 2, 107, 109, 120]);

  it('flags a #number this repository holds neither as an issue nor as a pull request', () => {
    const text = 'Fixes #108, after #107 and (#109).';

    const moved = movedOutReferences(text, 'ada/ripple', held);

    expect(moved).toEqual([108]);
  });

  it("flags a link to one of this repository's issues it no longer holds", () => {
    const text = 'Also https://github.com/ada/ripple/issues/96.';

    const moved = movedOutReferences(text, 'ada/ripple', held);

    expect(moved).toEqual([96]);
  });

  it('flags a number cited bare in parentheses, alone or in a list', () => {
    const text = 'Payments come later (108), as do relays (2, 113); step (1) stays.';

    const moved = movedOutReferences(text, 'ada/ripple', held);

    expect(moved).toEqual([108, 113]);
  });

  it('ignores a number glued to a word, such as page#12', () => {
    const moved = movedOutReferences('page#12', 'ada/ripple', held);

    expect(moved).toEqual([]);
  });

  it('ignores an anchor after a slash', () => {
    const moved = movedOutReferences('https://x.example/#77', 'ada/ripple', held);

    expect(moved).toEqual([]);
  });

  it('ignores an HTML entity', () => {
    const moved = movedOutReferences('&#39;', 'ada/ripple', held);

    expect(moved).toEqual([]);
  });

  it('ignores a number after another hash', () => {
    const moved = movedOutReferences('##7', 'ada/ripple', held);

    expect(moved).toEqual([]);
  });

  it('ignores a number after a dot', () => {
    const moved = movedOutReferences('x.#9', 'ada/ripple', held);

    expect(moved).toEqual([]);
  });

  it('ignores a number after a hyphen', () => {
    const moved = movedOutReferences('item-#11', 'ada/ripple', held);

    expect(moved).toEqual([]);
  });

  it('ignores a colour that starts with digits', () => {
    const moved = movedOutReferences('#5fa', 'ada/ripple', held);

    expect(moved).toEqual([]);
  });

  it('ignores a colour of zeros', () => {
    const moved = movedOutReferences('#000000', 'ada/ripple', held);

    expect(moved).toEqual([]);
  });

  it('ignores a number above the highest one held, such as a colour', () => {
    const moved = movedOutReferences('#123456', 'ada/ripple', held);

    expect(moved).toEqual([]);
  });

  it("ignores another repository's issue", () => {
    const moved = movedOutReferences('acme/tools#5', 'ada/ripple', held);

    expect(moved).toEqual([]);
  });

  it('flags nothing when the repository holds no number', () => {
    const text = 'See #3.';

    const moved = movedOutReferences(text, 'ada/ripple', new Set());

    expect(moved).toEqual([]);
  });

  it('flags a number cited twice once', () => {
    const moved = movedOutReferences('#108 and again #108', 'ada/ripple', held);

    expect(moved).toEqual([108]);
  });

  it("flags a link to this repository's moved-out issue whatever its case", () => {
    const moved = movedOutReferences('https://github.com/Ada/Ripple/issues/96', 'ada/ripple', held);

    expect(moved).toEqual([96]);
  });
});

// A fictional private repository, held by its hash as the audit holds the real one.
const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

describe('textFindings', () => {
  it('reports a leak in a file no shown text matches, by its file name', () => {
    const scan = {
      documents: [],
      leaks: [{ file: 'stray.md', rule: 'ripple-agent-token' }],
      hidden: new Map<string, string>(),
      held: new Set<number>(),
      repository: 'ada/ripple',
    };

    const findings = textFindings(scan);

    expect(findings).toEqual([
      {
        problem:
          'secret or personal data (ripple-agent-token) in stray.md, which no shown text matches',
      },
    ]);
  });

  const url = 'https://github.com/ada/ripple/issues/1';
  const current = {
    file: 'issue-1.md',
    url,
    text: 'See acme/plans#2 and acme/tools#3.',
    shown: { as: 'current text' as const },
  };
  const revision = {
    file: 'issue-1.rev-2.md',
    url,
    text: 'Moved: #5.',
    shown: { as: 'revision' as const, number: 2 },
  };
  const nothing = {
    leaks: [],
    hidden: new Map<string, string>(),
    held: new Set([1, 9]),
    repository: 'ada/ripple',
  };

  it('ties a leak to the text written to its file', () => {
    const scan = {
      ...nothing,
      documents: [current],
      leaks: [{ file: 'issue-1.md', rule: 'personal-email' }],
    };

    const findings = textFindings(scan);

    expect(findings).toEqual([
      { problem: 'secret or personal data (personal-email)', document: current },
    ]);
  });

  it('names a hidden repository a text cites, and only a hidden one', () => {
    const scan = { ...nothing, documents: [current], hidden: new Map([['acme/plans', 'private']]) };

    const findings = textFindings(scan);

    expect(findings).toEqual([
      { problem: 'names acme/plans, which the public cannot see (private)', document: current },
    ]);
  });

  it('reports a text that names a private repository, never the name itself', () => {
    const named = { ...current, text: 'Tracked in acme-vault#4.' };
    const scan = { ...nothing, documents: [named], privateHash: sha256('acme-vault') };

    const findings = textFindings(scan);

    expect(findings).toEqual([{ problem: 'names a private repository', document: named }]);
  });

  it('names a moved-out number a text cites', () => {
    const scan = { ...nothing, documents: [revision] };

    const findings = textFindings(scan);

    expect(findings).toEqual([
      { problem: 'cites #5, which this repository no longer holds', document: revision },
    ]);
  });
});

describe('shownText', () => {
  const edits = new Map([['N1', [{ text: 'old', deletedAt: null }]]]);
  const item = {
    id: 7,
    node_id: 'N1',
    html_url: 'https://github.com/ada/ripple/issues/1#c',
    body: null,
  };

  it('names an issue or a pull request by its number', () => {
    const text = shownText('pull', { ...item, number: 12 }, edits);

    expect(text).toEqual({
      kind: 'pull',
      id: '12',
      url: item.html_url,
      body: '',
      edits: [{ text: 'old', deletedAt: null }],
    });
  });

  it('names a comment, a review or a release by its id', () => {
    const text = shownText('issuecomment', item, new Map());

    expect(text).toEqual({
      kind: 'issuecomment',
      id: '7',
      url: item.html_url,
      body: '',
      edits: [],
    });
  });
});

describe('textDocuments', () => {
  const url = 'https://github.com/ada/ripple/issues/1#issuecomment-7';
  const comment = (edits: { text: string | null; deletedAt: string | null }[]) => ({
    kind: 'issuecomment' as const,
    id: '7',
    url,
    body: 'third',
    edits,
  });

  it('keeps the current text', () => {
    const documents = textDocuments(comment([]));

    expect(documents).toEqual([
      { file: 'issuecomment-7.md', url, text: 'third', shown: { as: 'current text' } },
    ]);
  });

  it('keeps an earlier revision by its place in the edit history', () => {
    const documents = textDocuments(
      comment([
        { text: 'third', deletedAt: null },
        { text: 'first', deletedAt: null },
      ]),
    );

    expect(documents[1]).toEqual({
      file: 'issuecomment-7.rev-2.md',
      url,
      text: 'first',
      shown: { as: 'revision', number: 2 },
    });
  });

  it('skips a deleted revision', () => {
    const documents = textDocuments(
      comment([{ text: 'second', deletedAt: '2026-12-01T00:00:00Z' }]),
    );

    expect(documents).toHaveLength(1);
  });

  it('skips a revision equal to the current text', () => {
    const documents = textDocuments(comment([{ text: 'third', deletedAt: null }]));

    expect(documents).toHaveLength(1);
  });

  it('skips a revision GitHub answers without its text', () => {
    const documents = textDocuments(comment([{ text: null, deletedAt: null }]));

    expect(documents).toHaveLength(1);
  });
});

describe('titleDocuments', () => {
  const url = 'https://github.com/ada/ripple/pull/9';

  it('keeps the current title', () => {
    const documents = titleDocuments({
      kind: 'pull',
      id: '9',
      url,
      title: 'chore: now',
      earlier: [],
    });

    expect(documents).toEqual([
      { file: 'title-pull-9.md', url, text: 'chore: now', shown: { as: 'current text' } },
    ]);
  });

  it('keeps each earlier title the timeline still shows', () => {
    const documents = titleDocuments({
      kind: 'pull',
      id: '9',
      url,
      title: 'chore: now',
      earlier: ['wip'],
    });

    expect(documents[1]).toEqual({
      file: 'title-pull-9.earlier-1.md',
      url,
      text: 'wip',
      shown: { as: 'earlier title' },
    });
  });
});

describe('commitMessageDocuments', () => {
  it('writes each commit message as a text, shown with its commit', () => {
    const [a, b] = ['a'.repeat(40), 'b'.repeat(40)];
    const log = `${a}\0chore: one\n\nbody\n\x1e\n${b}\0fix: two\n\x1e\n`;

    const documents = commitMessageDocuments(log);

    expect(documents).toEqual([
      {
        file: `commit-${a}.md`,
        url: `commit ${a}`,
        text: 'chore: one\n\nbody\n',
        shown: { as: 'message', commit: a },
      },
      {
        file: `commit-${b}.md`,
        url: `commit ${b}`,
        text: 'fix: two\n',
        shown: { as: 'message', commit: b },
      },
    ]);
  });
});

describe('tagMessageDocuments', () => {
  it('writes the message of each annotated tag, shown by its tag', () => {
    const [tag, commit] = ['t'.repeat(40), 'c'.repeat(40)];
    const refs = `tag\0${tag}\0refs/tags/v1.0.0\0Release 1.0.0\n\x1e\ncommit\0${commit}\0refs/tags/light\0\x1e\n`;

    const documents = tagMessageDocuments(refs);

    expect(documents).toEqual([
      {
        file: `tag-${tag}.md`,
        url: 'tag v1.0.0',
        text: 'Release 1.0.0\n',
        shown: { as: 'message', commit: tag, refs: ['refs/tags/v1.0.0'] },
      },
    ]);
  });

  it('writes a tag named with a slash as one file', () => {
    const tag = 't'.repeat(40);

    const [document] = tagMessageDocuments(`tag\0${tag}\0refs/tags/release/1.0\0Release\n\x1e\n`);

    expect(document?.file).toBe(`tag-${tag}.md`);
  });
});

describe('textAction', () => {
  const url = 'https://github.com/ada/ripple/pull/9';

  it('edits the current text', () => {
    const action = textAction({ file: 'pull-9.md', url, text: '', shown: { as: 'current text' } });

    expect(action).toBe(`${url} (current text): edit the text`);
  });

  it('deletes a revision from the edit history', () => {
    const action = textAction({
      file: 'pull-9.rev-2.md',
      url,
      text: '',
      shown: { as: 'revision', number: 2 },
    });

    expect(action).toBe(
      `${url} (revision 2 of its edit history): delete this revision from the edit history in the web UI`,
    );
  });

  it('leaves an earlier title to GitHub Support, since the timeline keeps it', () => {
    const action = textAction({
      file: 'title-pull-9.earlier-1.md',
      url,
      text: '',
      shown: { as: 'earlier title' },
    });

    expect(action).toBe(
      `${url} (an earlier title the timeline shows): ask GitHub Support to remove it`,
    );
  });

  it('acts on a message by the refs that serve its commit', () => {
    const commit = 'c'.repeat(40);
    const document = {
      file: `commit-${commit}.md`,
      url: `commit ${commit}`,
      text: '',
      shown: { as: 'message' as const, commit },
    };

    const action = textAction(document, ['refs/heads/main']);

    expect(action).toBe(`commit ${commit}: rewrite history: refs/heads/main serve it`);
  });

  it('acts on a tag message by its own tag', () => {
    const tag = 't'.repeat(40);
    const shown = { as: 'message' as const, commit: tag, refs: ['refs/tags/v1.0.0'] };

    const action = textAction({ file: 'tag-v1.0.0.md', url: 'tag v1.0.0', text: '', shown });

    expect(action).toBe('tag v1.0.0: rewrite history: refs/tags/v1.0.0 serve it');
  });
});

describe('textItem', () => {
  const url = 'https://github.com/ada/ripple/pull/9';
  const current = { file: 'pull-9.md', url, text: '', shown: { as: 'current text' as const } };
  const revision = {
    file: 'pull-9.rev-2.md',
    url,
    text: '',
    shown: { as: 'revision' as const, number: 2 },
  };

  it('passes, counting what was scanned, when no text holds a finding', () => {
    const item = textItem([], [current, revision]);

    expect(item).toEqual({
      title: 'The text GitHub shows holds no secret, personal data or private reference',
      status: 'PASS',
      details: ['2 texts scanned: 1 current text, 1 revision'],
    });
  });

  it('fails with each problem where it is shown', () => {
    const findings = [
      { problem: 'cites #108, which this repository no longer holds', document: revision },
    ];

    const item = textItem(findings, [revision]);

    expect(item.details[0]).toBe(
      `cites #108, which this repository no longer holds: ${url} (revision 2 of its edit history): delete this revision from the edit history in the web UI`,
    );
  });

  it('acts on a finding in a message by the refs found to serve it', () => {
    const commit = 'c'.repeat(40);
    const message = {
      file: `commit-${commit}.md`,
      url: `commit ${commit}`,
      text: '',
      shown: { as: 'message' as const, commit },
    };
    const findings = [
      { problem: 'secret or personal data (x)', document: message, refs: ['refs/pull/3/head'] },
    ];

    const item = textItem(findings, [message]);

    expect(item.details[0]).toBe(
      `secret or personal data (x): commit ${commit}: ask GitHub Support to purge ${commit}, served by refs/pull/3/head`,
    );
  });
});

describe('hiddenReason', () => {
  it('reads a repository GitHub does not find as hidden: not found', () => {
    const reason = hiddenReason({ present: false });

    expect(reason).toBe('not found');
  });

  it('reads a private repository as hidden: private', () => {
    const reason = hiddenReason({ present: true, body: { private: true } });

    expect(reason).toBe('private');
  });

  it('reads a public repository as not hidden', () => {
    const reason = hiddenReason({ present: true, body: { private: false } });

    expect(reason).toBeUndefined();
  });
});

describe('namedRepositories', () => {
  it('names each other repository once across all texts, to look each up once', () => {
    const shown = { as: 'current text' as const };
    const documents = [
      { file: 'a.md', url: '', text: 'acme/plans#1', shown },
      { file: 'b.md', url: '', text: 'acme/plans#2 and ada/ripple#3', shown },
    ];

    const names = namedRepositories(documents, 'ada/ripple');

    expect(names).toEqual(['acme/plans']);
  });
});

describe('heldNumbers', () => {
  it('holds the number of every issue and pull request', () => {
    const issues = [{ number: 1 }, { number: 2, pull_request: {} }];

    const held = heldNumbers(issues);

    expect(held).toEqual(new Set([1, 2]));
  });
});

describe('textSources', () => {
  const text = (id: number) => ({ id, node_id: `N${id}`, html_url: '', body: '' });

  it('splits issues from pull requests, and names the kind of each list', () => {
    const issue = { ...text(1), number: 1 };
    const pull = { ...text(2), number: 2, pull_request: {} };
    const lists = {
      issueComments: [text(3)],
      reviews: [text(4)],
      reviewComments: [text(5)],
      commitComments: [text(6)],
    };

    const sources = textSources({ issues: [issue, pull], ...lists });

    expect(sources).toEqual([
      ['issue', [issue]],
      ['pull', [pull]],
      ['issuecomment', [text(3)]],
      ['review', [text(4)]],
      ['reviewcomment', [text(5)]],
      ['commitcomment', [text(6)]],
    ]);
  });
});

describe('titleDocumentsOf', () => {
  it('reads the earlier titles from each timeline', () => {
    const timeline = {
      number: 9,
      title: 'now',
      url: 'u',
      renames: { nodes: [{ previousTitle: 'wip' }, {}] },
    };

    const documents = titleDocumentsOf('pull', [timeline]);

    expect(documents.map(({ text }) => text)).toEqual(['now', 'wip']);
  });
});

describe('releaseTitleDocuments', () => {
  it("writes each release's name as its title", () => {
    const [document] = releaseTitleDocuments([{ id: 3, html_url: 'u', name: 'v1.0.0' }]);

    expect(document).toEqual({
      file: 'title-release-3.md',
      url: 'u',
      text: 'v1.0.0',
      shown: { as: 'current text' },
    });
  });

  it('writes an empty title for a release with no name', () => {
    const [document] = releaseTitleDocuments([{ id: 3, html_url: 'u', name: null }]);

    expect(document?.text).toBe('');
  });
});

describe('servingRefsNeeded', () => {
  const commit = 'c'.repeat(40);
  const message = (refs?: string[]) => ({
    file: '',
    url: '',
    text: '',
    shown: refs ? { as: 'message' as const, commit, refs } : { as: 'message' as const, commit },
  });

  it("looks up the refs that serve a commit message's commit", () => {
    const needed = servingRefsNeeded({ problem: '', document: message() });

    expect(needed).toBe(commit);
  });

  it('looks up nothing for a tag message, which names its own ref', () => {
    const needed = servingRefsNeeded({ problem: '', document: message(['refs/tags/v1']) });

    expect(needed).toBeUndefined();
  });

  it('looks up nothing for a text that is not a message', () => {
    const document = { file: '', url: '', text: '', shown: { as: 'current text' as const } };

    const needed = servingRefsNeeded({ problem: '', document });

    expect(needed).toBeUndefined();
  });
});

describe('editHistories', () => {
  const node = (hasNextPage: boolean) => ({
    id: 'N1',
    url: 'https://github.com/ada/ripple/issues/1',
    userContentEdits: { pageInfo: { hasNextPage }, nodes: [{ diff: 'old', deletedAt: null }] },
  });

  it('maps each node to its revisions', () => {
    const { edits } = editHistories([node(false)]);

    expect(edits).toEqual(new Map([['N1', [{ text: 'old', deletedAt: null }]]]));
  });

  it('names an edit history GitHub has more of than the audit read', () => {
    const { unread } = editHistories([node(true)]);

    expect(unread).toEqual([
      'the edit history of https://github.com/ada/ripple/issues/1 has more entries than the audit read',
    ]);
  });

  it('refuses a node GitHub did not answer, rather than skip its history', () => {
    const histories = () => editHistories([null]);

    expect(histories).toThrow('GitHub answered no node for an edit history');
  });
});

describe('pullRequestNumbers', () => {
  it('names the pull requests among the issues, whose reviews the audit reads', () => {
    const numbers = pullRequestNumbers([{ number: 1 }, { number: 2, pull_request: {} }]);

    expect(numbers).toEqual([2]);
  });
});
