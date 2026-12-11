// A search as the MCP endpoint and the operator API pass it: the agent whose messages are searched
// and the criteria given, each still unchecked.
export type SearchMessagesRequest = {
  agent: string;
  text?: string;
  from?: string;
  kind?: string;
  cursor?: string;
};
