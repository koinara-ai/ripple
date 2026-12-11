import { describe, expect, it } from 'bun:test';
import { renderOmpTranscript } from '../transcripts';

const lines = (...events: unknown[]) => events.map((event) => JSON.stringify(event)).join('\n');

describe('The curated OMP transcript', () => {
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
});
