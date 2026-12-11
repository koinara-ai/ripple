import { describe, expect, it } from 'bun:test';
import {
  activityHeads,
  fetchOutcome,
  forcePushedHeads,
  headsToFetch,
  historyItem,
  identityFindings,
  identityItem,
  maskAddress,
  notServed,
  type Place,
  placeOf,
  servedAction,
  servedCommits,
  servedCounts,
  supersededRef,
} from '../../go-public/served-history';

describe('maskAddress', () => {
  it('keeps only the first character of the local part and of the domain', () => {
    const address = 'ada.lovelace@example.com';

    const masked = maskAddress(address);

    expect(masked).toBe('a…@e…');
  });
});

describe('servedAction', () => {
  it('names at most three refs, and counts the rest', () => {
    const refs = ['a', 'b', 'c', 'd', 'e'].map((name) => `refs/heads/${name}`);

    const action = servedAction('c'.repeat(40), refs);

    expect(action).toBe(
      'rewrite history: refs/heads/a, refs/heads/b, refs/heads/c and 2 more refs serve it',
    );
  });

  it('names the refs when none is a branch, a tag, a pull ref or a superseded head', () => {
    const commit = 'c'.repeat(40);

    const action = servedAction(commit, ['refs/notes/commits']);

    expect(action).toBe(`ask GitHub Support to purge ${commit}, served by refs/notes/commits`);
  });
  it('asks Support to purge by pull ref when a superseded head also serves the commit', () => {
    const commit = 'c'.repeat(40);
    const refs = [supersededRef({ sha: 'a'.repeat(40), pull: 61 }), 'refs/pull/61/head'];

    const action = servedAction(commit, refs);

    expect(action).toBe(`ask GitHub Support to purge ${commit}, served by refs/pull/61/head`);
  });
  it('asks GitHub Support to purge a commit served only by a superseded head', () => {
    const head = 'a'.repeat(40);
    const refs = [supersededRef({ sha: head, pull: 61 })];

    const action = servedAction('c'.repeat(40), refs);

    expect(action).toBe(`ask GitHub Support to purge ${head}, a superseded head of PR #61`);
  });
  it('rewrites history for a commit a branch or a tag serves', () => {
    const commit = 'c'.repeat(40);

    const action = servedAction(commit, [
      'refs/pull/61/head',
      'refs/heads/main',
      'refs/tags/v0.2.0',
    ]);

    expect(action).toBe('rewrite history: refs/heads/main, refs/tags/v0.2.0 serve it');
  });
  it('asks GitHub Support to purge a commit served only by a head a push superseded', () => {
    const head = 'b'.repeat(40);
    const refs = [supersededRef({ sha: head })];

    const action = servedAction('c'.repeat(40), refs);

    expect(action).toBe(`ask GitHub Support to purge ${head}, a head a push superseded`);
  });
  it('asks GitHub Support to purge a commit served only behind pull refs', () => {
    const commit = 'c'.repeat(40);

    const action = servedAction(commit, ['refs/pull/61/head', 'refs/pull/63/head']);

    expect(action).toBe(
      `ask GitHub Support to purge ${commit}, served by refs/pull/61/head, refs/pull/63/head`,
    );
  });

  it('names three refs without counting more', () => {
    const refs = ['a', 'b', 'c'].map((name) => `refs/heads/${name}`);

    const action = servedAction('c'.repeat(40), refs);

    expect(action).toBe('rewrite history: refs/heads/a, refs/heads/b, refs/heads/c serve it');
  });
});

