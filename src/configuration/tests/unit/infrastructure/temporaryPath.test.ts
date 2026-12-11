import { describe, expect, it } from 'bun:test';
import { dirname } from 'node:path';
import { temporaryPathFor } from '@/configuration/infrastructure/temporaryPath';

const target = '/work/.ripple/coordinator.mcp.json';

describe('The temporary path of a write', () => {
  it('lies in the folder of its target', () => {
    const path = temporaryPathFor(target);

    expect(dirname(path)).toBe('/work/.ripple');
  });

  it("starts with its target's name", () => {
    const path = temporaryPathFor(target);

    expect(path).toStartWith(`${target}.`);
  });

  it('differs every time', () => {
    const paths = [temporaryPathFor(target), temporaryPathFor(target)];

    expect(paths[0]).not.toBe(paths[1]);
  });
});
