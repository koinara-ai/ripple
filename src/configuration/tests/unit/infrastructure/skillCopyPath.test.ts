import { describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import { skillCopyPath } from '@/configuration/infrastructure/skillCopyPath';

describe('The path of a skill copy', () => {
  it('is ripple/SKILL.md inside the skill folder', () => {
    const folder = join('/home/ada', '.agents', 'skills');

    const path = skillCopyPath(folder);

    expect(path).toBe(join(folder, 'ripple', 'SKILL.md'));
  });
});
