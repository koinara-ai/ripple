// A reply as the MCP endpoint passes it: the authenticated replier and the tool's arguments.
export type ReplyToMessageRequest = {
  replier: string;
  message: string;
  kind: string;
  body: string;
  idempotencyKey?: string;
};
