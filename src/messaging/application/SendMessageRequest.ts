// A send as the MCP endpoint passes it: the authenticated sender and the tool's arguments.
export type SendMessageRequest = {
  sender: string;
  to: string;
  kind: string;
  body: string;
  idempotencyKey?: string;
};
