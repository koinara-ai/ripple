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
});
