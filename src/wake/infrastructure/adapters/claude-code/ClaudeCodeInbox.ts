// What the notifier needs from Claude Code's cross-session messaging (ADR 0028): post a line of
// text to a session's inbox socket, as a peer.
export interface ClaudeCodeInbox {
  // `wanted` is asked once the socket is checked, right before connecting: false posts nothing.
  post(socket: string, text: string, wanted: () => boolean): Promise<void>;
  // Ends every open connection; every later post fails at once.
  close(): void;
}
