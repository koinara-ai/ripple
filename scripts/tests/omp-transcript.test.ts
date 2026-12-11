import { describe, expect, it } from 'bun:test';
import { renderOmpTranscript } from '../transcripts';

const lines = (...events: unknown[]) => events.map((event) => JSON.stringify(event)).join('\n');

describe('The curated OMP transcript', () => {
  it('skips a line that a stopped session cut short', () => {
    const raw = `${lines({
      type: 'message_end',
      message: { role: 'assistant', content: [{ type: 'text', text: 'Waiting.' }] },
    })}\n{"type":"assist`;

    const transcript = renderOmpTranscript(raw, 'builder');

    expect(transcript).toBe('**builder:** Waiting.');
  });
  it('shows what the agent says', () => {
    const raw = lines({
      type: 'message_end',
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: 'Handing the task to builder.' }],
      },
    });

    const transcript = renderOmpTranscript(raw, 'coordinator');

    expect(transcript).toBe('**coordinator:** Handing the task to builder.');
  });
  it('leaves out the prompt, the session, the model and the usage', () => {
    const raw = lines(
      { type: 'session', id: 's1', cwd: '/home/ada/work' },
      {
        type: 'message_end',
        message: {
          role: 'user',
          content: [{ type: 'text', text: 'You are the agent coordinator.' }],
        },
      },
      {
        type: 'message_end',
        message: {
          role: 'assistant',
          model: 'some-model',
          usage: { totalTokens: 1234 },
          content: [{ type: 'text', text: 'Done.' }],
        },
      },
    );

    const transcript = renderOmpTranscript(raw, 'coordinator');

    expect(transcript).toBe('**coordinator:** Done.');
  });
  it('shows a shell call with its command and its output', () => {
    const raw = lines(
      {
        type: 'tool_execution_start',
        toolCallId: 't1',
        toolName: 'bash',
        args: { command: 'bun test' },
      },
      {
        type: 'tool_execution_end',
        toolCallId: 't1',
        toolName: 'bash',
        result: {
          content: [{ type: 'text', text: ' 5 pass\n 0 fail\n' }],
          details: { wallTimeMs: 12 },
        },
        isError: false,
      },
    );

    const transcript = renderOmpTranscript(raw, 'coordinator');

    expect(transcript).toBe('→ shell `bun test`\n\n```text\n 5 pass\n 0 fail\n```');
  });
  it('shows reading a skill as loading it, without its contents', () => {
    const raw = lines(
      {
        type: 'tool_execution_start',
        toolCallId: 't1',
        toolName: 'read',
        args: { path: 'skill://ripple' },
      },
      {
        type: 'tool_execution_end',
        toolCallId: 't1',
        toolName: 'read',
        result: { content: [{ type: 'text', text: '---\nname: ripple\n---\nThe whole skill' }] },
      },
    );

    const transcript = renderOmpTranscript(raw, 'coordinator');

    expect(transcript).toBe('→ loads the skill `ripple`');
  });
  it('shows reads, writes and edits of files by their path only', () => {
    const raw = lines(
      { type: 'tool_execution_start', toolName: 'read', args: { path: 'src/slugify.ts' } },
      {
        type: 'tool_execution_end',
        toolName: 'read',
        result: { content: [{ type: 'text', text: 'file body' }] },
      },
      {
        type: 'tool_execution_start',
        toolName: 'write',
        args: { path: 'src/slugify.test.ts', content: 'test body' },
      },
      { type: 'tool_execution_start', toolName: 'edit', args: { path: 'src/slugify.ts' } },
    );

    const transcript = renderOmpTranscript(raw, 'builder');

    expect(transcript).toBe(
      '→ reads `src/slugify.ts`\n\n→ writes `src/slugify.test.ts`\n\n→ edits `src/slugify.ts`',
    );
  });
  it('names any other tool without its arguments or result', () => {
    const raw = lines(
      { type: 'tool_execution_start', toolName: 'web_search', args: { query: 'private question' } },
      {
        type: 'tool_execution_end',
        toolName: 'web_search',
        result: { content: [{ type: 'text', text: 'results' }] },
      },
    );

    const transcript = renderOmpTranscript(raw, 'builder');

    expect(transcript).toBe('→ uses web_search');
  });
  it('puts each shell output under its own command when calls run in parallel', () => {
    const raw = lines(
      {
        type: 'tool_execution_start',
        toolCallId: 'a',
        toolName: 'bash',
        args: { command: 'mcp__ripple_inbox' },
      },
      {
        type: 'tool_execution_start',
        toolCallId: 'b',
        toolName: 'bash',
        args: { command: 'mcp__ripple_questions' },
      },
      {
        type: 'tool_execution_end',
        toolCallId: 'b',
        toolName: 'bash',
        result: { content: [{ type: 'text', text: 'questions' }] },
      },
      {
        type: 'tool_execution_end',
        toolCallId: 'a',
        toolName: 'bash',
        result: { content: [{ type: 'text', text: 'inbox' }] },
      },
    );

    const transcript = renderOmpTranscript(raw, 'coordinator');

    expect(transcript).toBe(
      '→ shell `mcp__ripple_inbox`\n\n```text\ninbox\n```\n\n→ shell `mcp__ripple_questions`\n\n```text\nquestions\n```',
    );
  });
});
