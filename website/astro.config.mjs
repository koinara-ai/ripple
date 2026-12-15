// @ts-check
import starlight from '@astrojs/starlight';
import { defineConfig } from 'astro/config';
import starlightLinksValidator from 'starlight-links-validator';


export default defineConfig({
	site: 'https://koinara-ai.github.io',
	base: '/ripple',
	trailingSlash: 'always',
	// The removed status and alternatives pages keep their old URLs working.
	redirects: {
		'/start/status/': '/ripple/guides/connect-a-harness/#verified-harnesses',
		'/start/alternatives/': '/ripple/start/introduction/',
	},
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
			social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/koinara-ai/ripple' }],
			editLink: { baseUrl: 'https://github.com/koinara-ai/ripple/edit/main/website/' },
			lastUpdated: true,
			head: [
				{
					tag: 'link',
					attrs: { rel: 'alternate', type: 'text/plain', href: '/ripple/llms.txt', title: 'Index of the docs for agents' },
				},
			],
			customCss: ['./src/styles/theme.css'],
			components: {
				Banner: './src/components/Banner.astro',
				Hero: './src/components/Hero.astro',
			},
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
			],
		}),
	],
});
