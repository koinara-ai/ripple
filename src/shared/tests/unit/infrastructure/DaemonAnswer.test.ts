import { describe, expect, it } from 'bun:test';
import { CommandFailure } from '@/shared/infrastructure/cli/CommandFailure';
import { DaemonAnswer } from '@/shared/infrastructure/cli/DaemonAnswer';

const origin = { baseUrl: 'http://127.0.0.1:7475', status: 200 };

const notRippleBody = new CommandFailure(
  'The Ripple daemon at http://127.0.0.1:7475 answered HTTP 200 without a Ripple body.',
  1,
);

describe('An answer of the daemon', () => {
  it('reads the text, number, boolean and objects a command needs', () => {
    const answer = new DaemonAnswer(
      {
        name: 'builder-1',
        abandoned: 2,
        already_removed: false,
        agents: [{ name: 'builder-1', status: 'active' }],
        message: { id: 'msg_7k2m9x4q8r1t5v3w6y0z' },
      },
      origin,
    );

    const fields = [
      answer.readText('name'),
      answer.readNumber('abandoned'),
      answer.readBoolean('already_removed'),
      answer.readObjects('agents').map((agent) => agent.readText('status')),
      answer.readObject('message').readText('id'),
    ];

    expect(fields).toEqual(['builder-1', 2, false, ['active'], 'msg_7k2m9x4q8r1t5v3w6y0z']);
  });

  it('refuses a field that is missing or of another type as no Ripple body', () => {
    const answer = new DaemonAnswer({ name: 'builder-1', agents: [{ name: 'a' }, 1] }, origin);

    const misreads = [
      () => answer.readText('token'),
      () => answer.readNumber('name'),
      () => answer.readBoolean('name'),
      () => answer.readObjects('name'),
      () => answer.readObjects('agents'),
      () => answer.readObject('message'),
      () => answer.readObject('name'),
    ];

    for (const misread of misreads) {
      expect(misread).toThrow(notRippleBody);
    }
  });

  it('reads a text that is one of its known values', () => {
    const answer = new DaemonAnswer({ status: 'active' }, origin);

    const status = answer.readOneOf('status', ['active', 'removed']);

    expect(status).toBe('active');
  });

  it('refuses a text that is none of its known values as no Ripple body', () => {
    const answer = new DaemonAnswer({ status: 'paused' }, origin);

    const reading = () => answer.readOneOf('status', ['active', 'removed']);

    expect(reading).toThrow(notRippleBody);
  });

  it('reads an optional field as absent when the answer leaves it out', () => {
    const answer = new DaemonAnswer(
      { next_cursor: 'msg_7k2m9x4q8r1t5v3w6y0z', question: { state: 'pending' } },
      origin,
    );

    const fields = [
      answer.readOptionalText('next_cursor').fold(
        () => 'absent',
        (value) => value,
      ),
      answer.readOptionalText('reply_to').fold(
        () => 'absent',
        (value) => value,
      ),
      answer.readOptionalObject('question').fold(
        () => 'absent',
        (question) => question.readText('state'),
      ),
      answer.readOptionalObject('answer').fold(
        () => 'absent',
        (question) => question.readText('state'),
      ),
    ];

    expect(fields).toEqual(['msg_7k2m9x4q8r1t5v3w6y0z', 'absent', 'pending', 'absent']);
  });

  it('refuses an optional field of another type as no Ripple body', () => {
    const answer = new DaemonAnswer({ next_cursor: 7, question: 'pending' }, origin);

    const misreads = [
      () => answer.readOptionalText('next_cursor'),
      () => answer.readOptionalObject('question'),
    ];

    for (const misread of misreads) {
      expect(misread).toThrow(notRippleBody);
    }
  });
});
