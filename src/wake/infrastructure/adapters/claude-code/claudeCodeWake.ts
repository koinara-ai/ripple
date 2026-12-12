import type { WakeKind } from '@/wake/infrastructure/WakeKind';
import { ClaudeCodeHints } from './ClaudeCodeHints';
import { ClaudeCodeNotifier } from './ClaudeCodeNotifier';
import { claudeCodeHeaders } from './claudeCodeHeaders';
import { SocketClaudeCodeInbox } from './SocketClaudeCodeInbox';

const socketHelper = `printf '{"${claudeCodeHeaders.socket}":"%s"}' "$CLAUDE_CODE_MESSAGING_SOCKET"`;

// Waking through Claude Code's inbox socket (ADR 0028): a Claude Code session reports its socket
// through a headersHelper, the one place that sees it; OpenCode and OMP have no inbox to report. The notifier posts the pointer to that socket.
export const claudeCodeWake: WakeKind = {
  additionsFor: (harness) => ({
    headersFromEnvironment: {},
    keys: harness === 'claude-code' ? { headersHelper: socketHelper } : {},
  }),
  bind: (countNews) => {
    const hints = new ClaudeCodeHints();
    const notifier = new ClaudeCodeNotifier(hints, new SocketClaudeCodeInbox(), countNews);
    return {
      notifier,
      recordHint: (agentName, headers) => hints.record(agentName, headers),
      close: () => notifier.close(),
    };
  },
};
