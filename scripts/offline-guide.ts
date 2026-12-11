// Builds one Markdown guide from the docs site's pages, for readers who cannot reach the site:
// the tester kit (issue #96) ships it beside the binaries.

export type GuidePage = { slug: string; markdown: string };

const frontmatter = /^---\n([\s\S]*?)\n---\n+/;

// Applies a change to the prose only: fenced code blocks pass through as they are.
const outsideCode = (markdown: string, change: (text: string) => string): string =>
  markdown
    .split(/(```[\s\S]*?```)/)
    .map((part) => (part.startsWith('```') ? part : change(part)))
    .join('');

const renderPage = (page: GuidePage): string => {
  const match = frontmatter.exec(page.markdown);
  const title = /^title: (.+)$/m.exec(match?.[1] ?? '')?.[1] ?? page.slug;
  const body = outsideCode(page.markdown.slice(match?.[0].length ?? 0).trim(), (text) =>
    text.replace(/^(#+ )/gm, '#$1'),
  );
  return `## ${title}\n\n${body}`;
};

export const buildOfflineGuide = (title: string, pages: GuidePage[]): string =>
  `# ${title}\n\n${pages.map(renderPage).join('\n\n')}\n`;
