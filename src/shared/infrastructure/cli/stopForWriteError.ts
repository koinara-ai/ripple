import { CommandFailure } from './CommandFailure';

// A reader that closed its end of the output, as head does, stops a streaming command as SIGINT
// does (ADR 0029). Any other write error, such as a full disk, stops it with a failure.
export const stopForWriteError = (stop: AbortController, error: Error): void => {
  if ('code' in error && error.code === 'EPIPE') {
    stop.abort();
    return;
  }
  stop.abort(new CommandFailure(`Cannot write the output: ${error.message}.`, 1));
};
