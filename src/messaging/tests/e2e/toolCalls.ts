import { expect } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';

// What an MCP client sees of a tool call, read as ADR 0017 shapes it.

export type ToolResult = Awaited<ReturnType<Client['callTool']>>;

export const messageIdFormat = /^msg_[0-9a-hjkmnp-tv-z]{20}$/;
export const timestampFormat = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

export const textOf = (result: ToolResult): string => {
  const [block] = result.content;
  return block?.type === 'text' ? block.text : '';
};

// A success carries its structured content, and the same JSON as its one text block (ADR 0017).
// The text is built before any matching, because Bun's toMatchObject can rewrite what it matches.
export const successOf = (result: ToolResult): Record<string, unknown> => {
  const text = JSON.stringify(result.structuredContent);
  expect(result.isError).toBeFalsy();
  expect(textOf(result)).toBe(text);
  return JSON.parse(text);
};

// A refusal carries no structured content and one text block, {"error":{...}} (ADR 0017).
export const refusalOf = (result: ToolResult): Record<string, unknown> => {
  expect(result.isError).toBe(true);
  expect(result.structuredContent).toBeUndefined();
  return JSON.parse(textOf(result)).error;
};
