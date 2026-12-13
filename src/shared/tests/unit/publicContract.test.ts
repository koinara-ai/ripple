import { describe, expect, it } from 'bun:test';
import { refusalCodes } from '@/shared/domain/DomainError';
import { exitCodes } from '@/shared/infrastructure/cli/CommandFailure';
import {
  type ContractTool,
  contractProblems,
  readContractCodes,
  readContractExitCodes,
  readContractTools,
} from '@/shared/tests/publicContract';

const tool = (overrides: Partial<ContractTool> = {}): ContractTool => ({
  name: 'probe',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  outputSchema: { type: 'object', properties: { ok: { type: 'boolean' } } },
  ...overrides,
});

describe('The rules over the committed public contract', () => {
  it('hold for every tool the daemon serves', () => {
    expect(contractProblems(readContractTools())).toEqual([]);
  });

  it('hold for a tool that keeps them', () => {
    expect(contractProblems([tool()])).toEqual([]);
  });

  it('refuse an input schema that leaves its object open', () => {
    const open = tool({ inputSchema: { type: 'object', properties: {} } });

    expect(contractProblems([open])).toEqual(['probe: the input schema must close its object']);
  });

  it('refuse an output schema that closes an object at any depth', () => {
    const closed = tool({
      outputSchema: {
        type: 'object',
        properties: {
          list: {
            type: 'array',
            items: { anyOf: [{ type: 'object', additionalProperties: false }] },
          },
        },
      },
    });

    expect(contractProblems([closed])).toEqual(['probe: an output schema never closes an object']);
  });

  it("refuse an output schema that lists a string's values at any depth", () => {
    const listed = tool({
      outputSchema: {
        type: 'object',
        properties: { item: { type: 'object', properties: { state: { enum: ['a', 'b'] } } } },
      },
    });

    expect(contractProblems([listed])).toEqual([
      "probe: an output schema never lists a string's values",
    ]);
  });

  it('refuse an output root that is not an object', () => {
    const array = tool({ outputSchema: { type: 'array', items: { type: 'string' } } });

    expect(contractProblems([array])).toEqual(['probe: the output root must be an object']);
  });

  it('refuse a tool name that is not one lowercase word', () => {
    expect(contractProblems([tool({ name: 'send_message' })])).toEqual([
      'send_message: a tool name is one lowercase word',
    ]);
  });
});

// The e2e test proves the snapshot equals the wire; these tie the code's own lists to it, so a
// change to either list fails without a daemon.
describe('The code lists of the public contract', () => {
  it('hold every refusal code but the four only the HTTP layer writes', () => {
    const wireOnly = ['internal_error', 'route_unknown', 'token_missing', 'version_mismatch'];

    expect<string[]>([...refusalCodes].toSorted()).toEqual(
      readContractCodes().filter((code) => !wireOnly.includes(code)),
    );
  });

  it('hold every exit code', () => {
    expect<number[]>([...exitCodes]).toEqual(readContractExitCodes());
  });
});
