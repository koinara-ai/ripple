// Copies the repo's single sources (architecture overview, glossary, skill, changelog) into the docs site,
// so each fact keeps one home in the repo and the site renders it. Runs before every dev and build.
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';

const repoRoot = join(import.meta.dir, '..', '..');
const outDir = join(import.meta.dir, '..', 'src', 'content', 'docs', 'project');
const editBase = 'https://github.com/ivanzamarro/ripple/edit/main';
const descriptionLength = 155;

type Frontmatter = Record<string, string | number | boolean | Record<string, string | number>>;

type SourceDocument = {
	title: string;
	body: string;
};

const splitTitle = (markdown: string): SourceDocument => {
	const [firstLine = '', ...rest] = markdown.split('\n');
	const title = firstLine.replace(/^#\s+/, '').trim();
	return { title, body: rest.join('\n').trimStart() };
};

const describe = (body: string): string => {
	const firstParagraph = body.split(/\n\s*\n/)[0] ?? '';
	const plain = firstParagraph
		.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
		.replace(/[`*_]/g, '')
		.replace(/\s+/g, ' ')
		.trim();
	if (plain.length <= descriptionLength) {
		return plain;
	}
	const cut = plain.slice(0, descriptionLength);
	return `${cut.slice(0, cut.lastIndexOf(' '))}…`;
};

const toYaml = (frontmatter: Frontmatter): string =>
	Object.entries(frontmatter)
		.map(([key, value]) => {
			if (typeof value === 'object') {
				const nested = Object.entries(value).map(([k, v]) => `  ${k}: ${JSON.stringify(v)}`);
				return [`${key}:`, ...nested].join('\n');
			}
			return `${key}: ${JSON.stringify(value)}`;
		})
		.join('\n');

const writePage = async (relativePath: string, frontmatter: Frontmatter, body: string) => {
	const target = join(outDir, relativePath);
	await mkdir(join(target, '..'), { recursive: true });
	await writeFile(target, `---\n${toYaml(frontmatter)}\n---\n\n${body.trimEnd()}\n`);
};

const blobBase = 'https://github.com/ivanzamarro/ripple/blob/main';
const architecturePath = '/ripple/project/architecture';

// Repo-relative links in the synced files point at their page on the site, or else at GitHub.
// Decision records stay in the repository: the site links to them there and never renders them.
const rewriteLink = (sourceDirectory: string, target: string): string => {
	const [path = '', anchor] = target.split('#');
	const fragment = anchor === undefined ? '' : `#${anchor}`;
	const resolved = posix.normalize(posix.join(sourceDirectory, path));
	if (resolved === 'docs/architecture/overview.md') {
		return `${architecturePath}/${fragment}`;
	}
	return `${blobBase}/${resolved}${fragment}`;
};

const rewriteRelativeLinks = (sourceDirectory: string, body: string): string =>
	body.replace(
		/\]\((?!https?:|#|\/)([^)\s]+)\)/g,
		(_match, target: string) => `](${rewriteLink(sourceDirectory, target)})`,
	);

const syncRootDocument = async (source: string, target: string, title: string, description: string) => {
	const markdown = await readFile(join(repoRoot, source), 'utf8').catch(() => undefined);
	if (markdown === undefined) {
		return false;
	}
	await writePage(
		target,
		{ title, description, editUrl: `${editBase}/${source}`, lastUpdated: false },
		splitTitle(markdown).body,
	);
	return true;
};

await rm(outDir, { recursive: true, force: true });
const glossary = await syncRootDocument(
	'GLOSSARY.md',
	'glossary.md',
	'Glossary',
	'The words Ripple uses for its domain, each with one meaning, and the words to avoid.',
);
const architecture = await readFile(join(repoRoot, 'docs', 'architecture', 'overview.md'), 'utf8');
await writePage(
	'architecture.md',
	{
		title: 'Architecture overview',
		description:
			'How Ripple is built: components, modules, request paths, persistence, security and the wire format.',
		editUrl: `${editBase}/docs/architecture/overview.md`,
		lastUpdated: false,
	},
	rewriteRelativeLinks('docs/architecture', splitTitle(architecture).body),
);
const skill = await readFile(join(repoRoot, 'skills', 'ripple', 'SKILL.md'), 'utf8');
const skillVersion = /^This skill is for Ripple (\S+)\./m.exec(skill)?.[1] ?? 'unknown';
const skillPage = join(import.meta.dir, '..', 'src', 'content', 'docs', 'reference', 'agent-skill.md');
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
const changelog = await syncRootDocument(
	'CHANGELOG.md',
	'changelog.md',
	'Changelog',
	'Every Ripple release and what changed in it.',
);
console.log(`synced the architecture overview, the skill, glossary: ${glossary}, changelog: ${changelog}`);
