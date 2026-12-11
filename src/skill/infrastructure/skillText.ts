// The agent skill, embedded at build time so every binary carries the skill of its own release
// (ADR 0007). Bun inlines the file's text into the compiled executable.
import embeddedSkill from '../../../skills/ripple/SKILL.md' with { type: 'text' };

export const skillText: string = embeddedSkill;
