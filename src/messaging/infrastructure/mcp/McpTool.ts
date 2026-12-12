import type { CallToolResult } from '@modelcontextprotocol/server';
import type { ToolCall } from './ToolCall';
import { refuseUnknownArguments } from './toolArguments';
import { toolRefusal, type toolSchema, toolSuccess } from './toolResults';

// Every Ripple tool advertises raw JSON Schemas and its hints (ADRs 0014 and 0017).
export type ToolDefinition = {
  title: string;
  description: string;
  inputSchema: ReturnType<typeof toolSchema>;
  outputSchema: ReturnType<typeof toolSchema>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint: boolean;
  };
};

// One agent tool, declared once: what it advertises, and how its arguments become a use-case call.
// It answers its result, or throws its refusal.
export type McpTool = {
  readonly definition: ToolDefinition;
  handle(
    caller: string,
    args: Record<string, unknown>,
    call: ToolCall,
  ): Promise<Record<string, unknown>>;
};

const acceptedArguments = (definition: ToolDefinition): string[] =>
  Object.keys(
    // Stryker disable next-line StringLiteral,ObjectLiteral: fromJsonSchema's input() ignores its options and gives the schema as written
    Object(definition.inputSchema['~standard'].jsonSchema.input({ target: 'draft-2020-12' }))
      .properties ?? {},
  );

// A tool's call as an agent gets it: an argument its input schema does not name is refused, a
// result is a success and a refusal a tool error (ADR 0017).
export const callTool = async (
  tool: McpTool,
  caller: string,
  args: Record<string, unknown>,
  call: ToolCall,
): Promise<CallToolResult> => {
  try {
    refuseUnknownArguments(args, acceptedArguments(tool.definition));
    return toolSuccess(await tool.handle(caller, args, call));
  } catch (error) {
    return toolRefusal(error);
  }
};
