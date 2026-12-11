// Copies the agent skill and the JSON Schema of ripple.toml from the repository into the docs
// site, so each keeps one home in the repo and the site publishes it. Runs before every dev and
// build. Design documents (decision records, architecture, glossary) and the changelog stay in
// the repository and are not published.
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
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

// Editors fetch the schema from the URL in its $id (ADR 0024).
const schemas = join(import.meta.dir, '..', 'public', 'schemas');
await mkdir(schemas, { recursive: true });
await copyFile(
	join(repoRoot, 'src', 'configuration', 'infrastructure', 'file', 'ripple.schema.json'),
	join(schemas, 'ripple.schema.json'),
);
console.log('synced the schema of ripple.toml');
