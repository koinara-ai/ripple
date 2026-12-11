import { describe, expect, it } from 'bun:test';
import { version } from '../../../../../package.json' with { type: 'json' };
import { skillText } from '../../../infrastructure/skillText';

describe('The agent skill', () => {
  it('declares the package version in its frontmatter, where release-please updates it', () => {
    const declared = /^metadata:\n {2}version: "([^"]+)" # x-release-please-version$/m.exec(
      skillText,
    )?.[1];

    expect(declared).toBe(version);
  });

  it('states the package version in its body, for harnesses that hide the frontmatter', () => {
    const stated = /^This skill is for Ripple (\S+)\. <!-- x-release-please-version -->$/m.exec(
      skillText,
    )?.[1];

    expect(stated).toBe(version);
  });

  it('is named ripple in its frontmatter', () => {
    const frontmatterName = /^---\nname: ([^\n]+)$/m.exec(skillText)?.[1];

    expect(frontmatterName).toBe('ripple');
  });

  it('stays under 500 lines', () => {
    const lineCount = skillText.trimEnd().split('\n').length;

    expect(lineCount).toBeLessThan(500);
  });
});
