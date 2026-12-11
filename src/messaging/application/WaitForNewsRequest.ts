// A wait as the MCP endpoint passes it: the authenticated agent, the token its call came with and
// the tool's timeout. The client's abort travels beside it, as it is no value.
export type WaitForNewsRequest = {
  waiter: string;
  token: string;
  timeoutSeconds?: number;
};
