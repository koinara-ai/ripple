// The command that starts `ripple serve`, under an open-file limit when a run asks for one. The
// limit is set the way a shell sets it, then the daemon replaces the shell. `ulimit -n` sets the
// soft and the hard limit; `ulimit -S -n` the soft limit alone, as launchd's default of 256 does,
// which Bun raises to the hard limit when it starts.

export type FileLimits = { softAndHard: number | undefined; softOnly: number | undefined };

export const serveCommand = (serve: string[], limits: FileLimits): string[] => {
  const ulimit =
    limits.softAndHard !== undefined
      ? `ulimit -n ${limits.softAndHard}`
      : limits.softOnly !== undefined
        ? `ulimit -S -n ${limits.softOnly}`
        : undefined;
  return ulimit === undefined ? serve : ['/bin/sh', '-c', `${ulimit} && exec "$@"`, 'sh', ...serve];
};
