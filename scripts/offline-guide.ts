// Builds one Markdown guide from the docs site's pages, for readers who cannot reach the site:
// the tester kit (issue #96) ships it beside the binaries.

export type GuidePage = { slug: string; markdown: string };

const frontmatter = /^---\n([\s\S]*?)\n---\n+/;

const titleOf = (page: GuidePage): string =>
  /^title: (.+)$/m.exec(frontmatter.exec(page.markdown)?.[1] ?? '')?.[1] ?? page.slug;

// The anchor GitHub and most Markdown viewers give a heading.
const anchorOf = (heading: string): string =>
  heading
    .toLowerCase()
    .replace(/[^a-z0-9 -]/g, '')
    .replace(/ /g, '-');

// Applies a change to the prose only: fenced code blocks pass through as they are.
const outsideCode = (markdown: string, change: (text: string) => string): string =>
  markdown
    .split(/(```[\s\S]*?```)/)
    .map((part) => (part.startsWith('```') ? part : change(part)))
    .join('');

// A link to a page of the guide points at its section; a link to any other page of the site keeps
// only its text, since the reader cannot reach the site.
const rewriteLinks = (text: string, anchors: Map<string, string>): string =>
  text.replace(
    /\[([^\]]*)\]\(\/ripple\/([^)#]+?)\/?(#[^)]+)?\)/g,
    (_link, label: string, slug: string, section: string | undefined) => {
      const anchor = anchors.get(slug);
      return anchor === undefined ? label : `[${label}](${section ?? `#${anchor}`})`;
    },
  );

const renderPage = (page: GuidePage, anchors: Map<string, string>): string => {
  const body = page.markdown.slice(frontmatter.exec(page.markdown)?.[0].length ?? 0).trim();
  const prose = outsideCode(body, (text) => rewriteLinks(text.replace(/^(#+ )/gm, '#$1'), anchors));
  return `## ${titleOf(page)}\n\n${prose}`;
};

export const buildOfflineGuide = (title: string, pages: GuidePage[]): string => {
  const anchors = new Map(pages.map((page) => [page.slug, anchorOf(titleOf(page))]));
  return `# ${title}\n\n${pages.map((page) => renderPage(page, anchors)).join('\n\n')}\n`;
};
