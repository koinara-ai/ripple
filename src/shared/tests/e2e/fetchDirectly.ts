// A fetch to the daemon as the CLI sends it: no proxy, a new connection each time, and never printed.
export const fetchDirectly = (input: string | URL | Request, init?: RequestInit) =>
  fetch(input, { ...init, proxy: false, keepalive: false, verbose: false });
