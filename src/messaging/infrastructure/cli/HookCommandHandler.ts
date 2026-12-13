import { Reason } from '@/messaging/domain/value-objects/Reason';
import type { Maybe } from '@/shared/domain/Maybe';
import type { CommandOutput } from '@/shared/infrastructure/cli/CommandFailure';
import type { DaemonClient, HookEntry } from '@/shared/infrastructure/cli/DaemonClient';
import { formatTable } from '@/shared/infrastructure/cli/formatTable';

const textOr = (text: Maybe<string>, absent: string): string =>
  text.fold(
    () => absent,
    (value) => value,
  );

// A built-in hook's decision with its rate, or the program a command hook runs with its timeout
// and, at a gate, its on_failure.
// A run is printed on a terminal: no character of it can move the cursor or break the row.
const actionOf = ({ decide, rate, command }: HookEntry): string =>
  command.fold(
    () =>
      `${decide.getOrThrow()}${rate.fold(
        () => '',
        ({ messages, seconds }) => ` at ${messages} in ${seconds}s`,
      )}`,
    ({ run, timeoutMs, onFailure }) => {
      const argv = run.join(' ');
      const failure = onFailure.fold(
        () => '',
        (value) => `, ${value}`,
      );
      return `run ${Reason.cleaned(argv, argv.length)} (${timeoutMs} ms${failure})`;
    },
  );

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
