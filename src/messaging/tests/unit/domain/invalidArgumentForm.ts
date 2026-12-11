import { expect } from 'bun:test';

// The overview's refusal table fixes the form `<argument> <what is wrong>.` for an invalid_argument
// refusal that names its argument first, and leaves its wording free: a test asserts the form.
export const invalidArgumentForm = (argument: string) =>
  expect.stringMatching(new RegExp(`^${argument} \\S.*\\.$`));
