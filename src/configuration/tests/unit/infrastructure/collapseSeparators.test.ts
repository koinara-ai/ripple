import { describe, expect, it } from 'bun:test';
import { collapseSeparators } from '@/configuration/infrastructure/collapseSeparators';

describe('Collapsing the separators of a path', () => {
  it('leaves a Windows path as written, its / runs and a UNC \\\\server\\share prefix included', () => {
    const path = '\\\\server\\share\\team//.mcp.json';

    const collapsed = collapseSeparators(path, '\\');

    expect(collapsed).toBe(path);
  });

  it('collapses a run of / on macOS and Linux, keeping a backslash', () => {
    const collapsed = collapseSeparators('/work//team///my\\\\config.json', '/');

    expect(collapsed).toBe('/work/team/my\\\\config.json');
  });
});
