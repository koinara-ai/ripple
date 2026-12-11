import { describe, expect, it } from 'bun:test';
import { sweptProcessesOf } from '../herdr';

// Lines as `ps -axEww -o pid=,command=` prints them: the pid, the command line, then the environment.
const listing = (lines: string[]) => lines.join('\n');

describe('The processes the last sweep of a Herdr run stops', () => {
  it.each([
    [
      'a program run from the folder',
      '/runs/r1',
      '  301 /runs/r1/opencode-home/.cache/opencode/bin/opencode-pty daemon HOME=/runs/r1/opencode-home',
      [301],
    ],
    [
      "a daemon an agent detached, whose environment holds the run's config folder",
      '/runs/r1',
      '  302 /usr/local/bin/bun /opt/omp/cli.js __omp_worker_daemon TERM=xterm XDG_CONFIG_HOME=/runs/r1/harness-config PWD=/runs/r1/workspace',
      [302],
    ],
    [
      'a viewer of a file in the folder',
      '/runs/r1',
      '  303 tail -f /runs/r1/builder.pane.txt TERM=xterm-256color PWD=/home/ada',
      [],
    ],
    [
      "an operator's shell opened in the run's workspace",
      '/runs/r1',
      '  307 -zsh HOME=/home/ada PWD=/runs/r1/workspace XDG_CONFIG_HOME=/home/ada/.config',
      [],
    ],
    [
      'a program of a sibling folder that shares its prefix',
      '/runs/r1',
      '  304 /runs/r1-other/bin/sleep 30 XDG_CONFIG_HOME=/runs/r1-other/harness-config',
      [],
    ],
    [
      'a program of a folder whose name holds regex characters',
      '/runs/a.b+c(1)',
      '  305 /runs/a.b+c(1)/bin/sleep 30 HOME=/home/ada',
      [305],
    ],
    [
      'a program of a look-alike of that folder',
      '/runs/a.b+c(1)',
      '  306 /runs/aXbbc1/bin/sleep 30 HOME=/home/ada',
      [],
    ],
  ])('takes %s only when it belongs to the run', (_case, folder, line, expected) => {
    const swept = sweptProcessesOf(listing([line]), folder);

    expect(swept).toEqual(expected);
  });
});
