import { describe, expect, it } from 'bun:test';
import {
  type Declaration,
  findRepeatedDeclarations,
} from '@/configuration/infrastructure/file/repeatedDeclarations';
import { Maybe } from '@/shared/domain/Maybe';

const declared = (name: string, harnessConfiguration: string): Declaration => ({
  name: Maybe.some(name),
  harnessConfiguration: Maybe.some(harnessConfiguration),
});

describe('The repeated declarations of a configuration file', () => {
  it('finds none among agents with distinct names and files', () => {
    const declarations = [
      declared('coordinator', '/work/a.json'),
      declared('builder-1', '/work/b.json'),
    ];

    const repeats = findRepeatedDeclarations(declarations);

    expect(repeats).toEqual([]);
  });

  it('finds a second agent with a name already declared', () => {
    const declarations = [
      declared('builder-1', '/work/a.json'),
      declared('builder-1', '/work/b.json'),
    ];

    const repeats = findRepeatedDeclarations(declarations);

    expect(repeats).toEqual([
      {
        path: ['agent', 1, 'name'],
        message: 'agent[1].name "builder-1" is already the name of agent[0].',
      },
    ]);
  });

  it('finds a second agent with a harness configuration already declared', () => {
    const declarations = [
      declared('coordinator', '/work/a.json'),
      declared('builder-1', '/work/a.json'),
    ];

    const repeats = findRepeatedDeclarations(declarations);

    expect(repeats).toEqual([
      {
        path: ['agent', 1, 'mcp_config'],
        message: 'agent[1].mcp_config is already the harness configuration of agent[0].',
      },
    ]);
  });

  it('points every repeat at the first declaration', () => {
    const declarations = ['/work/a.json', '/work/b.json', '/work/c.json'].map((file) =>
      declared('builder-1', file),
    );

    const repeats = findRepeatedDeclarations(declarations);

    expect(repeats.map((repeat) => repeat.message)).toEqual([
      'agent[1].name "builder-1" is already the name of agent[0].',
      'agent[2].name "builder-1" is already the name of agent[0].',
    ]);
  });

  it('finds two files that differ only in case to be one', () => {
    const declarations = [declared('a', '/work/A/.mcp.json'), declared('b', '/work/a/.mcp.json')];

    const repeats = findRepeatedDeclarations(declarations);

    expect(repeats.map((repeat) => repeat.path)).toEqual([['agent', 1, 'mcp_config']]);
  });

  it('leaves out what the file does not give as text', () => {
    const declarations: Declaration[] = [
      { name: Maybe.none(), harnessConfiguration: Maybe.none() },
      { name: Maybe.none(), harnessConfiguration: Maybe.none() },
    ];

    const repeats = findRepeatedDeclarations(declarations);

    expect(repeats).toEqual([]);
  });

  it('finds a second agent whose file differs only in how an accent is spelled', () => {
    const declarations = [
      declared('coordinator', '/work/caf\u00e9.json'),
      declared('builder-1', '/work/cafe\u0301.json'),
    ];

    const repeats = findRepeatedDeclarations(declarations);

    expect(repeats).toEqual([
      {
        path: ['agent', 1, 'mcp_config'],
        message: 'agent[1].mcp_config is already the harness configuration of agent[0].',
      },
    ]);
  });
});
