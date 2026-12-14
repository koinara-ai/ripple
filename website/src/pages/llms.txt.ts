// The index for agents that read the site (https://llmstxt.org): the site's summary, then one line per
// page, grouped as the sidebar groups them. Built from the docs collection, so it lists what the site serves.
import { getCollection } from 'astro:content';
import type { APIRoute } from 'astro';

const sections = [
	{ directory: 'start', title: 'Start here' },
	{ directory: 'learn', title: 'Learn' },
	{ directory: 'guides', title: 'Guides' },
	{ directory: 'reference', title: 'Reference' },
];

export const GET: APIRoute = async (context) => {
	const base = new URL(import.meta.env.BASE_URL, context.site);
	const pages = (await getCollection('docs')).filter((page) => page.id !== '404');
	const home = pages.find((page) => page.id === 'index');
	if (!home) throw new Error('the docs collection has no home page (index)');

	const line = (page: (typeof pages)[number]) => {
		const url = new URL(`${page.id}/`, base);
		const description = page.data.description ? `: ${page.data.description}` : '';
		return `- [${page.data.title}](${url})${description}`;
	};
	const inOrder = (a: (typeof pages)[number], b: (typeof pages)[number]) =>
		(a.data.sidebar?.order ?? 999) - (b.data.sidebar?.order ?? 999) || a.data.title.localeCompare(b.data.title);

	// Fails the build rather than dropping a page from the index: a new top-level section must be added above.
	const unlisted = pages.filter((page) => page !== home && !sections.some(({ directory }) => page.id.startsWith(`${directory}/`)));
	if (unlisted.length > 0) throw new Error(`llms.txt has no section for: ${unlisted.map((page) => page.id).join(', ')}`);

	const body = sections.map(({ directory, title }) => {
		const inSection = pages.filter((page) => page.id.startsWith(`${directory}/`)).sort(inOrder);
		return [`## ${title}`, '', ...inSection.map(line), ''].join('\n');
	});
	const text = [
		`# ${home.data.title}`,
		'',
		`> ${home.data.description ?? ''}`,
		'',
		'## Home',
		'',
		`- [${home.data.title}](${new URL('', base)})`,
		'',
		...body,
	].join('\n');

	return new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
