import type { Maybe } from '@/shared/domain/Maybe';
import type { CommandOutput } from '@/shared/infrastructure/cli/CommandFailure';
import type { DaemonClient, HookEntry } from '@/shared/infrastructure/cli/DaemonClient';
import { formatTable } from '@/shared/infrastructure/cli/formatTable';

const textOr = (text: Maybe<string>, absent: string): string =>
  text.fold(
    () => absent,
    (value) => value,
  );

// shortcut: no reader loads a command hook, which has no decide, before #195, which names its
// command here.
const actionOf = ({ decide, rate }: HookEntry): string =>
  `${decide.getOrThrow()}${rate.fold(
    () => '',
    ({ messages, seconds }) => ` at ${messages} in ${seconds}s`,
  )}`;

// `ripple hook list`: the hooks the daemon runs, as a client of the operator API (ADR 0025).
export class HookCommandHandler {
  constructor(private readonly daemonClient: DaemonClient) {}

  async list(): Promise<CommandOutput> {
    const hooks = await this.daemonClient.listHooks();
    if (hooks.length === 0) {
      return { stdout: '', stderr: 'No hooks are loaded.\n' };
    }
    const rows = hooks.map((hook) => [
      hook.name,
      hook.on,
      textOr(hook.from, '*'),
      textOr(hook.to, '*'),
      textOr(hook.kind, '*'),
      actionOf(hook),
      hook.tellSender ? 'yes' : 'no',
      hook.isDefault ? 'yes' : 'no',
      textOr(hook.reason, ''),
    ]);
    return {
      stdout: formatTable(
        ['NAME', 'ON', 'FROM', 'TO', 'KIND', 'ACTION', 'TELL SENDER', 'DEFAULT', 'REASON'],
        rows,
      ),
      stderr: '',
    };
  }
}
