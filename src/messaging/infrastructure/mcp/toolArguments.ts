import { DomainError } from '@/shared/domain/DomainError';
import { Maybe } from '@/shared/domain/Maybe';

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

// The tool checks only an argument's type; the use case judges its value (ADR 0012).
export const readOptionalText = (args: Record<string, unknown>, name: string): Maybe<string> => {
  const value = args[name];
  if (value === undefined) {
    return Maybe.none();
  }
  if (typeof value !== 'string') {
    throw DomainError.createValidation('invalid_argument', `${name} must be a string.`, {
      argument: name,
    });
  }
  return Maybe.some(value);
};

export const readOptionalNumber = (args: Record<string, unknown>, name: string): Maybe<number> => {
  const value = args[name];
  if (value === undefined) {
    return Maybe.none();
  }
  if (typeof value !== 'number') {
    throw DomainError.createValidation('invalid_argument', `${name} must be a number.`, {
      argument: name,
    });
  }
  return Maybe.some(value);
};

export const readOptionalBoolean = (
  args: Record<string, unknown>,
  name: string,
): Maybe<boolean> => {
  const value = args[name];
  if (value === undefined) {
    return Maybe.none();
  }
  if (typeof value !== 'boolean') {
    throw DomainError.createValidation('invalid_argument', `${name} must be a boolean.`, {
      argument: name,
    });
  }
  return Maybe.some(value);
};

const refuseMissing = (name: string): never => {
  throw DomainError.createValidation('invalid_argument', `${name} is required.`, {
    argument: name,
  });
};

export const readText = (args: Record<string, unknown>, name: string): string =>
  readOptionalText(args, name).fold(
    () => refuseMissing(name),
    (value) => value,
  );

const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

export const readOptionalTextList = (
  args: Record<string, unknown>,
  name: string,
): Maybe<string[]> => {
  const value = args[name];
  if (value === undefined) {
    return Maybe.none();
  }
  if (!isTextList(value)) {
    throw DomainError.createValidation('invalid_argument', `${name} must be an array of strings.`, {
      argument: name,
    });
  }
  return Maybe.some(value);
};

export const readTextList = (args: Record<string, unknown>, name: string): string[] =>
  readOptionalTextList(args, name).fold(
    () => refuseMissing(name),
    (value) => value,
  );

// An argument that names one thing or several, such as send's `to` (ADR 0026). Its form is kept,
// because the result follows it.
export const readTextOrTextList = (
  args: Record<string, unknown>,
  name: string,
): string | string[] => {
  const value = args[name];
  if (value === undefined) {
    return refuseMissing(name);
  }
  if (typeof value !== 'string' && !isTextList(value)) {
    throw DomainError.createValidation(
      'invalid_argument',
      `${name} must be a string or an array of strings.`,
      { argument: name },
    );
  }
  return value;
};
