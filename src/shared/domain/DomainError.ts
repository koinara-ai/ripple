export type DomainErrorType =
  | 'notFound'
  | 'validation'
  | 'conflict'
  | 'precondition'
  | 'cancelled'
  | 'other';

export class DomainError extends Error {
  private constructor(
    readonly type: DomainErrorType,
    message: string,
  ) {
    super(message);
    this.name = 'DomainError';
  }

  static createNotFound(message: string): DomainError {
    return new DomainError('notFound', message);
  }

  static createValidation(message: string): DomainError {
    return new DomainError('validation', message);
  }

  static createConflict(message: string): DomainError {
    return new DomainError('conflict', message);
  }

  static create(message: string): DomainError {
    return new DomainError('other', message);
  }
}
