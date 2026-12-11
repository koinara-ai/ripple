import { describe, expect, it } from 'bun:test';
import { ompDaemonFolderIn, withoutShell } from '../herdr';

describe('The environment of a Herdr server or pane', () => {
  it("drops SHELL, so a pane's shell loads no personal profile, and keeps the rest", () => {
    const environment = { HOME: '/runs/r1/home', SHELL: '/bin/zsh', TERM: 'xterm-256color' };

    const kept = withoutShell(environment);

    expect(kept).toEqual({ HOME: '/runs/r1/home', TERM: 'xterm-256color' });
  });
});

describe("The folder of a Herdr run's OMP daemon", () => {
  it("is the run's own, inside its Herdr HOME, with a socket path short enough for macOS", () => {
    const herdrHome = '/var/folders/t9/2n9jxxxxxxxxxxxxxxxxxxxxxxxxgn/T/ripple-herdr-Ab12Cd';

    const folder = ompDaemonFolderIn(herdrHome);

    expect({
      inside: folder.startsWith(`${herdrHome}/`),
      socketFits: `${folder}/daemon.sock`.length < 104,
    }).toEqual({ inside: true, socketFits: true });
  });
});
