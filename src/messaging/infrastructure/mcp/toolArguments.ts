import { DomainError } from '../../../shared/domain/DomainError';

// ADR 0017: a tool refuses an argument it does not take, never ignoring it, and names it.
export const refuseUnknownArguments = (args: Record<string, unknown>, accepted: string[]): void => {
  const unknown = Object.keys(args).find((name) => !accepted.includes(name));
  if (unknown === undefined) {
    return;
  }
  const takes =
    accepted.length === 0
      ? 'This tool takes no arguments.'
      : `This tool takes ${accepted.join(', ')}.`;
  throw DomainError.createValidation(
    'invalid_argument',
    `Unknown argument "${unknown}". ${takes}`,
    {
      argument: unknown,
    },
  );
};
