import { describe, expect, it } from 'bun:test';
import { refuseUnknownArguments } from '../../../infrastructure/mcp/toolArguments';

describe('Tool arguments', () => {
  it('refuse an unknown argument, naming it and the arguments the tool takes', () => {
    const args = { timeout: 5 };

    const refuse = () => refuseUnknownArguments(args, ['timeout_seconds']);

    expect(refuse).toThrow('Unknown argument "timeout". This tool takes timeout_seconds.');
  });
});
