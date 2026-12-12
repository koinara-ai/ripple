// Pins the Claude-format plugin of ADR 0030: its `.mcp.json` decides where every agent's token goes,
// and its catalog decides where every install fetches that file from.
import { describe, expect, it } from 'bun:test';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { version } from '../../package.json' with { type: 'json' };

const root = join(import.meta.dir, '..', '..');
const pluginRoot = join(root, 'skills', 'ripple');
const readJson = (path: string) => Bun.file(path).json();
// The harness expands these references from the session's environment; they are not JavaScript's.
const reference = (variable: string) => `$\{${variable}}`;

type Server = { type: string; url: string; headers: Record<string, string> };
const servers = async (): Promise<Record<string, Server>> =>
  (await readJson(join(pluginRoot, '.mcp.json'))).mcpServers;
const rippleServer = async () => (await servers()).ripple as Server;

describe('The plugin', () => {
  it('declares one MCP server, ripple', async () => {
    expect(Object.keys(await servers())).toEqual(['ripple']);
  });

  it('declares only a type, a URL and headers, so no command builds the headers', async () => {
    expect(Object.keys(await rippleServer()).sort()).toEqual(['headers', 'type', 'url']);
  });

  it('reaches the daemon on 127.0.0.1 only', async () => {
    const { type, url } = await rippleServer();

    expect({ type, url }).toEqual({
      type: 'http',
      url: `http://127.0.0.1:${reference('RIPPLE_PORT:-7475')}/mcp`,
    });
  });

  it("takes the token from the session's RIPPLE_TOKEN", async () => {
    const { headers } = await rippleServer();

    expect(headers.Authorization).toBe(`Bearer ${reference('RIPPLE_TOKEN')}`);
  });

  it('carries no token in any other header', async () => {
    const { Authorization: _, ...others } = (await rippleServer()).headers;

    const carrying = Object.entries(others).filter(([, value]) => /token|bearer|rpl_/i.test(value));

    expect(carrying).toEqual([]);
  });

  it('is named ripple, at the version of the release', async () => {
    const { name, version: declared } = await readJson(
      join(pluginRoot, '.claude-plugin', 'plugin.json'),
    );

    expect({ name, version: declared }).toEqual({ name: 'ripple', version });
  });

  it('holds the skill, its manifest and its MCP file only: no hooks, no executables', async () => {
    expect((await readdir(pluginRoot)).sort()).toEqual(['.claude-plugin', '.mcp.json', 'SKILL.md']);
  });
});

describe('The marketplace', () => {
  it('lists the plugin from the skill folder of this repository, at the release branch', async () => {
    const catalog = await readJson(join(root, '.claude-plugin', 'marketplace.json'));

    expect({ name: catalog.name, plugins: catalog.plugins }).toEqual({
      name: 'ripple',
      plugins: [
        {
          name: 'ripple',
          description: expect.any(String),
          source: {
            source: 'git-subdir',
            url: 'https://github.com/ivanzamarro/ripple.git',
            path: 'skills/ripple',
            ref: 'release',
          },
        },
      ],
    });
  });
});
