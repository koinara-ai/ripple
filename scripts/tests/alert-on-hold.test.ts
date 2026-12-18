import { describe, expect, it } from 'bun:test';
import { alertCommand } from '../../examples/hooks/alertOnHold';

const held = {
  on: 'held',
  message: { id: 'msg_a1', kind: 'result', from: 'builder-1', to: 'coordinator' },
};
const text = 'Held result msg_a1 from builder-1 to coordinator. Run: ripple hold list';

describe('The alert-on-hold example hook', () => {
  it('alerts with osascript on macOS, the text being an argument of the script', () => {
    const command = alertCommand(held, 'darwin');

    expect(command?.[0]).toBe('osascript');
    expect(command?.at(-1)).toBe(text);
    expect(command?.join(' ')).not.toContain(`"${text}`);
  });

  it('alerts with notify-send on Linux', () => {
    expect(alertCommand(held, 'linux')).toEqual(['notify-send', 'Ripple holds a message', text]);
  });

  it('posts to the URL instead when one is set', () => {
    const command = alertCommand(held, 'linux', 'https://hooks.example/x');

    expect(command?.[0]).toBe('curl');
    expect(command?.slice(-2)).toEqual([text, 'https://hooks.example/x']);
  });

  it('does nothing for an event that is no hold', () => {
    expect(alertCommand({ ...held, on: 'sent' }, 'linux')).toBeNull();
  });

  it('runs as a program: an event on standard input, an exit 0 when nothing is held', async () => {
    const run = Bun.spawn(['bun', `${import.meta.dir}/../../examples/hooks/alertOnHold.ts`], {
      stdin: new Blob([JSON.stringify({ ...held, on: 'sent' })]),
    });

    expect(await run.exited).toBe(0);
  });
});
