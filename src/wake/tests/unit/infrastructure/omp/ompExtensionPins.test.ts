import { describe, expect, it } from 'bun:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AgentName, agentNameFormat } from '@/messaging/domain/value-objects/AgentName';
import {
  agentNamePattern,
  hintHeaders,
  pointerText,
} from '@/wake/infrastructure/adapters/omp/ripple';
import { NewsPointer } from '@/wake/infrastructure/NewsPointer';

// The extension imports nothing, so it carries its own copies: each is pinned to its source.
describe("The OMP extension's copies of Ripple's rules", () => {
  const counts = [
    { unread: 1, other: 0 },
    { unread: 2, other: 0 },
    { unread: 17, other: 0 },
    { unread: 0, other: 1 },
    { unread: 0, other: 4 },
    { unread: 1, other: 1 },
    { unread: 3, other: 2 },
  ];
  for (const count of counts) {
    it(`words the pointer as NewsPointer for ${JSON.stringify(count)}`, () => {
      const agent = AgentName.create('builder-1');

      expect(pointerText('builder-1', count)).toBe(NewsPointer.textFor(agent, count).getOrThrow());
    });
  }

  const names = [
    'a',
    'builder-1',
    'x'.repeat(32),
    'x'.repeat(33),
    'a b',
    'a<b',
    'a\nb',
    'A',
    '1a',
    'a-',
    '-a',
    '',
    'ripple',
  ];
  for (const name of names) {
    it(`checks the name ${JSON.stringify(name)} as agentNameFormat does`, () => {
      expect(agentNamePattern.test(name)).toBe(agentNameFormat.test(name));
    });
  }

  it("sends the same hint headers, from the same variables, as the plugin's MCP entry", async () => {
    const entryPath = join(
      import.meta.dir,
      '..',
      '..',
      '..',
      '..',
      '..',
      '..',
      'skills',
      'ripple',
      '.mcp.json',
    );
    const entry = JSON.parse(await readFile(entryPath, 'utf8')).mcpServers.ripple.headers;
    const { Authorization: _, ...hints } = entry;
    const variables = Object.fromEntries(
      Object.entries(hints).map(([header, value]) => [
        header,
        /\$\{([A-Z_]+):-\}/.exec(String(value))?.[1],
      ]),
    );
    const environment = Object.fromEntries(
      Object.values(variables).map((name) => [String(name), `value of ${name}`]),
    );

    const sent: Record<string, string> = hintHeaders(environment);

    expect(sent).toEqual(
      Object.fromEntries(
        Object.entries(variables).map(([header, name]) => [header, `value of ${name}`]),
      ),
    );
  });

  it('is the same pattern as agentNameFormat', () => {
    expect(agentNamePattern.source).toBe(agentNameFormat.source);
  });
});
