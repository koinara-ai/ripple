import { describe, expect, it } from 'bun:test';
import { herdrRunPassed } from '../herdr-verdict';

const fullChecklist = {
  'coordinator acknowledged the result': true,
  'the script sent exactly one prompt': true,
};

describe('The verdict of a Herdr run', () => {
  it('passes a run that ended with every check met', () => {
    const passed = herdrRunPassed({ checklist: fullChecklist, timedOut: false });

    expect(passed).toBe(true);
  });
  it('fails a run that timed out, even with every check met', () => {
    const passed = herdrRunPassed({ checklist: fullChecklist, timedOut: true });

    expect(passed).toBe(false);
  });
  it('fails a run that missed one check', () => {
    const checklist = { ...fullChecklist, 'the script sent exactly one prompt': false };

    const passed = herdrRunPassed({ checklist, timedOut: false });

    expect(passed).toBe(false);
  });
});
