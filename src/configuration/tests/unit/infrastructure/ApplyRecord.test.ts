import { describe, expect, it } from 'bun:test';
import type { DeclaredAgent } from '@/configuration/domain/value-objects/DeclaredAgent';
import { ApplyRecord } from '@/configuration/infrastructure/cli/ApplyRecord';
import { CommandFailure } from '@/shared/infrastructure/cli/CommandFailure';

const builder: DeclaredAgent = {
  name: 'builder-1',
  harness: 'opencode',
  harnessConfiguration: '/app/opencode.json',
};

describe('The record of an apply', () => {
  it('keeps the steps done, in order', () => {
    const record = new ApplyRecord();

    record.applied({ kind: 'register', agent: builder });
    record.applied({ kind: 'install', folder: '/home/ada/.agents/skills' });

    expect(record.stepsDone()).toEqual([
      { kind: 'register', agent: builder },
      { kind: 'install', folder: '/home/ada/.agents/skills' },
    ]);
  });

  it('keeps how the apply ended', () => {
    const record = new ApplyRecord();

    record.finished(['stray']);

    expect(record.ending()).toEqual({ kind: 'finished', drift: ['stray'] });
  });

  it('fails as a command when the apply never said how it ended', () => {
    const record = new ApplyRecord();

    const ending = () => record.ending();

    expect(ending).toThrow(CommandFailure);
    expect(ending).toThrow(
      expect.objectContaining({
        exitCode: 1,
        message: 'ripple apply ended without saying how it ended.',
      }),
    );
  });

  it('keeps a refusal with its problems', () => {
    const record = new ApplyRecord();

    record.refused([{ kind: 'removed', agent: builder }]);

    expect(record.ending()).toEqual({
      kind: 'refused',
      problems: [{ kind: 'removed', agent: builder }],
    });
  });

  it('keeps the step an apply stopped at, with its failure', () => {
    const record = new ApplyRecord();
    const failure = {
      kind: 'tokenGone' as const,
      step: { kind: 'rewrite' as const, agent: builder },
    };

    record.stopped(failure);

    expect(record.ending()).toEqual({ kind: 'stopped', failure });
  });
});
