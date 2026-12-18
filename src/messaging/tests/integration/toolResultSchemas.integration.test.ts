import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { Client } from '@modelcontextprotocol/client';
import type { JsonSchemaType } from '@modelcontextprotocol/server';
import { AjvJsonSchemaValidator } from '@modelcontextprotocol/server/validators/ajv';
import { successOf } from '@/messaging/tests/e2e/toolCalls';
import { hookSetOf } from '@/messaging/tests/unit/domain/hookSetOf';
import {
  connectInProcess,
  type InProcessDaemon,
  startInProcessDaemon,
} from '@/shared/tests/integration/inProcessDaemon';

// Issue #278: every tool's success result, as an agent receives it, against the output schema the
// tool advertises. Output schemas leave objects open (ADR 0017), so the check closes every object
// first: a result field the schema does not declare then fails here.
const closed = (schema: unknown): unknown => {
  if (Array.isArray(schema)) {
    return schema.map(closed);
  }
  if (typeof schema !== 'object' || schema === null) {
    return schema;
  }
  const entries = Object.entries(schema).map(([key, value]) => [
    key,
    key === 'properties'
      ? Object.fromEntries(Object.entries(value).map(([name, child]) => [name, closed(child)]))
      : closed(value),
  ]);
  return {
    ...Object.fromEntries(entries),
    ...('properties' in schema ? { additionalProperties: false } : {}),
  };
};

const validator = new AjvJsonSchemaValidator();

describe('Every tool result, checked in-process against its advertised output schema', () => {
  let daemon: InProcessDaemon;
  let coordinator: Client;
  let builder: Client;
  let outputSchemas: Map<string, JsonSchemaType>;
  const checked = new Set<string>();

  beforeEach(async () => {
    daemon = await startInProcessDaemon();
    coordinator = await connectInProcess(daemon, await daemon.addAgent('coordinator'));
    builder = await connectInProcess(daemon, await daemon.addAgent('builder-1'));
    await daemon.addAgent('reviewer');
    const { tools } = await coordinator.listTools();
    outputSchemas = new Map(
      tools.map((tool) => [tool.name, closed(tool.outputSchema) as JsonSchemaType]),
    );
  });

  afterEach(async () => {
    await coordinator.close();
    await builder.close();
    await daemon.stop();
  });

  const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
    const result = successOf(await client.callTool({ name, arguments: args }));
    const schema = outputSchemas.get(name);
    expect(schema).toBeDefined();
    const check = validator.getValidator(schema ?? {})(result);
    expect({ tool: name, error: check.errorMessage }).toEqual({ tool: name, error: undefined });
    checked.add(name);
    return result;
  };

  it('holds for every result of a conversation that uses every tool', async () => {
    await call(builder, 'agents');
    const question = await call(coordinator, 'send', {
      to: 'builder-1',
      kind: 'question',
      body: 'Which parser?',
      idempotency_key: 'which-parser',
    });
    await call(coordinator, 'send', {
      to: ['builder-1', 'reviewer'],
      kind: 'note',
      body: 'Build the parser.',
    });
    const inbox = await call(builder, 'inbox');
    await call(builder, 'read', { ids: [question.id] });
    await call(builder, 'read');
    await call(builder, 'reply', { message: question.id, kind: 'answer', body: 'The PEG one.' });
    const note = Object(inbox).messages.find(
      (message: { kind: string }) => message.kind === 'note',
    );
    await call(builder, 'acknowledge', { ids: [note.id] });
    await call(coordinator, 'wait', { timeout_seconds: 0, acknowledge: true });
    await call(coordinator, 'questions');
    const open = await call(coordinator, 'send', { to: 'reviewer', kind: 'question', body: 'OK?' });
    await call(coordinator, 'questions');
    await call(coordinator, 'withdraw', { question: open.id });
    await call(coordinator, 'conversations');
    await call(coordinator, 'conversations', { conversation: question.conversation });
    await call(coordinator, 'search', { text: 'parser' });
    const replaced = call(builder, 'news');
    await Bun.sleep(200);
    const answered = call(builder, 'news');
    await Bun.sleep(200);
    await call(coordinator, 'send', { to: 'builder-1', kind: 'note', body: 'News.' });
    await Promise.all([replaced, answered]);

    expect([...checked].sort()).toEqual([...outputSchemas.keys()].sort());
  });
});

describe('The results that holds add, checked in-process against their advertised output schema', () => {
  let daemon: InProcessDaemon;

  beforeEach(async () => {
    daemon = await startInProcessDaemon(
      undefined,
      undefined,
      hookSetOf([
        {
          name: 'wait',
          on: 'deliver',
          to: 'builder-1',
          decide: 'hold',
          reason: 'Check it.',
          tell_sender: true,
        },
      ]),
    );
  });

  afterEach(async () => {
    await daemon.stop();
  });

  it('hold for a held entry with its hook and reason, and for a message with the trust mark', async () => {
    const coordinator = await connectInProcess(daemon, await daemon.addAgent('coordinator'));
    const builder = await connectInProcess(daemon, await daemon.addAgent('builder-1'));
    const reviewer = await connectInProcess(daemon, await daemon.addAgent('reviewer'));
    const { tools } = await coordinator.listTools();
    const schemaOf = (name: string) =>
      closed(tools.find((tool) => tool.name === name)?.outputSchema) as JsonSchemaType;
    const checkedResult = async (client: Client, name: string, args: Record<string, unknown>) => {
      const result = successOf(await client.callTool({ name, arguments: args }));
      const check = validator.getValidator(schemaOf(name))(result);
      expect({ tool: name, error: check.errorMessage }).toEqual({ tool: name, error: undefined });
      return result;
    };
    await checkedResult(coordinator, 'send', { to: 'builder-1', kind: 'note', body: 'Held.' });
    const marked = await checkedResult(coordinator, 'send', {
      to: 'reviewer',
      kind: 'note',
      body: 'Marked.',
    });
    daemon.store
      .query("update messages set trust = 'untrusted' where id = $id")
      .run({ id: String(marked.id) });

    const news = await checkedResult(coordinator, 'wait', { timeout_seconds: 0 });
    const read = await checkedResult(reviewer, 'read', { ids: [marked.id] });

    expect(news.held).toEqual([expect.objectContaining({ hook: 'wait', reason: 'Check it.' })]);
    expect(read.messages).toEqual([expect.objectContaining({ trust: 'untrusted' })]);
    await Promise.all([coordinator.close(), builder.close(), reviewer.close()]);
  });
});
