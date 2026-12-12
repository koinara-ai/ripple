// A send as the MCP endpoint passes it: the authenticated sender, the token its call came with and
// the tool's arguments, with a single name given as the list of that name (ADR 0026).
export type SendMessageRequest = {
  sender: string;
  token: string;
  to: string[];
  kind: string;
  body: string;
  idempotencyKey?: string;
};
