// A wait as the MCP endpoint passes it: the authenticated agent, the token its call came with and
// the tool's timeout. The client's abort travels beside it, as it is no value.
export type WaitForNewsRequest = {
  waiter: string;
  token: string;
  timeoutSeconds?: number;
  // Also acknowledge the notes and answers it returns (ADR 0008's amendment).
  acknowledge?: boolean;
};
