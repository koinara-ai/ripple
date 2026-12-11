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
});
