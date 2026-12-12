import { homedir } from 'node:os';
import { join } from 'node:path';
import type { WakeKind } from '@/wake/infrastructure/WakeKind';
import { HerdrHints } from './HerdrHints';
import { HerdrNotifier } from './HerdrNotifier';
import { herdrHeaders } from './herdrHeaders';
import { SocketHerdrClient } from './SocketHerdrClient';

// Herdr's own default: HERDR_SOCKET_PATH, else the socket under its config directory.
export const defaultHerdrSocket = (
  environment: Record<string, string | undefined>,
  homeDirectory: string,
): string => environment.HERDR_SOCKET_PATH ?? join(homeDirectory, '.config', 'herdr', 'herdr.sock');

// Waking through Herdr (ADR 0022): every session reports its pane through two headers that its
// harness fills from the pane's environment, whatever the harness, and the notifier types a pointer
// into the pane of an idle agent.
export const herdrWake: WakeKind = {
  additionsFor: () => ({
    headersFromEnvironment: {
      [herdrHeaders.pane]: 'HERDR_PANE_ID',
      [herdrHeaders.socket]: 'HERDR_SOCKET_PATH',
    },
    keys: {},
  }),
  bind: (countNews) => {
    const hints = new HerdrHints();
    const notifier = new HerdrNotifier(
      hints,
      new SocketHerdrClient(defaultHerdrSocket(process.env, homedir())),
      countNews,
    );
    return {
      notifier,
      recordHint: (agentName, headers) => hints.record(agentName, headers),
      close: () => notifier.close(),
    };
  },
};
