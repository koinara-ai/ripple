import { join } from 'node:path';

// Where `ripple skill install --dir <folder>` puts the skill (ADR 0007), which `ripple apply`
// installs and names in its output.
export const skillCopyPath = (folder: string): string => join(folder, 'ripple', 'SKILL.md');
