import { describe, expect, it, spyOn } from 'bun:test';
import { DomainError } from '../../../../shared/domain/DomainError';
import {
  refuseUnknownArguments,
  toolRefusal,
  toolSuccess,
} from '../../../infrastructure/mcp/toolResults';

describe('Tool results', () => {
  it('return the result as structured content and as the same compact JSON text', () => {
    const result = toolSuccess({ you: 'builder-1' });

    expect(result).toEqual({
      content: [{ type: 'text', text: '{"you":"builder-1"}' }],
      structuredContent: { you: 'builder-1' },
    });
  });

  it('turn a domain refusal into a tool error carrying its code, message and details', () => {
    const refusal = DomainError.createValidation('invalid_argument', 'name must be a string.', {
      argument: 'name',
    });

    const result = toolRefusal(refusal);

    expect(result).toEqual({
      isError: true,
      content: [
        {
          type: 'text',
          text: '{"error":{"code":"invalid_argument","message":"name must be a string.","argument":"name"}}',
        },
      ],
    });
  });

  it('answer an unexpected failure with internal_error and no detail of the failure', () => {
    const log = spyOn(console, 'error').mockImplementation(() => undefined);

    const result = toolRefusal(new Error('SQLITE_IOERR at /secret/path'));

    expect(result).toEqual({
      isError: true,
      content: [
        {
          type: 'text',
          text: '{"error":{"code":"internal_error","message":"Ripple failed on its side. Call the tool again once, and tell your operator if it fails again."}}',
        },
      ],
    });
    log.mockRestore();
  });

  it('refuse an unknown argument, naming it and the arguments the tool takes', () => {
    const args = { timeout: 5 };

    const refuse = () => refuseUnknownArguments(args, ['timeout_seconds']);

    expect(refuse).toThrow('Unknown argument "timeout". This tool takes timeout_seconds.');
  });
});
