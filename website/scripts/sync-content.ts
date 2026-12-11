// Copies the agent skill from the repository into the docs site, so the skill keeps one home in
// the repo and the site renders it. Runs before every dev and build. Design documents (decision
// records, architecture, glossary) and the changelog stay in the repository and are not published.
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const repoRoot = join(import.meta.dir, '..', '..');
const editBase = 'https://github.com/ivanzamarro/ripple/edit/main';
const skillPage = join(import.meta.dir, '..', 'src', 'content', 'docs', 'reference', 'agent-skill.md');

// Pages earlier versions of this script generated; removed so a stale copy never ships.
await rm(join(import.meta.dir, '..', 'src', 'content', 'docs', 'project'), { recursive: true, force: true });

const skill = await readFile(join(repoRoot, 'skills', 'ripple', 'SKILL.md'), 'utf8');
const skillVersion = /^This skill is for Ripple (\S+)\./m.exec(skill)?.[1] ?? 'unknown';
await writeFile(
	skillPage,
	[
		'---',
		'title: Agent skill',
		'description: The SKILL.md that teaches an agent to use Ripple, as it is on main.',
		`editUrl: ${JSON.stringify(`${editBase}/skills/ripple/SKILL.md`)}`,
		'lastUpdated: false',
		'sidebar:',
		'  order: 3',
		'---',
		'',
		`This is the skill on \`main\`, for Ripple ${skillVersion}. Install the copy that matches your binary with \`ripple skill install\`, which writes the skill embedded in that binary; see [Install the agent skill](/ripple/guides/install-the-agent-skill/).`,
		'',
		'````markdown',
		skill.trimEnd(),
		'````',
		'',
	].join('\n'),
);
console.log(`synced the agent skill (Ripple ${skillVersion})`);
