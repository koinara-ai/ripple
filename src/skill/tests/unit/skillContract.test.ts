import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type ContractTool,
  readContractCodes,
  readContractTools,
} from '@/shared/tests/publicContract';

// The skill names tools, arguments, kinds and codes; the committed contract, which the e2e test
// proves equal to the wire, is what they must match (ADRs 0007 and 0019).

const skillPath = join(import.meta.dir, '..', '..', '..', '..', 'skills', 'ripple', 'SKILL.md');

const section = (skill: string, heading: string) =>
  skill.split(`\n## ${heading}\n`)[1]?.split('\n## ')[0] ?? '';

const ticked = (text: string) => [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? '');

// The rows of a table whose first cell is one ticked word, as [word, the other cells]. The
// header stands above the separator line, so it is never a row.
const rows = (text: string) =>
  [...(text.split(/^\| --- .*$/m)[1] ?? '').matchAll(/^\| `([a-z_]+)` \|(.*)\|$/gm)].map(
    (match) => ({
      first: match[1] ?? '',
      cells: (match[2] ?? '').split(' | '),
    }),
  );

// In the arguments cell, the names stand outside parentheses and values such as kinds inside.
const toolsOf = (skill: string) =>
  rows(section(skill, 'Reaching the tools')).map(({ first, cells }) => {
    const argumentsCell = cells.at(-1) ?? '';
    return {
      name: first,
      arguments: ticked(argumentsCell.replace(/\([^)]*\)/g, '')),
      kinds: ticked(/`kind` \(([^)]*)\)/.exec(argumentsCell)?.[1] ?? ''),
    };
  });

const kindsOf = (skill: string) => rows(section(skill, 'Kinds')).map(({ first }) => first);

const codesOf = (skill: string) =>
  rows(section(skill, 'When a call is refused')).map(({ first }) => first);

const kindEnum = (tool: ContractTool | undefined): string[] =>
  Object(Object(tool?.inputSchema.properties).kind).enum ?? [];

const problemsOf = (skill: string, tools: ContractTool[], codes: string[]): string[] => {
  const named = toolsOf(skill);
  const served = tools.map((tool) => tool.name);
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  const sendKinds = kindEnum(byName.get('send'));
  const replyKinds = kindEnum(byName.get('reply'));
  return [
    ...served
      .filter((name) => !named.some((tool) => tool.name === name))
      .map((name) => `the skill does not name the tool ${name}`),
    ...named.flatMap((tool) => {
      const schema = byName.get(tool.name);
      if (schema === undefined) {
        return [`the skill names the tool ${tool.name}, which the daemon does not serve`];
      }
      const properties = Object.keys(Object(schema.inputSchema.properties));
      return [
        ...tool.arguments
          .filter((argument) => !properties.includes(argument))
          .map(
            (argument) =>
              `${tool.name}: the skill names the argument ${argument}, which it does not take`,
          ),
        ...properties
          .filter((property) => !tool.arguments.includes(property))
          .map((property) => `${tool.name}: the skill does not name the argument ${property}`),
      ];
    }),
    // send and reply write a kind, so their rows must list theirs; search's kind is only a filter,
    // whose values the Kinds table gives. A row that lists kinds lists them all.
    ...named
      .filter((tool) => tool.kinds.length > 0 || ['send', 'reply'].includes(tool.name))
      .filter(
        (tool) =>
          tool.kinds.toSorted().join() !== kindEnum(byName.get(tool.name)).toSorted().join(),
      )
      .map((tool) => `${tool.name}: the skill's kinds differ from the schema's`),
    ...(kindsOf(skill).toSorted().join() ===
    [...new Set([...sendKinds, ...replyKinds])].toSorted().join()
      ? []
      : ['the Kinds table differs from the kinds send and reply accept']),
    ...codesOf(skill)
      .filter((code) => !codes.includes(code))
      .map((code) => `the skill names the code ${code}, which Ripple never returns`),
  ];
};

describe('The skill against the public contract', () => {
  const skill = readFileSync(skillPath, 'utf8');
  const tools = readContractTools();
  const codes = readContractCodes();

  it('names every tool, argument, kind and code as the contract has them', () => {
    expect(problemsOf(skill, tools, codes)).toEqual([]);
  });

  it('finds every tool, argument, kind and code it checks', () => {
    expect(toolsOf(skill).length).toBe(tools.length);
    expect(toolsOf(skill).find((tool) => tool.name === 'send')).toEqual({
      name: 'send',
      arguments: ['to', 'kind', 'body', 'idempotency_key'],
      kinds: ['note', 'question', 'result'],
    });
    expect(kindsOf(skill)).toEqual(['note', 'question', 'answer', 'result']);
    expect(codesOf(skill)).toEqual([
      'invalid_argument',
      'body_too_long',
      'address_unsupported',
      'recipient_unknown',
      'recipient_removed',
      'recipient_self',
      'message_unknown',
      'not_recipient',
      'not_sender',
      'not_a_question',
      'question_answered',
      'question_abandoned',
      'idempotency_key_conflict',
      'message_refused',
      'hook_failed',
      'answer_held',
      'message_withheld',
      'token_invalid',
      'internal_error',
    ]);
  });

  it('refuses a tools table that drops a tool or adds one', () => {
    const dropped = skill.replace(/^\| `news` \|.*\n/m, '');
    const added = skill.replace(/^(\| `news` \|.*\n)/m, '$1| `ping` | Pings. | none |\n');

    expect(problemsOf(dropped, tools, codes)).toEqual(['the skill does not name the tool news']);
    expect(problemsOf(added, tools, codes)).toEqual([
      'the skill names the tool ping, which the daemon does not serve',
    ]);
  });

  it('refuses an argument the schema does not have, and a missing one', () => {
    const unknown = skill.replace('| `cursor` (optional) |', '| `cursor` (optional), `limit` |');
    const missing = skill.replace(
      '`body`, `idempotency_key` (optional) |\n| `reply`',
      '`body` |\n| `reply`',
    );

    expect(problemsOf(unknown, tools, codes)).toEqual([
      'inbox: the skill names the argument limit, which it does not take',
    ]);
    expect(problemsOf(missing, tools, codes)).toEqual([
      'send: the skill does not name the argument idempotency_key',
    ]);
  });

  it('refuses a code Ripple never returns', () => {
    const unknown = skill.replace(
      '| `body_too_long` |',
      '| `body_too_large` | Shorten it. |\n| `body_too_long` |',
    );

    expect(problemsOf(unknown, tools, codes)).toEqual([
      'the skill names the code body_too_large, which Ripple never returns',
    ]);
  });

  it('refuses a kind the schema does not accept', () => {
    const inTable = skill.replace(
      '| `result` | report the outcome',
      '| `status` | report progress | nothing |\n| `result` | report the outcome',
    );
    const inTools = skill.replace(
      '(`note`, `question` or `result`)',
      '(`note`, `question`, `status` or `result`)',
    );

    expect(problemsOf(inTable, tools, codes)).toEqual([
      'the Kinds table differs from the kinds send and reply accept',
    ]);
    expect(problemsOf(inTools, tools, codes)).toEqual([
      "send: the skill's kinds differ from the schema's",
    ]);
  });

  it('refuses a send row that drops its kinds', () => {
    const dropped = skill.replace('`kind` (`note`, `question` or `result`)', '`kind`');

    expect(problemsOf(dropped, tools, codes)).toEqual([
      "send: the skill's kinds differ from the schema's",
    ]);
  });
});
