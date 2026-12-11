import type {
  CallToolResult,
  JsonSchemaType,
  JsonSchemaValidator,
  jsonSchemaValidator,
} from '@modelcontextprotocol/server';
import { fromJsonSchema } from '@modelcontextprotocol/server';
import { DomainError } from '../../../shared/domain/DomainError';

// ADR 0017: Ripple checks arguments itself, so its refusals carry a code. The SDK's own validation
// would answer first without one, so the advertised schemas run through a validator that accepts all.
const acceptEverything: jsonSchemaValidator = {
  getValidator<Value>(): JsonSchemaValidator<Value> {
    return (input) => ({ valid: true, data: input as Value, errorMessage: undefined });
  },
};

export const toolSchema = (schema: JsonSchemaType) =>
  fromJsonSchema<Record<string, unknown>>(schema, acceptEverything);

export const toolSuccess = (structuredContent: Record<string, unknown>): CallToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(structuredContent) }],
  structuredContent,
});

const toolError = (error: Record<string, unknown>): CallToolResult => ({
  isError: true,
  content: [{ type: 'text', text: JSON.stringify({ error }) }],
});

export const toolRefusal = (error: unknown): CallToolResult => {
  if (error instanceof DomainError) {
    return toolError({ code: error.code, message: error.message, ...error.details });
  }
  console.error('ripple: a tool failed:', error);
  return toolError({
    code: 'internal_error',
    message:
      'Ripple failed on its side. Call the tool again once, and tell your operator if it fails again.',
  });
};

export const refuseUnknownArguments = (args: Record<string, unknown>, accepted: string[]): void => {
  const unknown = Object.keys(args).find((name) => !accepted.includes(name));
  if (unknown === undefined) {
    return;
  }
  const takes =
    accepted.length === 0
      ? 'This tool takes no arguments.'
      : `This tool takes ${accepted.join(', ')}.`;
  throw DomainError.createValidation(
    'invalid_argument',
    `Unknown argument "${unknown}". ${takes}`,
    {
      argument: unknown,
    },
  );
};
