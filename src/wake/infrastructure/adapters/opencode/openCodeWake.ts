import { homedir } from 'node:os';
import { join } from 'node:path';
import { debugSinkFor } from '@/wake/infrastructure/debugSinkFor';
import type { WakeKind } from '@/wake/infrastructure/WakeKind';
import { FetchOpenCodeClient } from './FetchOpenCodeClient';
import { OpenCodeHints } from './OpenCodeHints';
import { OpenCodeNotifier } from './OpenCodeNotifier';

// OpenCode's own place for its service file: an empty XDG_STATE_HOME counts as unset.
export const openCodeServiceFile = (
  environment: Record<string, string | undefined>,
  homeDirectory: string,
): string =>
  join(
    environment.XDG_STATE_HOME || join(homeDirectory, '.local', 'state'),
    'opencode',
    'service.json',
  );

// Waking through OpenCode's shared service (ADR 0037): OpenCode sends the session of every tool
// call in its metadata, so no harness entry gets anything, and the notifier queues a pointer in the
// session of an idle agent through the service's API.
export const openCodeWake: WakeKind = {
  additionsFor: () => ({ headersFromEnvironment: {}, keys: {} }),
  bind: (countNews) =>
    new OpenCodeNotifier(
      new OpenCodeHints(),
      new FetchOpenCodeClient(openCodeServiceFile(process.env, homedir())),
      countNews,
      { debug: debugSinkFor(process.env) },
    ),
};
