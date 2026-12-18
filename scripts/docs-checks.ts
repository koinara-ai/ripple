// Rules the site's cross-links and words keep (docs-site premises 3 and 9), read from the pages:
// every Reference entry links to its Learn heading, every mention of a tool or a `ripple` command in
// Learn, the guides and the quick start links to its entry, and no page uses a word that
// GLOSSARY.md lists under _Avoid_ (issue #16).

const slug = (heading: string): string =>
  heading
    .replaceAll('`', '')
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-');

const entryHeadings = (content: string): string[] =>
  [...content.matchAll(/^## `([^`]+)`\s*$/gm)].flatMap(([, name]) => (name ? [name] : []));

// An entry holds a link into Learn when its section (up to the next `##`) has one.
const learnLink = /\]\(\/ripple\/learn\/[^)\s]*#[^)\s]+\)/;

// shortcut: `ripple --version` and `ripple --help` name no concept, so they are the only exemptions.
const noConcept = new Set(['ripple --version', 'ripple --help']);

export const referenceEntryProblems = (path: string, content: string): string[] =>
  content.split(/^(?=## )/m).flatMap((section) => {
    const name = /^## `([^`]+)`\s*$/m.exec(section.split('\n')[0] ?? '')?.[1];
    if (name === undefined || noConcept.has(name) || learnLink.test(section)) {
      return [];
    }
    return [`${path}: the entry \`${name}\` links to no Learn heading: link the concept it uses`];
  });

export type Mentionable = { tools: string[]; commands: string[] };

export const mentionables = (toolsPage: string, cliPage: string): Mentionable => ({
  tools: entryHeadings(toolsPage),
  commands: entryHeadings(cliPage).filter((name) => /^ripple [a-z]/.test(name)),
});

// shortcut: `read` is also a message state and `send` a hook gate, so a bare mention of either
// cannot be told from them; upgrade when the pages mark which one they mean.
const ambiguousTools = new Set(['read', 'send']);

const mentionedEntry = (span: string, { tools, commands }: Mentionable): string | undefined => {
  if (tools.includes(span) && !ambiguousTools.has(span)) {
    return span;
  }
  const command = commands
    .filter((name) => span === name || span.startsWith(`${name} `))
    .sort((a, b) => b.length - a.length)[0];
  if (command === undefined) {
    return undefined;
  }
  // What follows the command must be a flag or a placeholder: a word makes the span a quoted message.
  const next = span.slice(command.length).trim().split(/\s+/)[0] ?? '';
  return next === '' || /^[-<]/.test(next) ? command : undefined;
};

const withoutLinks = (line: string): string =>
  line.replace(/\[[^\]]*\]\([^)]*\)/g, '').replace(/\[[^\]]*\]\[[^\]]*\]/g, '');

const outsideFences = (content: string): { line: string; number: number }[] => {
  let fenced = false;
  return content.split('\n').flatMap((line, index) => {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      return [];
    }
    return fenced ? [] : [{ line, number: index + 1 }];
  });
};

export type Mention = { number: number; span: string; entry: string };

export const unlinkedMentions = (content: string, entries: Mentionable): Mention[] =>
  outsideFences(content).flatMap(({ line, number }) =>
    [...withoutLinks(line).matchAll(/`([^`]+)`/g)].flatMap(([, span]) => {
      const entry = span === undefined ? undefined : mentionedEntry(span, entries);
      return span === undefined || entry === undefined ? [] : [{ number, span, entry }];
    }),
  );

export const mentionProblems = (path: string, content: string, entries: Mentionable): string[] =>
  unlinkedMentions(content, entries).map(
    ({ number, span, entry }) =>
      `${path}:${number}: \`${span}\` is not a link: link it to /ripple/reference/${
        entries.tools.includes(entry) ? 'tools' : 'cli'
      }/#${slug(entry)}`,
  );

export const entryAnchor = (entry: string): string => slug(entry);

const definedTerms = (glossary: string): Set<string> =>
  new Set(
    [...glossary.matchAll(/^\*\*([^*]+)\*\*:/gm)].map(([, term]) => (term ?? '').toLowerCase()),
  );

// A word that one entry avoids and another defines (Result, Notification) is a term, not a mistake.
export const avoidedWords = (glossary: string): string[] => {
  const defined = definedTerms(glossary);
  return [
    ...new Set(
      glossary
        .split('\n')
        .filter((line) => line.startsWith('_Avoid_:'))
        .flatMap((line) => line.slice('_Avoid_:'.length).split(','))
        .map((word) => word.trim().toLowerCase())
        .filter((word) => word !== '' && !defined.has(word)),
    ),
  ];
};

const prose = (content: string): { line: string; number: number }[] =>
  outsideFences(
    content.replace(/^---\n[\s\S]*?\n---\n/, (front) => front.replace(/[^\n]/g, '')),
  ).map(({ line, number }) => ({
    number,
    line: line
      .replace(/`[^`]*`/g, '')
      .replace(/\]\([^)]*\)/g, ']')
      .replace(/<[^>]*>/g, ''),
  }));

// `allowed` holds the _Avoid_ words the pages may use, because they are ordinary English or another
// product's own term; a word is only ever listed there after a review (see scripts/check-docs.ts).
export const avoidedWordProblems = (
  path: string,
  content: string,
  avoided: string[],
  allowed: ReadonlySet<string>,
): string[] =>
  prose(content).flatMap(({ line, number }) =>
    avoided
      .filter((word) => !allowed.has(word))
      .filter((word) => new RegExp(`\\b${word}s?\\b`, 'i').test(line))
      .map(
        (word) =>
          `${path}:${number}: "${word}" is a word GLOSSARY.md says to avoid: use the term it defines`,
      ),
  );
