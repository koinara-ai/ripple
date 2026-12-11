// @ts-check
import { existsSync } from 'node:fs';
import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import starlightLinksValidator from 'starlight-links-validator';

const hasChangelog = existsSync(new URL('./src/content/docs/project/changelog.md', import.meta.url));

export default defineConfig({
	site: 'https://ivanzamarro.github.io',
	base: '/ripple',
	trailingSlash: 'always',
	integrations: [
		starlight({
			title: 'Ripple',
			description:
				'A shared, persistent inbox where AI agents in different harnesses send each other questions, answers and results.',
			logo: {
				dark: './src/assets/ripple-mark-dark.svg',
				light: './src/assets/ripple-mark-light.svg',
			},
			favicon: '/favicon.svg',
			social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/ivanzamarro/ripple' }],
			editLink: { baseUrl: 'https://github.com/ivanzamarro/ripple/edit/main/website/' },
			lastUpdated: true,
			customCss: ['./src/styles/theme.css'],
			components: { Banner: './src/components/Banner.astro' },
			plugins: [starlightLinksValidator({ errorOnLocalLinks: true })],
			sidebar: [
				{
					label: 'Start here',
					items: [{ autogenerate: { directory: 'start' } }],
				},
				{
					label: 'Learn',
					items: [{ autogenerate: { directory: 'learn' } }],
				},
				{
					label: 'Guides',
					items: [{ autogenerate: { directory: 'guides' } }],
				},
				{
					label: 'Reference',
					items: [{ autogenerate: { directory: 'reference' } }],
				},
				{
					label: 'Project',
					items: [
						{ label: 'Decision records', items: [{ autogenerate: { directory: 'project/decisions' } }] },
						{ slug: 'project/architecture' },
						{ slug: 'project/glossary' },
						...(hasChangelog ? [{ slug: 'project/changelog' }] : []),
					],
				},
			],
		}),
	],
});
