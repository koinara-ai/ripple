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
});
