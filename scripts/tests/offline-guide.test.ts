import { describe, expect, it } from 'bun:test';
import { buildOfflineGuide } from '../offline-guide';

const page = (slug: string, title: string, body: string) => ({
  slug,
  markdown: `---\ntitle: ${title}\ndescription: A page.\n---\n\n${body}`,
});

describe('The offline guide', () => {
  it('turns a page title into a section and drops the frontmatter', () => {
    const guide = buildOfflineGuide('Ripple 0.1.0', [
      page('start/quick-start', 'Quick start', 'Get the binary.'),
    ]);

    expect(guide).toBe('# Ripple 0.1.0\n\n## Quick start\n\nGet the binary.\n');
  });
  it('nests the page headings one level under its title', () => {
    const guide = buildOfflineGuide('Guide', [
      page('start/quick-start', 'Quick start', '## 1. Get the binary\n\nText.'),
    ]);

    expect(guide).toContain('### 1. Get the binary');
  });
  it('leaves code blocks as they are', () => {
    const code = '```sh\n# keep this comment\nripple serve\n```';
    const guide = buildOfflineGuide('Guide', [page('start/quick-start', 'Quick start', code)]);

    expect(guide).toContain(code);
  });
  it("points a link to another page of the guide at that page's section", () => {
    const guide = buildOfflineGuide('Guide', [
      page(
        'start/quick-start',
        'Quick start',
        'See [Install the agent skill](/ripple/guides/install-the-agent-skill/).',
      ),
      page('guides/install-the-agent-skill', 'Install the agent skill', 'Run it.'),
    ]);

    expect(guide).toContain('See [Install the agent skill](#install-the-agent-skill).');
  });
  it('keeps the anchor of a link into a section of another page', () => {
    const guide = buildOfflineGuide('Guide', [
      page('start/status', 'Status', 'Agents call [`wait`](/ripple/reference/tools/#wait).'),
      page('reference/tools', 'Agent tools', '## `wait`\n\nWaits.'),
    ]);

    expect(guide).toContain('Agents call [`wait`](#wait).');
  });
  it('keeps only the text of a link to a page outside the guide', () => {
    const guide = buildOfflineGuide('Guide', [
      page(
        'start/introduction',
        'Why Ripple',
        'Read [Ripple and the alternatives](/ripple/start/alternatives/).',
      ),
    ]);

    expect(guide).toContain('Read Ripple and the alternatives.');
  });
});
