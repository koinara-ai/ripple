import { DomainError } from '@/shared/domain/DomainError';

// What a factory does with a value: accepts it, or refuses it with a code, its details and message.
export const refusalOf = (create: () => unknown): Record<string, unknown> => {
  try {
    create();
    return { refusal: 'accepted' };
  } catch (error) {
    return error instanceof DomainError
      ? { refusal: error.code, ...error.details, message: error.message }
      : { refusal: 'unknown' };
  }
};
