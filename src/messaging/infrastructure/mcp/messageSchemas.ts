import type { JsonSchemaType } from '@modelcontextprotocol/server';

// The output shapes of messages that several tools return (overview, Shapes). Output schemas never
// close an object or list a string's values, so a later field, kind or state stays valid (ADR 0017).

const questionStateSchema: JsonSchemaType = {
  type: 'object',
  properties: {
    state: { type: 'string' },
    answer: { type: 'string' },
    cause: { type: 'string' },
    removed: { type: 'string' },
  },
  required: ['state'],
};

export const messageSummarySchema: JsonSchemaType = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    kind: { type: 'string' },
    from: { type: 'string' },
    to: { type: 'string' },
    conversation: { type: 'string' },
    reply_to: { type: 'string' },
    sent_at: { type: 'string' },
    state: { type: 'string' },
    question: questionStateSchema,
  },
  required: ['id', 'kind', 'from', 'to', 'conversation', 'sent_at', 'state'],
};

// A message as read and wait return it: its summary and then its body.
export const messageSchema: JsonSchemaType = {
  type: 'object',
  properties: {
    ...messageSummarySchema.properties,
    trust: { type: 'string' },
    body: { type: 'string' },
  },
  required: [...(messageSummarySchema.required ?? []), 'body'],
};

export const receiptSchema: JsonSchemaType = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    conversation: { type: 'string' },
    to: { type: 'string' },
    sent_at: { type: 'string' },
    replay: { type: 'boolean' },
  },
  required: ['id', 'conversation', 'to', 'sent_at', 'replay'],
};

const messageOutlineSchema: JsonSchemaType = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    from: { type: 'string' },
    kind: { type: 'string' },
    sent_at: { type: 'string' },
  },
  required: ['id', 'from', 'kind', 'sent_at'],
};

// A conversation as the conversations listing shows it (overview, Shapes).
export const conversationEntrySchema: JsonSchemaType = {
  type: 'object',
  properties: {
    conversation: { type: 'string' },
    with: { type: 'string' },
    first: messageOutlineSchema,
    latest: messageOutlineSchema,
    count: { type: 'integer' },
    open: { type: 'integer' },
    has_result: { type: 'boolean' },
  },
  required: ['conversation', 'with', 'first', 'latest', 'count', 'open', 'has_result'],
};