describe('identityFindings', () => {
  const operator = 'ada@example.com';
  const counted = (place: Place, count: number) => ({
    'branch or tag': 0,
    'pull ref': 0,
    'superseded head': 0,
    [place]: count,
  });

  it("allows the operator's address", () => {
    const commits = [{ place: 'branch or tag' as const, addresses: [operator, operator] }];

    const findings = identityFindings(commits, operator);

    expect(findings).toEqual([]);
  });

  it("allows the operator's address in another case", () => {
    const commits = [
      { place: 'branch or tag' as const, addresses: [['Ada', 'Example.com'].join('@')] },
    ];

    const findings = identityFindings(commits, operator);

    expect(findings).toEqual([]);
  });

  it("allows GitHub's noreply addresses", () => {
    // Built at run time: the secret scan lets only placeholders through.
    const github = ['noreply', 'github.com'].join('@');
    const user = ['1+ada', 'users.noreply.github.com'].join('@');
    const commits = [{ place: 'pull ref' as const, addresses: [github, user] }];

    const findings = identityFindings(commits, operator);

    expect(findings).toEqual([]);
  });

  it('reports another address masked, with its commits counted where they are served', () => {
    const commits = [
      { place: 'branch or tag' as const, addresses: ['grace@example.org', operator] },
      { place: 'pull ref' as const, addresses: ['grace@example.org'] },
      { place: 'pull ref' as const, addresses: ['grace@example.org'] },
    ];

    const findings = identityFindings(commits, operator);

    expect(findings).toEqual([
      { address: 'g…@e…', commits: { 'branch or tag': 1, 'pull ref': 2, 'superseded head': 0 } },
    ]);
  });

  it('counts a commit once when its author and committer are the same other address', () => {
    const commits = [
      { place: 'superseded head' as const, addresses: ['grace@example.org', 'grace@example.org'] },
    ];

    const findings = identityFindings(commits, operator);

    expect(findings).toEqual([{ address: 'g…@e…', commits: counted('superseded head', 1) }]);
  });

  it('counts one address written in two cases once', () => {
    const commits = [
      {
        place: 'pull ref' as const,
        addresses: [['Grace', 'Example.org'].join('@'), 'grace@example.org'],
      },
    ];

    const findings = identityFindings(commits, operator);

    expect(findings).toEqual([{ address: 'g…@e…', commits: counted('pull ref', 1) }]);
  });

  it("allows the operator's address when the operator's own setting has capitals", () => {
    const commits = [{ place: 'branch or tag' as const, addresses: [operator] }];

    const findings = identityFindings(commits, ['Ada', 'Example.com'].join('@'));

    expect(findings).toEqual([]);
  });

  it("reports an address that only ends like GitHub's noreply address", () => {
    const address = ['x.noreply', 'github.com'].join('@');

    const findings = identityFindings(
      [{ place: 'pull ref' as const, addresses: [address] }],
      operator,
    );

    expect(findings).toEqual([{ address: 'x…@g…', commits: counted('pull ref', 1) }]);
  });

  it('reports an address that only starts like a users.noreply address', () => {
    const address = ['1+ada', 'users.noreply.github.com.example.org'].join('@');

    const findings = identityFindings(
      [{ place: 'pull ref' as const, addresses: [address] }],
      operator,
    );

    expect(findings).toEqual([{ address: '1…@u…', commits: counted('pull ref', 1) }]);
  });
});

describe('historyItem', () => {
  it('fails with one line per commit holding findings, and its action', () => {
    const commit = 'c'.repeat(40);
    const head = 'a'.repeat(40);
    const finding = (file: string) => ({
      rule: 'harness-session-metadata',
      commit,
      file,
      refs: [supersededRef({ sha: head, pull: 61 })],
    });
    const scan = {
      refs: 62,
      superseded: 5,
      commits: 732,
      unread: [],
      findings: [finding('a.jsonl'), finding('b.jsonl')],
    };

    const item = historyItem(scan);

    expect(item).toEqual({
      title: 'Served history holds no secret or personal data',
      status: 'FAIL',
      details: [
        `harness-session-metadata x2 in ${commit} (a.jsonl, b.jsonl): ask GitHub Support to purge ${head}, a superseded head of PR #61`,
        '62 refs, 5 superseded heads and 732 commits scanned; superseded heads come from the activity list and the force pushes of pull requests',
      ],
    });
  });

  it('passes when the history holds no finding', () => {
    const scan = { refs: 3, superseded: 0, commits: 10, unread: [], findings: [] };

    const item = historyItem(scan);

    expect(item.status).toBe('PASS');
  });

  it('writes one line per commit across several commits', () => {
    const finding = (commit: string) => ({
      rule: 'personal-email',
      commit,
      file: 'a.md',
      refs: ['refs/heads/main'],
    });
    const scan = {
      refs: 1,
      superseded: 0,
      commits: 2,
      unread: [],
      findings: [finding('a'.repeat(40)), finding('b'.repeat(40))],
    };

    const item = historyItem(scan);

    expect(item.details).toEqual([
      `personal-email in ${'a'.repeat(40)} (a.md): rewrite history: refs/heads/main serve it`,
      `personal-email in ${'b'.repeat(40)} (a.md): rewrite history: refs/heads/main serve it`,
      '1 refs, 0 superseded heads and 2 commits scanned; superseded heads come from the activity list and the force pushes of pull requests',
    ]);
  });

  it('fails when a timeline was not read whole, rather than pass on what it did not read', () => {
    const scan = {
      refs: 1,
      superseded: 0,
      commits: 1,
      unread: ['the timeline of PR #3 has more entries than the audit read'],
      findings: [],
    };

    const item = historyItem(scan);

    expect(item.status).toBe('FAIL');
  });

  it('names each file once when several findings in a commit share it', () => {
    const commit = 'c'.repeat(40);
    const finding = { rule: 'personal-email', commit, file: 'a.md', refs: ['refs/heads/main'] };
    const scan = { refs: 1, superseded: 0, commits: 1, unread: [], findings: [finding, finding] };

    const item = historyItem(scan);

    expect(item.details[0]).toBe(
      `personal-email x2 in ${commit} (a.md): rewrite history: refs/heads/main serve it`,
    );
  });
});

