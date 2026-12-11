import { describe, expect, it } from 'bun:test';
import { openCodeShowsConnectedMcp } from '../herdr';

// Synthetic panes shaped like OpenCode 2.4's interface: its footer counts the MCP servers.
const openCodePane = (footer: string) =>
  [
    '  ┃',
    '  ┃  Ask anything… "Fix a TODO in the codebase"',
    '  ┃',
    '  ┃  Build auto · Claude Sonnet 5.5 GitHub Copilot',
    '  ╹▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀▀',
    '  /…/ripple/workspace:main   shift+tab agents  ctrl+p commands',
    footer,
  ].join('\n');

const shown = (footer: string) => openCodeShowsConnectedMcp(openCodePane(footer));

describe("OpenCode's MCP footer", () => {
  it('shows a connected server when it counts one MCP and reports no failure', () => {
    const footer = '  ⊙ 1 MCP                                   2.4.1';

    const connected = shown(footer);

    expect(connected).toBe(true);
  });
  it('shows nothing in a pane whose footer counts no MCP yet, though its path names ripple', () => {
    const footer = '';

    const connected = shown(footer);

    expect(connected).toBe(false);
  });
  it('shows no connection when it reports a failed server', () => {
    const footer = '  ⊙ 1 MCP failed /mcps                         2.4.1';

    const connected = shown(footer);

    expect(connected).toBe(false);
  });
  it('shows no connection when it counts zero MCP', () => {
    const footer = '  ⊙ 0 MCP                                   2.4.1';

    const connected = shown(footer);

    expect(connected).toBe(false);
  });
  it('shows a connection when it counts several MCPs', () => {
    const footer = '  ⊙ 3 MCPs                                  2.4.1';

    const connected = shown(footer);

    expect(connected).toBe(true);
  });
  it('shows a connection when the footer carries no version', () => {
    const footer = '  ⊙ 1 MCP';

    const connected = shown(footer);

    expect(connected).toBe(true);
  });
});
