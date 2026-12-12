// A reply as the MCP endpoint passes it: the authenticated replier, the token its call came with
// and the tool's arguments.
export type ReplyToMessageRequest = {
  replier: string;
  token: string;
  message: string;
  kind: string;
  body: string;
  idempotencyKey?: string;
};