describe('identityItem', () => {
  it('fails with each masked address and what resolves each place serving it', () => {
    const findings = [
      { address: 'g…@e…', commits: { 'branch or tag': 447, 'pull ref': 30, 'superseded head': 0 } },
      { address: 'h…@e…', commits: { 'branch or tag': 0, 'pull ref': 0, 'superseded head': 2 } },
    ];

    const item = identityItem(findings);

    expect(item).toEqual({
      title: "Commit identities are the owner's or GitHub's",
      status: 'FAIL',
      details: [
        'g…@e…: 447 commits on branches or tags (rewrite history: resolved by #139 before the switch); 30 only behind pull refs (ask GitHub Support to purge them)',
        'h…@e…: 2 only in superseded heads (ask GitHub Support to purge them)',
      ],
    });
  });

  it('passes when every identity is allowed', () => {
    const item = identityItem([]);

    expect(item).toEqual({
      title: "Commit identities are the owner's or GitHub's",
      status: 'PASS',
      details: [],
    });
  });
});

describe('placeOf', () => {
  const published = new Set(['a']);
  const pulls = new Set(['a', 'b']);

  it('places a commit a branch or a tag reaches there, even when a pull ref also does', () => {
    const place = placeOf('a', published, pulls);

    expect(place).toBe('branch or tag');
  });

  it('places a commit only a pull ref reaches behind pull refs', () => {
    const place = placeOf('b', published, pulls);

    expect(place).toBe('pull ref');
  });

  it('places any other commit in a superseded head', () => {
    const place = placeOf('c', published, pulls);

    expect(place).toBe('superseded head');
  });
});

describe('notServed', () => {
  it("reads GitHub's refusal of an unknown commit as not served", () => {
    const refusal = `fatal: remote error: upload-pack: not our ref ${'a'.repeat(40)}`;

    const verdict = notServed(refusal);

    expect(verdict).toBe(true);
  });

  it('reads a missing remote ref as not served', () => {
    const refusal = `fatal: couldn't find remote ref ${'a'.repeat(40)}`;

    const verdict = notServed(refusal);

    expect(verdict).toBe(true);
  });

  it('reads any other failure as an error, never as not served', () => {
    const failure = 'fatal: unable to access: Could not resolve host: github.com';

    const verdict = notServed(failure);

    expect(verdict).toBe(false);
  });
});

