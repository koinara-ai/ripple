// Checks that every link in the built llms.txt resolves to a page the build wrote. Runs after astro build.
import { join } from 'node:path';

const site = join(import.meta.dir, '..', 'dist');
// The site's URL and base (astro.config.mjs); every link of the index starts with them.
const base = 'https://ivanzamarro.github.io/ripple/';

const index = await Bun.file(join(site, 'llms.txt')).text();
const links = [...index.matchAll(/\]\((https:\/\/[^)\s]+)\)/g)].map((match) => match[1] ?? '');
if (links.length === 0) {
	console.error('llms.txt lists no page');
	process.exit(1);
}

const missing: string[] = [];
for (const url of links) {
	if (!url.startsWith(base)) {
		missing.push(url);
		continue;
	}
	const path = url.slice(base.length);
	const file = path === '' || path.endsWith('/') ? join(site, path, 'index.html') : join(site, path);
	if (!(await Bun.file(file).exists())) missing.push(url);
}

if (missing.length > 0) {
	console.error(`llms.txt links to ${missing.length} page(s) the build did not write:\n${missing.join('\n')}`);
	process.exit(1);
}
console.log(`llms.txt: all ${links.length} links resolve`);
