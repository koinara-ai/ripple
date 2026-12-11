import { describe, expect, it } from 'bun:test';
import { isSameFile } from '@/configuration/domain/services/sameFile';

describe('Two paths to one file', () => {
  it('are one file when they differ only in case', () => {
    const same = [
      isSameFile('/work/Team/.MCP.json', '/work/team/.mcp.json'),
      isSameFile('/work/team/.mcp.json', '/work/Team/.MCP.json'),
    ];

    expect(same).toEqual([true, true]);
  });

  it('are two files when they differ in more than case', () => {
    const same = isSameFile('/work/team/a.json', '/work/team/b.json');

    expect(same).toBe(false);
  });

  it('are one file when one spells an accent composed and the other decomposed', () => {
    const composed = '/work/caf\u00e9.json';
    const decomposed = '/work/cafe\u0301.json';

    const same = [isSameFile(composed, decomposed), isSameFile(decomposed, composed)];

    expect(same).toEqual([true, true]);
  });
});
