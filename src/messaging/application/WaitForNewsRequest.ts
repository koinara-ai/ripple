// A wait as the MCP endpoint passes it: the authenticated agent, the token its call came with,
// the tool's timeout, and the client's abort.
export type WaitForNewsRequest = {
  waiter: string;
  token: string;
  timeoutSeconds?: number;
  abort: AbortSignal;
};
