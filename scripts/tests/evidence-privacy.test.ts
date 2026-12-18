import { describe, expect, it } from 'bun:test';
import { evidenceProblems, type Operator } from '../evidence-privacy';

// Built in parts, so the secret scan does not read these fixtures as real personal data.
const real = { email: 'jane@' + 'gmail.com' };
const operator: Operator = { home: '/Users/ada', user: 'ada', host: 'Adas-Laptop' };
const check = (content: string) => evidenceProblems('docs/evidence/run/log.md', content, operator);

describe('evidenceProblems', () => {
  it('accepts a record with nothing personal', () => {
    expect(check('Ripple 1.0.0 ran in ~/work, as ripple@example.invalid.\n')).toEqual([]);
  });
  it('refuses the operator home path, on its line', () => {
    expect(check('ok\ncwd: /Users/ada/code/ripple\n')).toEqual([
      'docs/evidence/run/log.md:2: home path "/Users/ada/code/ripple": show it as ~',
    ]);
  });
  it('refuses a home path of any other user', () => {
    expect(check('/ho' + 'me/someone/x')).toHaveLength(1);
  });
  it('refuses a home that is not under /Users or /home', () => {
    const odd = { ...operator, home: '/opt/ada-home' };
    expect(evidenceProblems('f', 'at /opt/ada-home/x', odd)).toHaveLength(1);
  });
  it('refuses the user name as a word, but not inside another word', () => {
    expect(check('owner ada')).toHaveLength(1);
    expect(check('adas and xada')).toEqual([]);
  });
  it('refuses the host name, in any case', () => {
    expect(check('host adas-laptop')).toHaveLength(1);
  });
  it('refuses temp paths', () => {
    expect(check('/var/folders/ab/cd/T/x')).toHaveLength(1);
    expect(check('/private/var/x')).toHaveLength(1);
    expect(check('/tmp/ripple-1')).toHaveLength(1);
  });
  it('refuses an agent or operator token, even cut short', () => {
    expect(check(`token rpl_${'a'.repeat(43)}`)).toHaveLength(1);
    expect(check('token rpo_abcdefgh12')).toHaveLength(1);
  });
  it('refuses a real email, not a placeholder', () => {
    expect(check(`mail ${real.email}`)).toHaveLength(1);
    expect(check('noreply@anthropic.com a@example.com b@example.invalid')).toEqual([]);
  });
  it('ignores a user name too short to match as a word', () => {
    expect(evidenceProblems('f', 'a b', { ...operator, user: 'a', host: '' })).toEqual([]);
  });
  it('reports every problem of a line', () => {
    expect(check(`/Users/ada/x ${real.email}`)).toHaveLength(2);
  });
});
