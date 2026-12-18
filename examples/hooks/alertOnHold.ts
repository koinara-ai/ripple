#!/usr/bin/env bun
// An audit hook for `on = "held"`: it alerts the operator that a message is held.
// It never reads the body, which an audit event does not carry.
// shortcut: macOS, Linux and a URL only, upgrade when another channel is needed.

export type HeldEvent = {
  on: string;
  message: { id: string; kind: string; from: string; to: string };
};

/** The command that alerts the operator, or null when the event is no hold. */
export function alertCommand(event: HeldEvent, platform: string, url?: string): string[] | null {
  if (event.on !== 'held') return null;
  const { id, kind, from, to } = event.message;
  const text = `Held ${kind} ${id} from ${from} to ${to}. Run: ripple hold list`;
  if (url) return ['curl', '--fail', '--silent', '--max-time', '4', '--data', text, url];
  if (platform === 'darwin') {
    // The text is an argument of the script, never part of its source.
    return [
      'osascript',
      '-e',
      'on run argv',
      '-e',
      'display notification (item 1 of argv) with title "Ripple holds a message"',
      '-e',
      'end run',
      text,
    ];
  }
  return ['notify-send', 'Ripple holds a message', text];
}

if (import.meta.main) {
  const command = alertCommand(
    await Bun.stdin.json(),
    process.platform,
    process.env.RIPPLE_ALERT_URL,
  );
  if (command) process.exit((await Bun.spawn(command, { stdout: 'ignore' }).exited) === 0 ? 0 : 1);
}
