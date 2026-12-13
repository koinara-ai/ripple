import { describe, expect, it } from 'bun:test';
import { Maybe } from '@/shared/domain/Maybe';
import { CommandFailure } from '@/shared/infrastructure/cli/CommandFailure';
import { DaemonAnswer } from '@/shared/infrastructure/cli/DaemonAnswer';

const origin = { baseUrl: 'http://127.0.0.1:7475', status: 200 };

const notRippleBody = new CommandFailure(
  'The Ripple daemon at http://127.0.0.1:7475 answered HTTP 200 without a Ripple body.',
  1,
);

// Every reader the client uses, and the JSON type each one reads; `missing` leaves the field out.
const readers: [string, (answer: DaemonAnswer) => unknown, string][] = [
  ['text', (answer) => answer.readText('field'), 'string'],
  ['one of', (answer) => answer.readOneOf('field', ['text']), 'string'],
  ['number', (answer) => answer.readNumber('field'), 'number'],
  ['boolean', (answer) => answer.readBoolean('field'), 'boolean'],
  ['objects', (answer) => answer.readObjects('field'), 'array'],
  ['object', (answer) => answer.readObject('field'), 'object'],
  ['optional text', (answer) => answer.readOptionalText('field'), 'string'],
  ['optional object', (answer) => answer.readOptionalObject('field'), 'object'],
];
const values: [string, unknown][] = [
  ['string', 'text'],
  ['number', 7],
  ['boolean', true],
  ['null', null],
  ['array', [{}]],
  ['object', {}],
  ['missing', undefined],
];
const isOptional = (reader: string) => reader.startsWith('optional');
const cases = readers.flatMap(([reader, read, reads]) =>
  values.map(([type, value]) => ({
    reader,
    type,
    read: () => read(new DaemonAnswer(value === undefined ? {} : { field: value }, origin)),
    reads: type === reads || (type === 'missing' && isOptional(reader)),
  })),
);

describe('An answer of the daemon', () => {
  it.each(cases.filter((row) => row.reads))(
    'reads with the $reader reader a field that is $type',
    ({ read }) => {
      expect(read).not.toThrow();
    },
  );

  it.each(cases.filter((row) => !row.reads))(
    'refuses with the $reader reader a field that is $type as no Ripple body',
    ({ read }) => {
      expect(read).toThrow(notRippleBody);
    },
  );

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

  it('reads a list of texts, and refuses one that holds anything else as no Ripple body', () => {
    const answers = [{ contacts: ['impl-7', 'coordinator'] }, { contacts: ['impl-7', 7] }, {}].map(
      (fields) => new DaemonAnswer(fields, origin),
    );

    const [texts, ...refused] = answers.map((answer) => () => answer.readTexts('contacts'));

    expect(texts?.()).toEqual(['impl-7', 'coordinator']);
    for (const reading of refused) {
      expect(reading).toThrow(notRippleBody);
    }
  });

  it('reads an optional list of texts, and refuses one that holds anything else', () => {
    const answers = [{ run: ['/bin/scan', '-x'] }, {}, { run: ['/bin/scan', 7] }].map(
      (fields) => new DaemonAnswer(fields, origin),
    );

    const [texts, absent, refused] = answers.map((answer) => () => answer.readOptionalTexts('run'));

    expect(texts?.()).toEqual(Maybe.some(['/bin/scan', '-x']));
    expect(absent?.()).toEqual(Maybe.none());
    expect(refused).toThrow(notRippleBody);
  });

  it('refuses a list that holds anything but objects as no Ripple body', () => {
    const answer = new DaemonAnswer({ agents: [{ name: 'a' }, 1] }, origin);

    const reading = () => answer.readObjects('agents');

    expect(reading).toThrow(notRippleBody);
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
});
