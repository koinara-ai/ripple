import { describe, expect, it } from 'bun:test';
import { curatedTranscript, redact, redactRun, runPlacesOf, secretOf } from '../redaction';

describe('The redaction of published evidence', () => {
  it('keeps only the prefix of an agent or operator token', () => {
    const secret = 'Zx81'.repeat(10).concat('abc');
    const text = `agent rpl_${secret}, operator rpo_${secret}`;

    const redacted = redact(text, '/home/ada');

    expect(redacted).toBe('agent rpl_{redacted}, operator rpo_{redacted}');
  });
  it('names the home folder ~, as a path and as a project slug', () => {
    const text = '/home/ada/work and -home-ada-work';

    const redacted = redact(text, '/home/ada');

    expect(redacted).toBe('~/work and -~-work');
  });
});

const secret = 'Zx81secretZx81secretZx81secretZx81secret123';

describe('The redaction of a skill-evals run', () => {
  it('replaces the secret and the checkout path', () => {
    const text = `Token rpl_${secret} in /work/ripple/dist/skill-evals/run/workspace`;

    const redacted = redactRun(text, {
      secrets: [secret],
      folders: [{ path: '/work/ripple', name: 'repo' }],
      home: '/home/ada',
    });

    expect(redacted).toBe('Token rpl_{redacted} in {repo}/dist/skill-evals/run/workspace');
  });
  it('replaces a folder written as a Claude Code project slug', () => {
    const text = 'projects/-work-ripple-dist-run-workspace/session.jsonl';

    const redacted = redactRun(text, {
      secrets: [secret],
      folders: [{ path: '/work/ripple', name: 'repo' }],
      home: '/home/ada',
    });

    expect(redacted).toBe('projects/{repo}-dist-run-workspace/session.jsonl');
  });
  it('replaces a folder inside another by its own name', () => {
    const folders = [
      { path: '/work/ripple', name: 'repo' },
      { path: '/work/ripple/dist/harnesses', name: 'harnesses' },
    ];

    const redacted = redactRun('HOME=/work/ripple/dist/harnesses/omp/home', {
      secrets: [secret],
      folders,
      home: '/home/ada',
    });

    expect(redacted).toBe('HOME={harnesses}/omp/home');
  });
  it('redacts any run of twelve characters or more of the secret', () => {
    const text = `first ${secret.slice(0, 22)}, then ${secret.slice(22)}, twelve ${secret.slice(4, 16)}, eleven ${secret.slice(5, 16)}`;

    const redacted = redactRun(text, { secrets: [secret], folders: [], home: '/home/ada' });

    expect(redacted).toBe(
      `first {redacted}, then {redacted}, twelve {redacted}, eleven ${secret.slice(5, 16)}`,
    );
  });
  it('redacts the secret after characters that take two code units', () => {
    const text = `🔑🔑 rpl_${secret} done`;

    const redacted = redactRun(text, { secrets: [secret], folders: [], home: '/home/ada' });

    expect(redacted).toBe('🔑🔑 rpl_{redacted} done');
  });
  it("redacts another agent's and the operator's token, and the home folder, in a run's text", () => {
    const other = 'Ab12'.repeat(10).concat('xyz');
    const text = `peer rpl_${other}, operator rpo_${other}, in /home/ada/notes`;

    const redacted = redactRun(text, { secrets: [secret], folders: [], home: '/home/ada' });

    expect(redacted).toBe('peer rpl_{redacted}, operator rpo_{redacted}, in ~/notes');
  });
  it("redacts every agent's secret, bare and in parts", () => {
    const other = 'Ab12'.repeat(10).concat('xyz');
    const text = `coordinator ${secret}, builder ${other.slice(0, 20)}`;

    const redacted = redactRun(text, { secrets: [secret, other], folders: [], home: '/home/ada' });

    expect(redacted).toBe('coordinator {redacted}, builder {redacted}');
  });
  it('names a folder of the run inside the home folder by its own name', () => {
    const folders = [{ path: '/home/ada/work/ripple', name: 'repo' }];

    const redacted = redactRun('/home/ada/work/ripple/scripts', {
      secrets: [],
      folders,
      home: '/home/ada',
    });

    expect(redacted).toBe('{repo}/scripts');
  });
  it('leaves a text alone when the run has no secret', () => {
    const text = 'Skipped before any agent existed.';

    const redacted = redactRun(text, {
      secrets: [],
      folders: [{ path: '/work/ripple', name: 'repo' }],
      home: '/home/ada',
    });

    expect(redacted).toBe(text);
  });
  it('leaves a text alone when a scenario has no secret', () => {
    const text = 'The scenario was not staged.';

    const redacted = redactRun(text, { secrets: [''], folders: [], home: '/home/ada' });

    expect(redacted).toBe(text);
  });
});

describe('The places of a run', () => {
  it('name the checkout, the run folder under both its paths, the harnesses and the temporary folder', () => {
    const places = runPlacesOf({
      checkout: '/work/ripple',
      harnesses: '/work/ripple/dist/harnesses',
      home: '/home/ada',
      temporary: { alias: '/var/folders/ab/T', real: '/private/var/folders/ab/T' },
      runFolder: '/private/var/folders/ab/T/ripple-skill-evals-x1',
    });
    const text = [
      '/private/var/folders/ab/T/ripple-skill-evals-x1/omp',
      '/var/folders/ab/T/ripple-skill-evals-x1/omp',
      '/var/folders/ab/T/opencode/tool-output',
      '/work/ripple/dist/harnesses/omp/home',
      '/work/ripple/scripts',
      '/private/var/folders/ab/T/other',
      '/home/ada/notes',
    ].join(' ');

    const redacted = redactRun(text, { ...places, secrets: [] });

    expect(redacted).toBe(
      '{run}/omp {run}/omp {tmp}/opencode/tool-output {harnesses}/omp/home {repo}/scripts {tmp}/other ~/notes',
    );
  });
});

describe('A curated transcript', () => {
  const folders = [{ path: '/work/ripple', name: 'repo' }];

  it('never shows a token cut by the rendering of a transcript', () => {
    const raw = `${'x'.repeat(50)}${secret}`;
    const cutAt60 = (text: string) => text.slice(0, 60);

    const transcript = curatedTranscript(raw, cutAt60, {
      secrets: [secret],
      folders,
      home: '/home/ada',
    });

    expect(transcript).toBe(`${'x'.repeat(50)}{redacted}`);
  });
  it('notes a transcript that cannot be rendered, instead of failing', () => {
    const failing = () => {
      throw new Error('Unexpected token in /work/ripple/dist/session.jsonl');
    };

    const transcript = curatedTranscript('{"type":"assist', failing, {
      secrets: [secret],
      folders,
      home: '/home/ada',
    });

    expect(transcript).toBe(
      '(The transcript could not be rendered: Error: Unexpected token in {repo}/dist/session.jsonl)',
    );
  });
});

describe('The secret of a session', () => {
  it('is its token without the prefix, so a bare copy is found too', () => {
    const token = `rpl_${'Zx81'.repeat(10)}abc`;

    const secret = secretOf(token);

    expect(secret).toBe(`${'Zx81'.repeat(10)}abc`);
  });
});
