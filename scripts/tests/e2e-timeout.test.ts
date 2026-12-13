import { expect, it } from 'bun:test';
import { join } from 'node:path';

// `setDefaultTimeout` holds for one file only, so each e2e file sets the e2e timeout itself (#158).
it('has every e2e file set the e2e default timeout', async () => {
  const source = join(import.meta.dir, '..', '..', 'src');
  const files = [...new Bun.Glob('*/tests/e2e/*.e2e.test.ts').scanSync(source)];
  const without = [];
  for (const file of files) {
    if (!(await Bun.file(join(source, file)).text()).includes('setDefaultTimeout(e2eTimeoutMs)')) {
      without.push(file);
    }
  }
  expect(files.length).toBeGreaterThan(20);
  expect(without).toEqual([]);
});
