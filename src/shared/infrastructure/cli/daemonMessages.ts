import { CommandFailure } from './CommandFailure';

// The failures every client of the daemon reports in the same words, the operator's and
// `ripple call` alike (ADRs 0013, 0045).

export const daemonUrl = (port: number) => `http://127.0.0.1:${port}`;

export const cannotReach = (url: string) =>
  new CommandFailure(`Cannot reach the Ripple daemon at ${url}. Start it with ripple serve.`, 3);

export const didNotAnswer = (url: string, seconds: number) =>
  new CommandFailure(
    `The Ripple daemon at ${url} did not answer within ${seconds} s. Restart ripple serve.`,
    3,
  );

export const notRippleBody = (url: string, status: number) =>
  new CommandFailure(
    `The Ripple daemon at ${url} answered HTTP ${status} without a Ripple body.`,
    1,
  );