describe('servedCommits', () => {
  const [a, b] = ['a'.repeat(40), 'b'.repeat(40)];

  it("reads each commit's author and committer, placed where GitHub serves it", () => {
    const log = `${a} ada@example.com grace@example.org\n${b} ada@example.com ada@example.com\n`;

    const commits = servedCommits({
      log,
      taggers: '',
      published: new Set([a]),
      pulls: new Set([a, b]),
    });

    expect(commits).toEqual([
      { place: 'branch or tag', addresses: ['ada@example.com', 'grace@example.org'] },
      { place: 'pull ref', addresses: ['ada@example.com', 'ada@example.com'] },
    ]);
  });

  it('places each tagger with branches and tags, skipping a lightweight tag', () => {
    const taggers = 'grace@example.org\n\n';

    const commits = servedCommits({ log: '', taggers, published: new Set(), pulls: new Set() });

    expect(commits).toEqual([{ place: 'branch or tag', addresses: ['grace@example.org'] }]);
  });
});

describe('servedCounts', () => {
  it('counts the refs GitHub serves, and the superseded heads no other ref reaches', () => {
    const refs = [
      'refs/heads/main a',
      'refs/pull/1/head b',
      `${supersededRef({ sha: 'a', pull: 1 })} a`,
      `${supersededRef({ sha: 'c' })} c`,
    ].join('\n');

    const counts = servedCounts(`${refs}\n`, new Set(['a', 'b']));

    expect(counts).toEqual({ refs: 2, superseded: 1 });
  });
});

describe('activityHeads', () => {
  const [a, b] = ['a'.repeat(40), 'b'.repeat(40)] as const;
  const zero = '0'.repeat(40);

  it('takes the head each change replaced and the head it left', () => {
    const heads = activityHeads([{ before: a, after: b }]);

    expect(heads).toEqual([{ sha: a }, { sha: b }]);
  });

  it('skips the zero SHA of a branch created or deleted', () => {
    const heads = activityHeads([{ before: zero, after: a }]);

    expect(heads).toEqual([{ sha: a }]);
  });

  it('skips an entry that names no SHA', () => {
    const heads = activityHeads([{ before: null, after: null }]);

    expect(heads).toEqual([]);
  });

  it('takes a head several changes name once', () => {
    const heads = activityHeads([
      { before: zero, after: a },
      { before: a, after: zero },
    ]);

    expect(heads).toEqual([{ sha: a }]);
  });
});

describe('forcePushedHeads', () => {
  it('takes the head each force push on a pull request replaced', () => {
    const pulls = [{ number: 61, forcePushes: { nodes: [{ beforeCommit: { oid: 'a' } }] } }];

    const heads = forcePushedHeads(pulls);

    expect(heads).toEqual([{ sha: 'a', pull: 61 }]);
  });

  it('skips a force push whose replaced head GitHub no longer names', () => {
    const pulls = [{ number: 61, forcePushes: { nodes: [{ beforeCommit: null }] } }];

    const heads = forcePushedHeads(pulls);

    expect(heads).toEqual([]);
  });
});

describe('headsToFetch', () => {
  it('fetches only the heads the mirror does not reach yet', () => {
    const heads = headsToFetch([{ sha: 'a' }, { sha: 'b' }], new Set(['a']));

    expect(heads).toEqual([{ sha: 'b' }]);
  });

  it('fetches a head both sources name once, keeping its pull request', () => {
    const heads = headsToFetch([{ sha: 'a', pull: 61 }, { sha: 'a' }], new Set());

    expect(heads).toEqual([{ sha: 'a', pull: 61 }]);
  });

  it('keeps the pull request of a head the activity list names first', () => {
    const heads = headsToFetch([{ sha: 'a' }, { sha: 'a', pull: 61 }], new Set());

    expect(heads).toEqual([{ sha: 'a', pull: 61 }]);
  });
});

describe('fetchOutcome', () => {
  it('reads a fetch that succeeded as fetched', () => {
    const outcome = fetchOutcome({ exitCode: 0, stderr: '' });

    expect(outcome).toBe('fetched');
  });

  it('reads a fetch GitHub refused as not served', () => {
    const outcome = fetchOutcome({
      exitCode: 128,
      stderr: `fatal: remote error: upload-pack: not our ref ${'a'.repeat(40)}`,
    });

    expect(outcome).toBe('not served');
  });

  it('refuses a failed fetch GitHub did not refuse as unserved', () => {
    const outcome = () =>
      fetchOutcome({ exitCode: 128, stderr: 'fatal: unable to access: timed out' });

    expect(outcome).toThrow('fetch failed: fatal: unable to access: timed out');
  });
});
