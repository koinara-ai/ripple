// What a harness session's raw transcript says, counted without publishing it: its Ripple wait
// calls and its tool errors, in the stream formats of Claude Code and OpenCode.

export type Session = { exitCode: number | 'timed out'; seconds: number; transcript: string };

const countIn = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

export const describeSession = (session: Session) => ({
  exitCode: session.exitCode,
  seconds: session.seconds,
  // Claude Code names the tool mcp__ripple__wait; OpenCode ripple_wait or ripple.wait.
  rippleWaitCalls:
    countIn(session.transcript, /"name":"mcp__ripple__wait"/g) +
    countIn(session.transcript, /"tool":"ripple[._]wait"/g),
  toolErrors:
    countIn(session.transcript, /"is_error":true/g) +
    countIn(session.transcript, /"status":"error"/g),
});
