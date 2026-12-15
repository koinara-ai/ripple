import { afterAll, afterEach, beforeEach } from 'bun:test';
import { rm } from 'node:fs/promises';
import type { Subprocess } from 'bun';

// Every long-running child the test helpers spawn, so that a test that fails, times out or forgets
// to stop one leaves nothing running (#373). Preloaded (bunfig.toml), so its hooks are global: a
// helper's own hooks would bind only to the first test file that imports it.
const running = new Set<Subprocess>();
let startedInTest: Set<Subprocess> | undefined;

export const tracked = <Child extends Subprocess>(child: Child): Child => {
  running.add(child);
  startedInTest?.add(child);
  void child.exited.then(() => running.delete(child));
  return child;
};

const killAll = async (children: Iterable<Subprocess>) => {
  const left = [...children].filter((child) => running.has(child));
  for (const child of left) {
    child.kill('SIGKILL');
  }
  await Promise.all(left.map((child) => child.exited));
};

beforeEach(() => {
  startedInTest = new Set();
});

// Runs after the file's own afterEach, so a test's stop still sees its child running.
afterEach(async () => {
  const children = startedInTest ?? [];
  startedInTest = undefined;
  await killAll(children);
});

// Every data directory an e2e helper created: removed once the file ends, even when its tests failed (#10).
const directories = new Set<string>();

export const trackedDirectory = (directory: string) => {
  directories.add(directory);
  return directory;
};

// What a beforeAll started and no afterAll stopped. Bun fires no process exit event under bun test.
afterAll(async () => {
  await killAll(running);
  await Promise.all(
    [...directories].map((directory) => rm(directory, { recursive: true, force: true })),
  );
  directories.clear();
});
