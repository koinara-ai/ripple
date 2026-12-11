// Builds one Markdown guide from the docs site's pages, for readers who cannot reach the site:
// the tester kit (issue #96) ships it beside the binaries.

export type GuidePage = { slug: string; markdown: string };

const frontmatter = /^---\n([\s\S]*?)\n---\n+/;

const renderPage = (page: GuidePage): string => {
  const match = frontmatter.exec(page.markdown);
  const title = /^title: (.+)$/m.exec(match?.[1] ?? '')?.[1] ?? page.slug;
  const body = page.markdown
    .slice(match?.[0].length ?? 0)
    .trim()
    .replace(/^(#+ )/gm, '#$1');
  return `## ${title}\n\n${body}`;
};

export const buildOfflineGuide = (title: string, pages: GuidePage[]): string =>
  `# ${title}\n\n${pages.map(renderPage).join('\n\n')}\n`;
