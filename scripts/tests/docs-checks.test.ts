import { describe, expect, it } from 'bun:test';
import {
  avoidedWordProblems,
  avoidedWords,
  mentionables,
  mentionProblems,
  referenceEntryProblems,
} from '../docs-checks';

const entries = mentionables(
  '## `send`\n\n## `wait`\n\n## `inbox`\n\n## `read`\n',
  '## `ripple serve`\n\n## `ripple agent add`\n\n## `ripple --help`\n',
);

describe('A Reference entry', () => {
  const page = (...sections: string[]) => sections.join('\n\n');

  it('passes when its section links a Learn heading', () => {
    const problems = referenceEntryProblems(
      'tools.md',
      page('## `wait`\n\nSee [wait](/ripple/learn/waiting-and-waking/#wait).'),
    );

    expect(problems).toEqual([]);
  });

  it('fails when its section has no Learn link, even if the next one has', () => {
    const problems = referenceEntryProblems(
      'tools.md',
      page('## `wait`\n\nNo link.', '## `send`\n\n[x](/ripple/learn/messages-and-kinds/#send)'),
    );

    expect(problems).toEqual([
      'tools.md: the entry `wait` links to no Learn heading: link the concept it uses',
    ]);
  });

  it('is exempt for ripple --version and ripple --help, and for a heading that is no entry', () => {
    const problems = referenceEntryProblems(
      'cli.md',
      page(
        '## Exit codes\n\nText.',
        '## `ripple --help`\n\nText.',
        '## `ripple --version`\n\nText.',
      ),
    );

    expect(problems).toEqual([]);
  });
});

describe('A mention of a tool or a command', () => {
  it('fails unlinked, naming where to link it', () => {
    const problems = mentionProblems('guide.md', 'Run `ripple serve` then call `wait`.', entries);

    expect(problems).toEqual([
      'guide.md:1: `ripple serve` is not a link: link it to /ripple/reference/cli/#ripple-serve',
      'guide.md:1: `wait` is not a link: link it to /ripple/reference/tools/#wait',
    ]);
  });

  it('passes when it is a link, or a link reference', () => {
    const content =
      'Run [`ripple serve`](/ripple/reference/cli/#ripple-serve), then [`wait`][w].\n\n[w]: /x';

    expect(mentionProblems('guide.md', content, entries)).toEqual([]);
  });

  it('reads a command with flags and placeholders as the command', () => {
    const problems = mentionProblems(
      'guide.md',
      'Use `ripple agent add <name> --kind x`.',
      entries,
    );

    expect(problems).toHaveLength(1);
  });

  it('skips a quoted message that continues with a word, and an unknown command', () => {
    const content =
      'It prints `ripple serve changed nothing.` and `ripple agent` and `ripple call`.';

    expect(mentionProblems('guide.md', content, entries)).toEqual([]);
  });

  it('skips fenced code and a longer span that merely contains a tool name', () => {
    const content =
      '```sh\nripple serve\n`wait`\n```\n\n`wait` stays but `wait: 50` and `waiting` do not.';

    expect(mentionProblems('guide.md', content, entries)).toEqual([
      'guide.md:6: `wait` is not a link: link it to /ripple/reference/tools/#wait',
    ]);
  });

  it('leaves `read` and `send` alone, as a state and a gate share their names', () => {
    expect(mentionProblems('guide.md', 'A `read` message; a `send` gate.', entries)).toEqual([]);
  });

  it('plants one mention and one quoted message: only the mention fails', () => {
    const content = 'Call `inbox`. The log says `ripple serve is not running`.';

    expect(mentionProblems('guide.md', content, entries)).toEqual([
      'guide.md:1: `inbox` is not a link: link it to /ripple/reference/tools/#inbox',
    ]);
  });
});

describe('A glossary word to avoid', () => {
  const glossary = [
    '**Agent**:',
    '_Avoid_: peer, worker, Result',
    '**Result**:',
    '_Avoid_: Mailbox, peer',
  ].join('\n');
  const none = new Set<string>();

  it('is read from the _Avoid_ lines, lower-cased, once, without a defined term', () => {
    expect(avoidedWords(glossary)).toEqual(['peer', 'worker', 'mailbox']);
  });

  it('fails in prose, with its line', () => {
    const problems = avoidedWordProblems('page.md', 'A line.\nEvery peer reads.', ['peer'], none);

    expect(problems).toEqual([
      'page.md:2: "peer" is a word GLOSSARY.md says to avoid: use the term it defines',
    ]);
  });

  it('matches whole words and plurals only', () => {
    const problems = avoidedWordProblems(
      'page.md',
      'Peers, a peering and an appear.',
      ['peer'],
      none,
    );

    expect(problems).toHaveLength(1);
  });

  it('skips code, link targets, tags, front matter and an allowed word', () => {
    const content = [
      '---',
      'description: a peer',
      '---',
      'Use `peer`, [text](/x/peer/), <a href="peer">x</a> and worker.',
      '```',
      'peer',
      '```',
    ].join('\n');

    expect(
      avoidedWordProblems('page.md', content, ['peer', 'worker'], new Set(['worker'])),
    ).toEqual([]);
  });
});
